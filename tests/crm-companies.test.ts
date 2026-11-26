import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { fieldFacts } from "@/db/schema";
import { ctxOf } from "./crm-helpers";
import { createCompany, deleteCompanyPermanently, findCompanyMatches, getCompany, listCompanies, setCompaniesArchived, updateCompany, companyFacets } from "@/server/services/companies";
import { listEvents } from "@/server/services/activity";
import { addFact, getFieldInfo, setVerification } from "@/server/services/provenance";
import { createFieldDef } from "@/server/services/custom-fields";
import { bulkTags } from "@/server/services/bulk";
import { createProspect } from "@/server/services/prospects";
import { parseCompanyQuery } from "@/lib/crm/list-query";
import { isDomainError } from "@/server/services/errors";
import { otherWorkspace } from "./db";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const q = (o: Record<string, string> = {}) => parseCompanyQuery(o);
const rejects = async (p: Promise<unknown>, code: string) => { try { await p; } catch (e) { expect(isDomainError(e) && e.code).toBe(code); return e; } throw new Error("expected rejection"); };

describe("company CRUD", () => {
  it("creates with normalised identity, completeness and user-provided provenance", async () => {
    const co = await createCompany(c, { name: "Acme Inc.", website: "https://www.Acme.com/?utm=1", industry: "Software" });
    expect(co).toMatchObject({ domain: "acme.com", website: "https://acme.com", nameNormalized: "acme", icpFit: "unknown", researchStatus: "not_researched" });
    expect(co.completeness).toBeGreaterThan(0);
    const info = await getFieldInfo(c, "company", co.id);
    expect(info.industry.origin).toBe("user_provided"); expect(info.industry.verification).toBe("unverified");
  });
  it("edits, tracks changed fields and keeps the original source note immutable", async () => {
    const co = await createCompany(c, { name: "Acme" }, { sourceNote: "raw pasted paragraph" });
    const r = await updateCompany(c, co.id, { industry: "SaaS", sourceNote: "tampered", icpFit: "strong" });
    expect(r.changed.sort()).toEqual(["icpFit", "industry"]);
    expect((await getCompany(c, co.id)).sourceNote).toBe("raw pasted paragraph");
    expect((await updateCompany(c, co.id, { industry: "SaaS" })).changed).toEqual([]);
  });
  it("validates input and rejects invalid websites instead of dropping them", async () => {
    await rejects(createCompany(c, { name: "" }), "validation");
    await rejects(createCompany(c, { name: "X", website: "http://localhost" }), "validation");
    await rejects(createCompany(c, { name: "X", linkedinUrl: "https://linkedin.com/in/person" }), "validation");
  });
  it("archive is reversible and distinct from deletion; deletion needs archive + typed name + no people", async () => {
    const co = await createCompany(c, { name: "Acme", website: "acme.com" });
    await rejects(deleteCompanyPermanently(c, co.id, "Acme"), "conflict");
    expect(await setCompaniesArchived(c, [co.id], true)).toBe(1);
    expect((await listCompanies(c, q())).total).toBe(0);
    expect((await listCompanies(c, q({ archived: "archived" }))).total).toBe(1);
    await setCompaniesArchived(c, [co.id], false);
    expect((await listCompanies(c, q())).total).toBe(1);
    await createProspect(c, { email: "a@acme.com", companyId: co.id });
    await setCompaniesArchived(c, [co.id], true);
    await rejects(deleteCompanyPermanently(c, co.id, "wrong"), "validation");
    await rejects(deleteCompanyPermanently(c, co.id, "Acme"), "conflict"); // still has a prospect
  });
  it("permanently deletes an archived, empty company but keeps its history", async () => {
    const co = await createCompany(c, { name: "Gone" });
    await setCompaniesArchived(c, [co.id], true);
    await deleteCompanyPermanently(c, co.id, "Gone");
    expect((await listCompanies(c, q({ archived: "all" }))).total).toBe(0);
    expect((await listEvents(c, { entityType: "company", entityId: co.id })).map((e) => e.type)).toContain("company.deleted");
    await createCompany(c, { name: "Gone again" }); // identity released
  });
});

describe("duplicate prevention", () => {
  it("a definitive domain match blocks creation and names the existing record", async () => {
    const a = await createCompany(c, { name: "Acme", website: "acme.com" });
    const e = await rejects(createCompany(c, { name: "Totally Different Name", website: "https://www.acme.com/about" }), "duplicate");
    expect((e as { extra: { existingId: string } }).extra.existingId).toBe(a.id);
    expect((await listCompanies(c, q())).total).toBe(1); // no orphan row from the failed attempt
  });
  it("similar names WARN but never block or merge", async () => {
    await createCompany(c, { name: "Acme Analytics", website: "acme-analytics.com" });
    const m = await findCompanyMatches(c, { name: "Acme Analytic Ltd" });
    expect(m.definitive).toBeNull(); expect(m.similar).toHaveLength(1);
    await createCompany(c, { name: "Acme Analytic Ltd", website: "acme-analytic.io" });
    expect((await listCompanies(c, q())).total).toBe(2);
  });
  it("concurrent creation of the same domain yields exactly one record", async () => {
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => createCompany(c, { name: `Race ${i}`, website: "race.com" })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected" && isDomainError(r.reason) && r.reason.code === "duplicate")).toHaveLength(5);
    expect((await listCompanies(c, q())).total).toBe(1);
  });
  it("updating to another company's domain is rejected atomically", async () => {
    await createCompany(c, { name: "A", website: "a.com" }); const b = await createCompany(c, { name: "B", website: "b.com" });
    await rejects(updateCompany(c, b.id, { website: "a.com" }), "duplicate");
    expect((await getCompany(c, b.id)).domain).toBe("b.com");
    await createCompany(c, { name: "C", website: "b.com" }).catch((e) => expect(e.code).toBe("duplicate")); // b.com still owned by B
  });
});

describe("provenance & evidence", () => {
  it("never overwrites a verified fact; research conflicts are retained for review", async () => {
    const co = await createCompany(c, { name: "Acme", industry: "Software" });
    const [fact] = await db.select().from(fieldFacts).where(and(eq(fieldFacts.entityId, co.id), eq(fieldFacts.field, "industry")));
    await setVerification(c, fact.id, "verified");
    const r = await addFact(db, c, "company", co.id, { field: "industry", value: "Manufacturing", origin: "ai_inferred", sourceUrl: "https://x.test", evidenceExcerpt: "…", confidence: "low" });
    expect(r.conflict).toBe(true);
    const info = await getFieldInfo(c, "company", co.id);
    expect(info.industry).toMatchObject({ origin: "user_provided", verification: "verified", conflicts: 1 });
    expect((await getCompany(c, co.id)).industry).toBe("Software");
  });
  it("changed values supersede but keep history", async () => {
    const co = await createCompany(c, { name: "Acme", industry: "A" });
    await updateCompany(c, co.id, { industry: "B" });
    const rows = await db.select().from(fieldFacts).where(and(eq(fieldFacts.entityId, co.id), eq(fieldFacts.field, "industry")));
    expect(rows).toHaveLength(2); expect(rows.filter((r) => r.isCurrent).map((r) => r.value)).toEqual(["B"]);
  });
});

describe("activity timeline", () => {
  it("records real events without raw contact values", async () => {
    const co = await createCompany(c, { name: "Secret Corp", website: "secretcorp.com", industry: "X" });
    await updateCompany(c, co.id, { industry: "Y" });
    await bulkTags(c, "company", [co.id], { add: ["vip"] });
    const ev = await listEvents(c, { entityType: "company", entityId: co.id });
    expect(ev.map((e) => e.type).sort()).toEqual(["company.created", "company.updated", "tags.changed"]);
    for (const e of ev) { const blob = JSON.stringify([e.summary, e.meta]); expect(blob).not.toContain("secretcorp.com"); expect(blob).not.toContain("vip"); }
  });
});

describe("workspace isolation", () => {
  it("cannot read, update, archive or list another workspace's companies; same domain allowed per workspace", async () => {
    const mine = await createCompany(c, { name: "Mine", website: "shared.com" });
    const o = await otherWorkspace(db);
    await rejects(getCompany(o, mine.id), "not_found");
    await rejects(updateCompany(o, mine.id, { industry: "x" }), "not_found");
    expect(await setCompaniesArchived(o, [mine.id], true)).toBe(0);
    expect((await listCompanies(o, q())).total).toBe(0);
    const theirs = await createCompany(o, { name: "Theirs", website: "shared.com" });
    expect(theirs.id).not.toBe(mine.id);
    expect((await findCompanyMatches(o, { website: "shared.com" })).definitive?.id).toBe(theirs.id);
    expect((await getCompany(c, mine.id)).archivedAt).toBeNull();
  });
});

describe("custom fields", () => {
  it("validates by type and rejects unknown keys", async () => {
    await createFieldDef(c, { entityType: "company", label: "Annual budget", fieldType: "number" });
    await createFieldDef(c, { entityType: "company", label: "Stack", fieldType: "multi_select", options: ["hubspot", "marketo"] });
    const co = await createCompany(c, { name: "Acme" }, { custom: { annual_budget: "1200", stack: ["hubspot"] } });
    expect(co.custom).toEqual({ annual_budget: 1200, stack: ["hubspot"] });
    await rejects(updateCompany(c, co.id, {}, { custom: { annual_budget: "lots" } }), "validation");
    await rejects(updateCompany(c, co.id, {}, { custom: { nope: 1 } }), "validation");
    await rejects(createFieldDef(c, { entityType: "company", label: "Annual Budget", fieldType: "short_text" }), "duplicate");
  });
});

describe("filtering, sorting, pagination (database-side)", () => {
  it("filters by industry/tag/completeness/priority and paginates", async () => {
    for (let i = 0; i < 30; i++) await createCompany(c, { name: `Co ${String(i).padStart(2, "0")}`, website: `co${i}.com`, industry: i % 2 ? "SaaS" : "Retail", tags: i < 5 ? ["pilot"] : [], priority: i === 0 ? "high" : "none" });
    expect((await listCompanies(c, q({ pageSize: "10" }))).rows).toHaveLength(10);
    const p3 = await listCompanies(c, q({ pageSize: "10", page: "3", sort: "name", dir: "asc" }));
    expect(p3.rows.map((r) => r.name)).toEqual(Array.from({ length: 10 }, (_, k) => `Co ${20 + k}`)); expect(p3.total).toBe(30); expect(p3.pages).toBe(3);
    expect((await listCompanies(c, q({ industry: "SaaS" }))).total).toBe(15);
    expect((await listCompanies(c, q({ tag: "pilot" }))).total).toBe(5);
    expect((await listCompanies(c, q({ priority: "high" }))).total).toBe(1);
    expect((await listCompanies(c, q({ completeness: "medium" }))).total).toBe(30); // domain + industry = 40%
    expect((await listCompanies(c, q({ completeness: "low,high" }))).total).toBe(0);
    expect((await listCompanies(c, q({ q: "co 07" }))).total).toBe(1);
    expect((await listCompanies(c, q({ q: "%" }))).total).toBe(0); // wildcard characters are escaped
    const f = await companyFacets(c); expect(f.industries.sort()).toEqual(["Retail", "SaaS"]); expect(f.tags).toEqual(["pilot"]);
  });
  it("bulk tagging add/remove", async () => {
    const a = await createCompany(c, { name: "A", tags: ["x"] }); const b = await createCompany(c, { name: "B" });
    expect(await bulkTags(c, "company", [a.id, b.id], { add: ["y"], remove: ["x"] })).toBe(2);
    expect((await getCompany(c, a.id)).tags).toEqual(["y"]); expect((await getCompany(c, b.id)).tags).toEqual(["y"]);
  });
});
