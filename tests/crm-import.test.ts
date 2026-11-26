import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ctxOf } from "./crm-helpers";
import { commitImportBatch, createImportBatch, getImportBatch, setRowResolutions } from "@/server/services/import";
import { createCompany, getCompany, listCompanies } from "@/server/services/companies";
import { createProspect, getProspect, listProspects } from "@/server/services/prospects";
import { createCampaign, campaignMembers } from "@/server/services/campaigns";
import { suppressEmailValue, suppressProspect, contactEligibility } from "@/server/services/suppression";
import { parseCompanyQuery, parseProspectQuery } from "@/lib/crm/list-query";
import { SAMPLE_CSV } from "@/lib/crm/csv";
import { isDomainError } from "@/server/services/errors";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const H = "Company Name,Website,Industry,First Name,Last Name,Email,Job Title,LinkedIn URL,Tags,Campaign,Notes\n";
const counts = (b: { counts: unknown }) => b.counts as Record<string, number>;
const nCompanies = async () => (await listCompanies(c, parseCompanyQuery({}))).total;
const nProspects = async () => (await listProspects(c, parseProspectQuery({}))).total;
const run = async (csv: string, kind: "companies" | "prospects" | "combined" = "combined", mode: "skip" | "review" = "review") => { const b = await createImportBatch(c, { csvText: csv, kind, mode, filename: "t.csv" }); return { b, commit: () => commitImportBatch(c, b.id) }; };

describe("CSV import (end to end)", () => {
  it("imports companies + prospects, reports counts, links people to companies, handles unicode", async () => {
    const csv = H + "Acme,acme.com,SaaS,Jane,Doe,jane@acme.com,CMO,,pilot;warm,,note one\nÜber Café,https://uber-cafe.de,Food,Zoë,Müller,zoe@uber-cafe.de,Founder,,,,\nAcme,acme.com,,Bob,Roe,bob@acme.com,,,,,\n";
    const { b, commit } = await run(csv);
    expect(counts(b)).toMatchObject({ total: 3, new: 3, invalid: 0 });
    const r = await commit();
    expect(r.counts).toMatchObject({ imported: 3 });
    expect(await nCompanies()).toBe(2); expect(await nProspects()).toBe(3);
    const acme = (await listCompanies(c, parseCompanyQuery({ q: "acme" }))).rows[0];
    expect(acme.people).toBe(2);
    expect((await listProspects(c, parseProspectQuery({ q: "müller" }))).total).toBe(1);
    expect((await listProspects(c, parseProspectQuery({ tag: "pilot" }))).total).toBe(1);
  });
  it("counts invalid, blank and in-file duplicate rows; never imports them", async () => {
    const csv = H + "Acme,acme.com,,Jane,Doe,jane@acme.com,,,,,\n,,,,,,,,,,\nNoEmail Co,,,X,Y,not-an-email,,,,,\nAcme,acme.com,,Jane,Doe,JANE@acme.com,,,,,\nBadUrl,http://localhost,,,,j@x.com,,,,,\n";
    const { b, commit } = await run(csv);
    expect(counts(b)).toMatchObject({ total: 5, new: 1, blank: 1, invalid: 2, duplicateInFile: 1 });
    await commit();
    expect(await nProspects()).toBe(1);
    const { rows } = await getImportBatch(c, b.id, { status: "invalid" });
    expect(rows.map((r) => r.rowNumber)).toEqual([4, 6]);
  });
  it("is idempotent: re-importing the same file creates nothing and flags the repeat", async () => {
    const csv = H + "Acme,acme.com,SaaS,Jane,Doe,jane@acme.com,CMO,,,,\n";
    await (await run(csv)).commit();
    const second = await run(csv);
    expect((second.b.counts as { previouslyImportedAt: unknown }).previouslyImportedAt).toBeTruthy();
    expect(counts(second.b)).toMatchObject({ new: 0, unchanged: 1 });
    await second.commit();
    expect(await nProspects()).toBe(1); expect(await nCompanies()).toBe(1);
  });
  it("a committed batch cannot be committed twice", async () => {
    const { commit } = await run(H + "Acme,acme.com,,Jane,Doe,jane@acme.com,,,,,\n"); await commit();
    await expect(commit()).rejects.toMatchObject({ code: "conflict" });
    expect(await nProspects()).toBe(1);
  });
  it("conflicts: skip mode skips; review mode requires a choice; fill_empty only fills blanks and never overwrites", async () => {
    const co = await createCompany(c, { name: "Acme", website: "acme.com", industry: "Existing industry" });
    const csv = H + "Acme Renamed,acme.com,Different industry,,,,,,newtag,,Fresh notes\n";
    const skip = await run(csv, "companies", "skip"); expect(counts(skip.b)).toMatchObject({ conflicts: 1, conflictsUnresolved: 0 });
    await skip.commit();
    expect(await getCompany(c, co.id)).toMatchObject({ industry: "Existing industry", notes: null });
    const review = await run(csv.replace("Fresh notes", "Fresh notes2"), "companies", "review");
    expect(counts(review.b).conflictsUnresolved).toBe(1);
    const { rows } = await getImportBatch(c, review.b.id, { status: "conflict" });
    const diffs = (rows[0].issues as { conflict?: { diffs: { field: string }[] } }[]).find((i) => i.conflict)!.conflict!.diffs.map((d) => d.field);
    expect(diffs).toEqual(expect.arrayContaining(["industry", "notes", "name"]));
    await setRowResolutions(c, review.b.id, [rows[0].id], "fill_empty");
    await review.commit();
    const after = await getCompany(c, co.id);
    expect(after).toMatchObject({ name: "Acme", industry: "Existing industry", notes: "Fresh notes2" }); expect(after.tags).toEqual(["newtag"]);
  });
  it("a combined row with only company data is compared against the existing company (conflict, fill-empty, never overwrite)", async () => {
    const co = await createCompany(c, { name: "Acme", website: "acme.com", industry: "Kept" });
    const r = await run(H + "Acme,acme.com,Different,,,,,,,,Brand new note\n", "combined", "review");
    expect(counts(r.b)).toMatchObject({ conflicts: 1, unchanged: 0 });
    const { rows } = await getImportBatch(c, r.b.id, { status: "conflict" });
    await setRowResolutions(c, r.b.id, [rows[0].id], "fill_empty"); await r.commit();
    expect(await getCompany(c, co.id)).toMatchObject({ industry: "Kept", notes: "Brand new note" });
  });
  it("unresolved conflicts in review mode are skipped, not applied", async () => {
    await createCompany(c, { name: "Acme", website: "acme.com" });
    const r = await run(H + "Acme,acme.com,NewIndustry,,,,,,,,\n", "companies", "review");
    const res = await r.commit(); expect(res.counts).toMatchObject({ skipped: 1, imported: 0 });
    expect((await getCompany(c, (await listCompanies(c, parseCompanyQuery({}))).rows[0].id)).industry).toBeNull();
  });
  it("similar company names are flagged for review, never merged automatically", async () => {
    await createCompany(c, { name: "Acme Analytics", website: "acme-analytics.com" });
    const r = await run(H + "Acme Analytic Ltd,other-domain.io,,,,,,,,,\n", "companies", "review");
    expect(counts(r.b)).toMatchObject({ conflicts: 1, conflictsUnresolved: 1 });
    const { rows } = await getImportBatch(c, r.b.id, { status: "conflict" });
    await setRowResolutions(c, r.b.id, [rows[0].id], "create_new"); await r.commit();
    expect(await nCompanies()).toBe(2);
  });
  it("suppressed contacts are blocked from import (email, existing prospect, domain) and stay suppressed", async () => {
    const p = await createProspect(c, { email: "stop@acme.com" }); await suppressProspect(c, p.id, { reason: "opt-out" });
    await suppressEmailValue(c, "bounce@x.com", { reason: "bounce" });
    const csv = H + "Acme,acme.com,,S,Top,stop@acme.com,,,,,\nX,x.com,,B,Ounce,bounce@x.com,,,,,\nFine,fine.com,,F,Ine,ok@fine.com,,,,,\n";
    const r = await run(csv, "combined", "skip"); expect(counts(r.b).blockedSuppressed).toBe(2);
    await r.commit();
    expect(await nProspects()).toBe(2); // the suppressed original + ok@fine.com
    expect((await contactEligibility(c, p.id)).eligible).toBe(false);
    expect((await getProspect(c, p.id)).engagementStatus).toBe("suppressed");
  });
  it("assigns to existing campaigns by name and notes unknown ones", async () => {
    const camp = await createCampaign(c, { name: "SaaS leaders" });
    const r = await run(H + "Acme,acme.com,,Jane,Doe,jane@acme.com,,,,saas LEADERS;Ghost,\n"); await r.commit();
    expect((await campaignMembers(c, camp.id)).prospects).toHaveLength(1);
    const { rows } = await getImportBatch(c, r.b.id);
    expect(rows[0].resultNote).toMatch(/campaign not found.*Ghost/);
  });
  it("companies-only and prospects-only kinds; prospects need email or LinkedIn", async () => {
    await (await run("Name,Domain\nAcme,acme.com\nBeta,beta.io\n", "companies")).commit(); expect(await nCompanies()).toBe(2);
    const p = await run("Email,Full Name,Company\nbob@acme.com,Bob Roe,Acme\n,No Channel,Acme\n", "prospects");
    // "Acme" matches an existing company only by NAME (no domain) → flagged for review, not silently linked
    expect(counts(p.b)).toMatchObject({ conflicts: 1, invalid: 1, new: 0 });
    const { rows } = await getImportBatch(c, p.b.id, { status: "conflict" });
    await setRowResolutions(c, p.b.id, [rows[0].id], "link_existing"); await p.commit();
    expect(await nProspects()).toBe(1); expect(await nCompanies()).toBe(2); // linked to the existing Acme, no new company
    expect((await listCompanies(c, parseCompanyQuery({ q: "acme" }))).rows[0].people).toBe(1);
  });
  it("rejects malformed files and unmapped required columns with clear errors", async () => {
    for (const bad of ["", 'a,b\n"unclosed,1']) await expect(createImportBatch(c, { csvText: bad, kind: "combined", mode: "skip" })).rejects.toSatisfy((e) => isDomainError(e) && e.code === "validation");
    await expect(createImportBatch(c, { csvText: "foo,bar\n1,2", kind: "combined", mode: "skip" })).rejects.toMatchObject({ code: "validation" });
  });
  it("the sample template imports cleanly", async () => {
    const r = await run(SAMPLE_CSV.replace("Sample campaign", "")); await r.commit();
    expect(await nCompanies()).toBe(2); expect(await nProspects()).toBe(1);
  });
  it("one failing row does not roll back the others (per-row savepoints)", async () => {
    await createProspect(c, { email: "taken@acme.com" });
    // preview sees no conflict for the second row's LinkedIn; simulate a race by creating the owner after preview
    const r = await run(H + "Acme,acme.com,,A,One,a1@acme.com,,https://www.linkedin.com/in/raced,,,\nBeta,beta.io,,B,Two,b2@beta.io,,,,,\n");
    await createProspect(c, { linkedinUrl: "linkedin.com/in/raced" });
    const res = await r.commit();
    expect(res.counts).toMatchObject({ imported: 1, skipped: 1 });
    expect(await nProspects()).toBe(3);
    expect(await nCompanies()).toBe(1); // Acme from the failed row was rolled back with it
  });
});
