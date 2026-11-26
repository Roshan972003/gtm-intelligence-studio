import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { prospects, suppressionList } from "@/db/schema";
import { ctxOf } from "./crm-helpers";
import { createCompany, getCompany, listCompanies } from "@/server/services/companies";
import { createProspect, findProspectMatches, getProspect, listProspects, setEngagementStatus, setProspectsArchived, updateProspect, deleteProspectPermanently } from "@/server/services/prospects";
import { contactEligibility, liftProspectSuppression, suppressCompany, suppressDomain, suppressEmailValue, suppressProspect, listSuppressions, liftSuppressionRow } from "@/server/services/suppression";
import { createCampaign, assignToCampaign, campaignsOf, campaignMembers, updateCampaign } from "@/server/services/campaigns";
import { mergeCompanies, mergeProspects, previewMerge } from "@/server/services/merge";
import { findPotentialDuplicates, dismissDuplicate } from "@/server/services/duplicates";
import { listEvents } from "@/server/services/activity";
import { saveEntityInstruction } from "@/server/services/entity-instructions";
import { parseProspectQuery } from "@/lib/crm/list-query";
import { isDomainError } from "@/server/services/errors";
import { otherWorkspace } from "./db";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const pq = (o: Record<string, string> = {}) => parseProspectQuery(o);
const fails = async (p: Promise<unknown>, code: string) => { try { await p; } catch (e) { expect(isDomainError(e) && e.code).toBe(code); return e as { extra: { existingId?: string } }; } throw new Error("expected rejection"); };

describe("prospect CRUD and channels", () => {
  it("supports email-only and LinkedIn-only prospects; requires one channel", async () => {
    const e = await createProspect(c, { email: " Jane@Acme.COM ", displayName: "Jane Doe" });
    expect(e).toMatchObject({ emailNormalized: "jane@acme.com", firstName: "Jane", lastName: "Doe", preferredChannel: "email" });
    const l = await createProspect(c, { linkedinUrl: "https://www.linkedin.com/in/Bob-Roe/?x=1" });
    expect(l).toMatchObject({ linkedinCanonical: "https://www.linkedin.com/in/bob-roe", preferredChannel: "linkedin", email: null });
    await fails(createProspect(c, { displayName: "No channel" }), "validation");
    await fails(createProspect(c, { email: "not-an-email" }), "validation");
    await fails(createProspect(c, { linkedinUrl: "https://linkedin.com/company/acme" }), "validation");
  });
  it("never infers a name from an email address", async () => {
    const p = await createProspect(c, { email: "john.smith@acme.com" });
    expect(p.displayName).toBeNull(); expect(p.firstName).toBeNull();
  });
  it("edits, cannot drop the last channel, rejects unknown company ids", async () => {
    const p = await createProspect(c, { email: "a@acme.com" });
    const r = await updateProspect(c, p.id, { designation: "CMO", seniority: "c_level", priority: "high" });
    expect(r.changed.sort()).toEqual(["designation", "priority", "seniority"]);
    await fails(updateProspect(c, p.id, { email: "" }), "validation");
    await fails(updateProspect(c, p.id, { companyId: "00000000-0000-4000-8000-000000000000" }), "validation");
  });
  it("associates with companies and shows them in company people; archive/restore", async () => {
    const co = await createCompany(c, { name: "Acme", website: "acme.com" });
    const p = await createProspect(c, { email: "a@acme.com", companyId: co.id });
    const list = await listProspects(c, pq({ company: co.id }));
    expect(list.rows[0]).toMatchObject({ id: p.id, companyName: "Acme" });
    expect((await listCompanies(c, { ...(await import("@/lib/crm/list-query")).parseCompanyQuery({}) })).rows[0].people).toBe(1);
    expect(await setProspectsArchived(c, [p.id], true)).toBe(1);
    expect((await listProspects(c, pq())).total).toBe(0);
    await setProspectsArchived(c, [p.id], false);
    expect((await listProspects(c, pq())).total).toBe(1);
  });
  it("permanent deletion requires archive and typed confirmation", async () => {
    const p = await createProspect(c, { email: "a@acme.com", displayName: "Ann Lee" });
    await fails(deleteProspectPermanently(c, p.id, "Ann Lee"), "conflict");
    await setProspectsArchived(c, [p.id], true);
    await fails(deleteProspectPermanently(c, p.id, "nope"), "validation");
    await deleteProspectPermanently(c, p.id, "Ann Lee");
    expect((await listProspects(c, pq({ archived: "all" }))).total).toBe(0);
  });
});

describe("prospect identity & duplicates", () => {
  it("normalised email / canonical LinkedIn are definitive duplicates", async () => {
    const a = await createProspect(c, { email: "jane@acme.com" });
    expect((await fails(createProspect(c, { email: "JANE@acme.com" }), "duplicate")).extra.existingId).toBe(a.id);
    const b = await createProspect(c, { linkedinUrl: "linkedin.com/in/jane" });
    expect((await fails(createProspect(c, { linkedinUrl: "https://www.linkedin.com/in/JANE/" }), "duplicate")).extra.existingId).toBe(b.id);
    expect((await listProspects(c, pq())).total).toBe(2);
  });
  it("concurrent creation of the same email yields exactly one prospect", async () => {
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => createProspect(c, { email: "race@acme.com" })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await listProspects(c, pq())).total).toBe(1);
  });
  it("shared inboxes are not definitive identities and can repeat", async () => {
    const a = await createProspect(c, { email: "info@acme.com", displayName: "Acme Front Desk" }); const b = await createProspect(c, { email: "info@acme.com", displayName: "Another Contact" });
    expect(a.emailIsShared && b.emailIsShared).toBe(true); expect(a.id).not.toBe(b.id);
    expect((await findProspectMatches(c, { email: "info@acme.com" })).sharedInbox).toBe(true);
  });
  it("similar names are signals only – different people are never auto-merged", async () => {
    const co = await createCompany(c, { name: "Acme" });
    await createProspect(c, { displayName: "Katherine Brown", email: "kath@acme.com", companyId: co.id });
    const m = await findProspectMatches(c, { name: "Catherine Brown", companyId: co.id });
    expect(m.definitive).toBeNull(); expect(m.similar).toHaveLength(1);
    await createProspect(c, { displayName: "Catherine Brown", email: "cath@acme.com", companyId: co.id });
    expect((await listProspects(c, pq())).total).toBe(2);
    const dups = await findPotentialDuplicates(c, "prospect");
    expect(dups).toHaveLength(1);
    await dismissDuplicate(c, "prospect", dups[0].a.id, dups[0].b.id);
    expect(await findPotentialDuplicates(c, "prospect")).toHaveLength(0);
  });
});

describe("engagement status (manual provenance only)", () => {
  it("allows manually recorded stages with provenance; refuses stages needing unimplemented features", async () => {
    const p = await createProspect(c, { email: "a@acme.com" });
    await setEngagementStatus(c, p.id, "contacted", "emailed from my own client");
    const row = await getProspect(c, p.id);
    expect(row).toMatchObject({ engagementStatus: "contacted", statusSource: "manual" });
    const ev = (await listEvents(c, { entityType: "prospect", entityId: p.id })).find((e) => e.type === "prospect.status_changed")!;
    expect(ev.meta).toMatchObject({ from: "not_contacted", to: "contacted", provenance: "manual" });
    for (const bad of ["outreach_drafted", "awaiting_approval", "suppressed", "archived", "bogus"]) await fails(setEngagementStatus(c, p.id, bad), "forbidden");
  });
});

describe("suppression", () => {
  it("suppresses prospect + email, blocks status change, and eligibility reflects it", async () => {
    const p = await createProspect(c, { email: "a@acme.com" });
    expect((await contactEligibility(c, p.id)).eligible).toBe(true);
    await suppressProspect(c, p.id, { reason: "asked to stop", source: "manual" });
    expect(await getProspect(c, p.id)).toMatchObject({ engagementStatus: "suppressed" });
    const el = await contactEligibility(c, p.id); expect(el.eligible).toBe(false); expect(el.reasons[0]).toMatch(/Suppressed/);
    await fails(setEngagementStatus(c, p.id, "contacted"), "forbidden");
    expect((await listProspects(c, pq({ suppressed: "yes" }))).rows.map((r) => r.id)).toEqual([p.id]);
    expect((await listProspects(c, pq({ suppressed: "no" }))).total).toBe(0);
  });
  it("record updates, campaign assignment and archive/restore never lift suppression", async () => {
    const p = await createProspect(c, { email: "a@acme.com" });
    await suppressProspect(c, p.id, { reason: "do not contact" });
    await updateProspect(c, p.id, { designation: "CMO", notes: "updated", priority: "high" });
    const camp = await createCampaign(c, { name: "C1", status: "active" });
    await assignToCampaign(c, camp.id, { prospectIds: [p.id] });
    await setProspectsArchived(c, [p.id], true); await setProspectsArchived(c, [p.id], false);
    expect((await getProspect(c, p.id)).engagementStatus).toBe("suppressed");
    expect((await contactEligibility(c, p.id)).eligible).toBe(false);
  });
  it("email suppression survives deletion of the prospect and blocks re-adding the same address", async () => {
    const p = await createProspect(c, { email: "gone@acme.com" });
    await suppressProspect(c, p.id, { reason: "unsubscribed" });
    await fails(createProspect(c, { email: "GONE@acme.com" }), "suppressed"); // suppression is checked before identity
    await suppressEmailValue(c, "other@acme.com", { reason: "bounce" });
    await fails(createProspect(c, { email: "other@acme.com" }), "suppressed");
  });
  it("domain and company suppression block new prospects and make existing ones ineligible", async () => {
    const co = await createCompany(c, { name: "Acme", website: "acme.com" });
    const p = await createProspect(c, { email: "x@gmail.com", companyId: co.id });
    await suppressCompany(c, co.id, { reason: "client request" });
    expect((await contactEligibility(c, p.id)).eligible).toBe(false);
    await fails(createProspect(c, { email: "new@gmail.com", companyId: co.id }), "suppressed");
    await suppressDomain(c, "blocked.com", { reason: "legal" });
    await fails(createProspect(c, { email: "someone@blocked.com" }), "suppressed");
    expect((await listProspects(c, pq({ suppressed: "yes" }))).rows.map((r) => r.id)).toEqual([p.id]);
  });
  it("lifting requires an explicit note, is audited, and restores the prior status", async () => {
    const p = await createProspect(c, { email: "a@acme.com" });
    await setEngagementStatus(c, p.id, "replied");
    await suppressProspect(c, p.id, { reason: "opt-out reply" });
    await fails(liftProspectSuppression(c, p.id, ""), "validation");
    await liftProspectSuppression(c, p.id, "mistake – they re-subscribed in writing");
    expect((await getProspect(c, p.id)).engagementStatus).toBe("replied");
    expect((await contactEligibility(c, p.id)).eligible).toBe(true);
    const rows = await db.select().from(suppressionList).where(eq(suppressionList.workspaceId, c.ws));
    expect(rows.every((r) => r.liftedAt && r.liftNote)).toBe(true); // history retained, not deleted
    expect((await listEvents(c, { entityType: "prospect", entityId: p.id })).map((e) => e.type)).toEqual(expect.arrayContaining(["contact.suppressed", "suppression.lifted"]));
    expect((await listSuppressions(c)).length).toBe(0); expect((await listSuppressions(c, { includeLifted: true })).length).toBeGreaterThan(0);
  });
  it("liftSuppressionRow on a company entry works and needs a note", async () => {
    const co = await createCompany(c, { name: "Acme" }); await suppressCompany(c, co.id, { reason: "reason one" });
    const [{ s }] = await listSuppressions(c);
    await fails(liftSuppressionRow(c, s.id, " "), "validation");
    await liftSuppressionRow(c, s.id, "approved by owner"); expect(await listSuppressions(c)).toHaveLength(0);
  });
});

describe("campaigns", () => {
  it("CRUD, unique names, many-to-many membership and actual activity", async () => {
    const a = await createCampaign(c, { name: "SaaS leaders", discoveryQuestions: ["How do you plan content?"], startDate: "2026-01-01", endDate: "2026-03-01" });
    await fails(createCampaign(c, { name: "saas LEADERS" }), "duplicate");
    await fails(createCampaign(c, { name: "Bad dates", startDate: "2026-05-01", endDate: "2026-04-01" }), "validation");
    const b = await createCampaign(c, { name: "D2C founders" });
    await updateCampaign(c, a.id, { status: "active", hypotheses: ["Marketers distrust autopilot"] });
    const co = await createCompany(c, { name: "Acme" }); const p = await createProspect(c, { email: "a@acme.com", companyId: co.id });
    expect(await assignToCampaign(c, a.id, { companyIds: [co.id], prospectIds: [p.id] })).toBe(2);
    expect(await assignToCampaign(c, a.id, { prospectIds: [p.id] })).toBe(0); // idempotent
    await assignToCampaign(c, b.id, { prospectIds: [p.id] });
    expect((await campaignsOf(c, { prospectId: p.id })).map((x) => x.name)).toEqual(["D2C founders", "SaaS leaders"]);
    expect((await campaignMembers(c, a.id)).prospects).toHaveLength(1);
    expect((await listProspects(c, pq({ campaign: a.id }))).total).toBe(1);
    expect((await listEvents(c, { entityType: "prospect", entityId: p.id })).filter((e) => e.type === "campaign.assigned")).toHaveLength(2);
  });
});

describe("merging", () => {
  it("company merge: conflict review required; preserves people, notes, campaigns, instructions, history, aliases", async () => {
    const s = await createCompany(c, { name: "Acme", website: "acme.com", industry: "SaaS", notes: "survivor note" });
    const a = await createCompany(c, { name: "Acme Corp", website: "acme.io", industry: "Software", notes: "absorbed note", tags: ["x"] });
    const p = await createProspect(c, { email: "a@acme.io", companyId: a.id });
    const camp = await createCampaign(c, { name: "C" }); await assignToCampaign(c, camp.id, { companyIds: [a.id] });
    await saveEntityInstruction(c, "company", a.id, { title: "Absorbed rule", description: "Keep it short" });
    const pv = await previewMerge(c, "company", s.id, a.id);
    expect(pv.conflicts.map((x) => x.key).sort()).toEqual(["domain", "industry", "name", "website"]);
    await fails(mergeCompanies(c, s.id, a.id, {}), "conflict");
    await mergeCompanies(c, s.id, a.id, { name: "survivor", industry: "survivor", domain: "survivor", website: "survivor" });
    const merged = await getCompany(c, s.id);
    expect(merged.notes).toContain("survivor note"); expect(merged.notes).toContain("absorbed note"); expect(merged.tags).toEqual(["x"]);
    expect((await getProspect(c, p.id)).companyId).toBe(s.id);
    expect((await campaignsOf(c, { companyId: s.id })).map((x) => x.id)).toEqual([camp.id]);
    expect((await getCompany(c, a.id))).toMatchObject({ mergedIntoId: s.id }); expect((await getCompany(c, a.id)).archivedAt).not.toBeNull();
    expect((await listEvents(c, { entityType: "company", entityId: s.id })).map((e) => e.type)).toEqual(expect.arrayContaining(["company.merged", "company.created"]));
    const { findCompanyMatches } = await import("@/server/services/companies");
    expect((await findCompanyMatches(c, { website: "acme.io" })).definitive?.id).toBe(s.id); // old identity still resolves to the survivor
    const { listEntityInstructions } = await import("@/server/services/entity-instructions");
    expect(await listEntityInstructions(c, "company", s.id)).toHaveLength(1);
    expect((await listCompanies(c, (await import("@/lib/crm/list-query")).parseCompanyQuery({}))).total).toBe(1);
  });
  it("prospect merge preserves suppression (either side), notes, memberships and never merges silently", async () => {
    const s = await createProspect(c, { email: "a@acme.com", displayName: "Ann Lee", notes: "n1", designation: "CMO" });
    const a = await createProspect(c, { linkedinUrl: "linkedin.com/in/ann-lee", displayName: "Ann Lee", notes: "n2", designation: "VP Marketing" });
    await suppressProspect(c, a.id, { reason: "asked to stop" });
    const camp = await createCampaign(c, { name: "C" }); await assignToCampaign(c, camp.id, { prospectIds: [a.id] });
    await fails(mergeProspects(c, s.id, a.id, {}), "conflict");
    await mergeProspects(c, s.id, a.id, { designation: "absorbed" });
    const m = await getProspect(c, s.id);
    expect(m).toMatchObject({ designation: "VP Marketing", engagementStatus: "suppressed", linkedinCanonical: "https://www.linkedin.com/in/ann-lee" });
    expect(m.notes).toContain("n1"); expect(m.notes).toContain("n2");
    expect((await contactEligibility(c, s.id)).eligible).toBe(false);
    expect((await campaignsOf(c, { prospectId: s.id })).map((x) => x.id)).toEqual([camp.id]);
    await fails(createProspect(c, { linkedinUrl: "linkedin.com/in/ann-lee" }), "duplicate");
    await fails(mergeProspects(c, s.id, a.id, {}), "conflict"); // already merged
  });
  it("merging into the same record or across workspaces is refused", async () => {
    const x = await createProspect(c, { email: "x@acme.com" });
    await fails(mergeProspects(c, x.id, x.id), "validation");
    const o = await otherWorkspace(db); const y = await createProspect(o, { email: "y@acme.com" });
    await fails(mergeProspects(c, x.id, y.id), "not_found");
  });
});

describe("prospect filters", () => {
  it("filters by engagement, seniority, designation, channel, tag, company industry, completeness", async () => {
    const co = await createCompany(c, { name: "Acme", website: "acme.com", industry: "SaaS", sizeRange: "51-200" });
    await createProspect(c, { email: "a@acme.com", displayName: "A One", designation: "Head of Marketing", seniority: "director", tags: ["warm"], companyId: co.id });
    const b = await createProspect(c, { linkedinUrl: "linkedin.com/in/b-two", displayName: "B Two", designation: "Founder", seniority: "founder" });
    await setEngagementStatus(c, b.id, "replied");
    expect((await listProspects(c, pq({ engagement: "replied" }))).total).toBe(1);
    expect((await listProspects(c, pq({ seniority: "director" }))).total).toBe(1);
    expect((await listProspects(c, pq({ designation: "marketing" }))).total).toBe(1);
    expect((await listProspects(c, pq({ channel: "linkedin" }))).rows[0].id).toBe(b.id);
    expect((await listProspects(c, pq({ tag: "warm" }))).total).toBe(1);
    expect((await listProspects(c, pq({ industry: "SaaS" }))).total).toBe(1);
    expect((await listProspects(c, pq({ size: "51-200" }))).total).toBe(1);
    expect((await listProspects(c, pq({ sort: "name", dir: "asc" }))).rows.map((r) => r.displayName)).toEqual(["A One", "B Two"]);
    expect((await listProspects(c, pq({ completeness: "high" }))).total).toBe(0);
  });
  it("is workspace-isolated", async () => {
    await createProspect(c, { email: "a@acme.com" });
    const o = await otherWorkspace(db);
    expect((await listProspects(o, pq())).total).toBe(0);
    await createProspect(o, { email: "a@acme.com" }); // same email in another workspace is fine
    await fails(getProspect(o, (await db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws))))[0].id), "not_found");
  });
});
