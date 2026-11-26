import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { fieldFacts, researchFindings, researchJobs } from "@/db/schema";
import { createCompany, getCompany } from "@/server/services/companies";
import { createProspect } from "@/server/services/prospects";
import { addFact, getFieldInfo, listFacts, setVerification } from "@/server/services/provenance";
import { createJob, runJob } from "@/server/research/jobs";
import { companyIntelligence, prospectIntelligence, researchStats } from "@/server/research/queries";
import { rejectFinding, resolveFactConflict, resolveFindingConflict, restoreFinding, verifyFinding } from "@/server/research/verification";
import { applyPaste, previewPaste } from "@/server/research/paste";
import { addPastedSource, getSource, sourceVersions, storeFetched } from "@/server/research/sources";
import { handleWorker } from "@/server/research/worker";
import { saveEntityInstruction } from "@/server/services/entity-instructions";
import { listEvents } from "@/server/services/activity";
import { ctxOf } from "./crm-helpers";
import { mockDeps, scripted } from "./research-helpers";
import { otherWorkspace } from "./db";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";
import type { AiProvider } from "@/lib/ai/provider";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const acme = () => createCompany(c, { name: "Acme Fixture", website: "https://acme-fixture.test" });
const rows = (companyId: string) => db.select().from(researchFindings).where(eq(researchFindings.companyId, companyId));
const live = (extract: (r: { user: string }) => unknown, analyse: unknown = { hypotheses: [], opportunities: [], questions: [], avoidTopics: [] }): AiProvider => scripted({ "research.extract": extract as never, "research.analyse": () => analyse, "research.paste": extract as never });
const claim = (sourceId: string, o: object = {}) => ({ sourceId, scope: "company", category: "identity", claim: "Acme Fixture was founded in 2015", excerpt: "Acme Fixture was founded in 2015 and builds marketing analytics software for retail brands.", confidence: "high", relevance: 80, ...o });
async function runLive(co: { id: string }, extract: (r: { user: string }) => unknown, analyse?: unknown, prospectId?: string) { const p = live(extract, analyse); const d = mockDeps(c, undefined, p); const { job } = await createJob(c, { companyId: co.id, prospectId, mode: "quick" }, { provider: p }); return runJob(c, job.id, d); }
const aboutClaim = (req: { user: string }) => { const d = JSON.parse(req.user) as { sources: { id: string; url: string }[] }; const s = d.sources.find((x) => x.url.includes("about")) ?? d.sources[0]; return { claims: [claim(s.id)] }; };

describe("manual verification of findings", () => {
  it("a person verifies or rejects findings; who/when recorded; rejected disappear from intelligence but are retained; restore works", async () => {
    const co = await acme(); await runLive(co, aboutClaim);
    const [f] = (await rows(co.id)).filter((x) => x.status === "accepted"); expect(f).toMatchObject({ verification: "unverified", verifiedBy: null });
    await verifyFinding(c, f.id); const v = (await rows(co.id)).find((x) => x.id === f.id)!; expect(v).toMatchObject({ verification: "verified", verifiedBy: "test" }); expect(v.verifiedAt).toBeTruthy();
    await rejectFinding(c, f.id, "wrong page"); expect((await companyIntelligence(c, co.id)).findings.find((x) => x.id === f.id)).toBeUndefined();
    const withRej = await companyIntelligence(c, co.id, { includeRejected: true }); expect(withRej.findings.find((x) => x.id === f.id)).toMatchObject({ verification: "rejected" });
    await restoreFinding(c, f.id); expect((await companyIntelligence(c, co.id)).findings.find((x) => x.id === f.id)?.verification).toBe("unverified");
    expect((await listEvents(c, { entityType: "company", entityId: co.id })).map((e) => e.type)).toEqual(expect.arrayContaining(["finding.verified", "finding.rejected", "finding.restored"]));
  });
  it("claims rejected by automated verification cannot be 'verified' by clicking", async () => {
    const co = await acme(); await runLive(co, (req) => { const d = JSON.parse(req.user) as { sources: { id: string }[] }; return { claims: [claim(d.sources[0].id, { excerpt: "Totally invented sentence that is not on the page at all." })] }; });
    const [bad] = (await rows(co.id)).filter((x) => x.status === "rejected"); await expect(verifyFinding(c, bad.id)).rejects.toMatchObject({ code: "conflict" });
  });
  it("verifying a mirrored finding verifies its fact; fact origin is public_source, never verified automatically", async () => {
    const co = await acme(); await runLive(co, (req) => { const d = JSON.parse(req.user) as { sources: { id: string; url: string }[] }; const s = d.sources.find((x) => x.url.includes("about")) ?? d.sources[0]; return { claims: [claim(s.id, { category: "industry", claim: "Acme Fixture builds marketing analytics software for retail brands", excerpt: "Acme Fixture was founded in 2015 and builds marketing analytics software for retail brands." })] }; });
    const info = await getFieldInfo(c, "company", co.id); expect(info.industry).toMatchObject({ origin: "public_source", verification: "unverified" });
    const [f] = (await rows(co.id)).filter((x) => x.field === "industry"); await verifyFinding(c, f.id); expect((await getFieldInfo(c, "company", co.id)).industry.verification).toBe("verified");
  });
});

describe("research never overwrites existing facts; conflicts are retained and resolvable", () => {
  it("research-mode facts never supersede user-provided or verified values", async () => {
    const co = await createCompany(c, { name: "Acme Fixture", website: "https://acme-fixture.test", industry: "Retail" });
    const r = await addFact(db, c, "company", co.id, { field: "industry", value: "Manufacturing", origin: "public_source", sourceUrl: "https://x.test" }, "research"); expect(r.conflict).toBe(true);
    const facts = (await listFacts(c, "company", co.id)).filter((f) => f.field === "industry"); expect(facts.find((f) => f.isCurrent)?.value).toBe("Retail"); expect(facts.find((f) => f.stance === "contradicts")).toMatchObject({ isCurrent: false, origin: "public_source" });
    expect((await getCompany(c, co.id)).industry).toBe("Retail"); expect((await getFieldInfo(c, "company", co.id)).industry.conflicts).toBe(1);
    expect((await addFact(db, c, "company", co.id, { field: "industry", value: "Retail", origin: "public_source" }, "research")).conflict).toBe(false);   // agreement is fine
    const fresh = await addFact(db, c, "company", co.id, { field: "stage", value: "Seed", origin: "public_source" }, "research"); expect(fresh.conflict).toBe(false); expect((await getFieldInfo(c, "company", co.id)).stage.origin).toBe("public_source");  // no prior value ⇒ becomes current
    const user = await addFact(db, c, "company", co.id, { field: "industry", value: "Wholesale", origin: "user_provided" }, "user"); expect(user.conflict).toBe(false);   // a person's explicit edit may supersede
  });
  it("resolving a fact conflict makes the chosen fact current and keeps the others", async () => {
    const co = await createCompany(c, { name: "Acme Fixture", website: "https://acme-fixture.test", industry: "Retail" });
    await addFact(db, c, "company", co.id, { field: "industry", value: "Manufacturing", origin: "public_source" }, "research");
    const contra = (await listFacts(c, "company", co.id)).find((f) => f.stance === "contradicts")!; await resolveFactConflict(c, contra.id);
    const after = (await listFacts(c, "company", co.id)).filter((f) => f.field === "industry"); expect(after.filter((f) => f.isCurrent).map((f) => f.value)).toEqual(["Manufacturing"]); expect(after.length).toBeGreaterThanOrEqual(2);
    expect((await listEvents(c, { entityType: "company", entityId: co.id })).map((e) => e.type)).toContain("conflict.resolved");
    await expect(resolveFactConflict(c, "00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({ code: "not_found" });
  });
  it("conflicting accepted findings from different sources share a group; choosing a preferred one deletes nothing", async () => {
    const co = await acme(); const p = live((req) => { const d = JSON.parse(req.user) as { sources: { id: string; url: string }[] }; const a = d.sources.find((x) => x.url.includes("about")) ?? d.sources[0]; const o = d.sources.find((x) => x !== a) ?? a; return { claims: [claim(a.id, { category: "industry", claim: "Acme Fixture builds marketing analytics software for retail brands", excerpt: "Acme Fixture was founded in 2015 and builds marketing analytics software for retail brands." }), claim(o.id, { category: "industry", claim: "Acme Fixture is a software platform that helps retail brands measure marketing performance", excerpt: "Acme Fixture is a software platform that helps retail brands measure marketing performance across channels." })] }; });
    const d = mockDeps(c, undefined, p); const { job } = await createJob(c, { companyId: co.id, mode: "quick" }, { provider: p }); await runJob(c, job.id, d);
    const intel = await companyIntelligence(c, co.id); expect(intel.conflicts.length).toBe(1); const [, list] = intel.conflicts[0]; expect(list.length).toBe(2);
    await resolveFindingConflict(c, list[0].id); const after = (await rows(co.id)).filter((f) => f.conflictGroup); expect(after.filter((f) => f.preferred)).toHaveLength(1); expect(after).toHaveLength(2);
    await expect(resolveFindingConflict(c, (await rows(co.id)).find((f) => !f.conflictGroup)?.id ?? "00000000-0000-4000-8000-000000000000")).rejects.toBeTruthy();
  });
});

describe("source versions", () => {
  it("changed pages create a new version (history kept); identical pages dedupe; pasted text is preserved verbatim", async () => {
    const co = await acme(); const mk = (body: string) => ({ ok: true as const, finalUrl: "https://acme-fixture.test/about", canonicalUrl: "https://acme-fixture.test/about", status: 200, contentType: "text/html", body, bytes: body.length, hash: "h", redirects: [], fetchedAt: new Date() });
    const a = await storeFetched(c, co.id, mk("<main><p>Version one of the about page, long enough to matter.</p></main>"), { maxChars: 1000 });
    const same = await storeFetched(c, co.id, mk("<main><p>Version one of the about page, long enough to matter.</p></main>"), { maxChars: 1000 }); expect(same.reused).toBe(true); expect(same.source.id).toBe(a.source.id);
    const b = await storeFetched(c, co.id, mk("<main><p>Version two of the about page, now with different content.</p></main>"), { maxChars: 1000 });
    const vs = await sourceVersions(c, b.source.id); expect(vs).toHaveLength(2); expect(vs.filter((v) => v.isCurrent)).toHaveLength(1); expect((await getSource(c, a.source.id)).isCurrent).toBe(false); expect(b.source.supersedesId).toBe(a.source.id);
    const text = "  Priya Rao leads demand generation at Acme Fixture.\n\nShe said automation helps.  "; const ps = await addPastedSource(c, co.id, { text, kind: "prospect" }); expect(ps.text).toBe(text.trim()); expect(ps).toMatchObject({ userSupplied: true, firstParty: false, origin: "pasted" });
    await expect(addPastedSource(c, co.id, { text: "short", kind: "company" })).rejects.toMatchObject({ code: "validation" });
  });
});

describe("Smart Paste (AI-assisted, review-then-apply)", () => {
  const text = "Acme Fixture was founded in 2015 and builds marketing analytics software for retail brands. Priya Rao leads demand generation at Acme Fixture. Reach her at priya@acme-fixture.test or https://www.linkedin.com/in/priya-rao.";
  it("mock provider: preview is labelled SIMULATED, items are verified against the text, deterministic extraction is shown, nothing is stored until applied", async () => {
    const co = await acme(); const pr = await createProspect(c, { email: "p@acme-fixture.test", displayName: "Priya Rao", companyId: co.id });
    const prev = await previewPaste(c, { companyId: co.id, prospectId: pr.id, text, hint: "prospect" });
    expect(prev.simulated).toBe(true); expect(prev.note).toMatch(/SIMULATED/); expect(prev.items.length).toBeGreaterThan(0); expect(prev.items.every((i) => ["accepted", "flagged", "rejected"].includes(i.status))).toBe(true);
    expect(prev.deterministic.map((d) => d.field)).toEqual(expect.arrayContaining(["prospect.email", "prospect.linkedinUrl"])); expect((await rows(co.id))).toHaveLength(0);
  });
  it("apply stores the original text as a user-supplied source, findings start unverified and simulated, simulated results never become facts", async () => {
    const co = await acme(); const prev = await previewPaste(c, { companyId: co.id, text, hint: "company" });
    const res = await applyPaste(c, { companyId: co.id, text, hint: "company" }, prev.items.filter((i) => i.status !== "rejected")); expect(res.stored).toBeGreaterThan(0);
    const src = await getSource(c, res.sourceId); expect(src.text).toBe(text); expect(src.userSupplied).toBe(true);
    const f = await rows(co.id); expect(f.every((x) => x.simulated && x.evidenceClass === "user_supplied" && x.verification === "unverified" && x.jobId === null)).toBe(true);
    expect((await listFacts(c, "company", co.id)).filter((x) => x.origin === "user_provided" && x.sourceNote?.startsWith("Pasted"))).toHaveLength(0);
    expect((await listEvents(c, { entityType: "company", entityId: co.id })).map((e) => e.type)).toContain("paste.applied");
  });
  it("apply does NOT trust the client: fabricated excerpts and unnamed-person claims are skipped", async () => {
    const co = await acme(); const nameless = await createProspect(c, { email: "n@acme-fixture.test", companyId: co.id });
    const res = await applyPaste(c, { companyId: co.id, prospectId: nameless.id, text, hint: "prospect" }, [
      { scope: "company", category: "identity", claim: "Acme Fixture was founded in 2015", excerpt: "Acme Fixture was founded in 2015 and builds marketing analytics software for retail brands.", confidence: "high" },
      { scope: "company", category: "stage", claim: "Acme Fixture raised 50 million dollars", excerpt: "Acme Fixture raised 50 million dollars in a Series B round led by Globex Capital.", confidence: "high" },
      { scope: "prospect", category: "responsibilities", claim: "Priya Rao leads demand generation", excerpt: "Priya Rao leads demand generation at Acme Fixture.", confidence: "high" },
    ]);
    expect(res).toMatchObject({ stored: 1, skipped: 2 }); const f = await rows(co.id); expect(f).toHaveLength(1); expect(f[0].confidence).toBe("medium");   // user-supplied is capped at medium
  });
  it("live-style provider: contradictions with profile and VERIFIED facts are surfaced and verified facts are never overwritten", async () => {
    const co = await createCompany(c, { name: "Acme Fixture", website: "https://acme-fixture.test", industry: "Wholesale" });
    const [f0] = await db.select().from(fieldFacts).where(and(eq(fieldFacts.entityId, co.id), eq(fieldFacts.field, "industry"))); await setVerification(c, f0.id, "verified");
    const p = live(() => ({ items: [{ scope: "company", category: "industry", claim: "Acme Fixture builds marketing analytics software for retail brands", excerpt: "Acme Fixture was founded in 2015 and builds marketing analytics software for retail brands.", confidence: "high" }] }));
    const prev = await previewPaste(c, { companyId: co.id, text, hint: "company" }, { provider: p }); expect(prev.simulated).toBe(false); expect(prev.items[0].contradictions.map((x) => x.text).join(" ")).toMatch(/VERIFIED fact/);
    await applyPaste(c, { companyId: co.id, text, hint: "company" }, prev.items, { provider: p });
    const facts = (await listFacts(c, "company", co.id)).filter((f) => f.field === "industry"); expect(facts.find((f) => f.isCurrent)?.value).toBe("Wholesale"); expect(facts.some((f) => f.stance === "contradicts" && !f.isCurrent)).toBe(true);
    expect((await getCompany(c, co.id)).industry).toBe("Wholesale");
  });
  it("blocked by conflicting mandatory instructions; cross-company prospect and oversized text are refused", async () => {
    const co = await acme(); await saveEntityInstruction(c, "company", co.id, { title: "A", description: "Always include the pricing link.", classification: "mandatory" }); await saveEntityInstruction(c, "company", co.id, { title: "B", description: "Never include the pricing link.", classification: "mandatory" });
    await expect(previewPaste(c, { companyId: co.id, text, hint: "company" })).rejects.toMatchObject({ code: "conflict" });
    const other = await createCompany(c, { name: "Other", website: "https://other-fixture.test" }); const p = await createProspect(c, { email: "x@other-fixture.test", companyId: other.id });
    await expect(previewPaste(c, { companyId: co.id, prospectId: p.id, text, hint: "prospect" })).rejects.toMatchObject({ code: "validation" });
    await expect(previewPaste(c, { companyId: co.id, text: "x".repeat(60_000), hint: "company" })).rejects.toBeTruthy();
  });
});

describe("prospect personalisation readiness and stats", () => {
  it("company-only evidence ⇒ personalisation limited to company context (not blocked); no name ⇒ explicit blocker; simulated-only ⇒ not usable", async () => {
    const co = await acme(); const nameless = await createProspect(c, { email: "n@acme-fixture.test", companyId: co.id });
    await runLive(co, aboutClaim, { hypotheses: [], opportunities: [{ scope: "company", observation: "Founded in 2015 with a focus on retail analytics", evidenceFindingIds: ["__first__"], whyRelevant: "w", persona: "p", discoveryRelevance: "d", conversationStarter: "s", overclaimRisk: "low", suitableForExternalUse: true, conversationPotential: 0.6 }], questions: [], avoidTopics: [] });
    const r = await prospectIntelligence(c, nameless.id); if (!r.linked) throw new Error(); expect(r.readiness.personalisation).toBe("company_only"); expect(r.readiness.summary).toMatch(/NOT blocked/); expect(r.readiness.blockers.join()).toMatch(/No confirmed prospect name/);
    const unlinked = await createProspect(c, { email: "u@x.com" }); expect((await prospectIntelligence(c, unlinked.id)).readiness.level).toBe("none");
    const co2 = await createCompany(c, { name: "Mock Fixture", website: "https://partial-fixture.test" }); const d = mockDeps(c); const { job } = await createJob(c, { companyId: co2.id, mode: "quick" }, { provider: d.provider }); await runJob(c, job.id, d);
    const p2 = await createProspect(c, { email: "m@partial-fixture.test", displayName: "Mo Lee", companyId: co2.id }); const r2 = await prospectIntelligence(c, p2.id); if (!r2.linked) throw new Error(); expect(r2.readiness.level).toBe("simulated"); expect(r2.readiness.personalisation).toBe("none"); expect(r2.readiness.blockers.join()).toMatch(/SIMULATED/);
  });
  it("overview stats count REAL research only; simulated runs are tallied separately", async () => {
    const co = await acme(); await runLive(co, aboutClaim);
    const co2 = await createCompany(c, { name: "Partial Fixture", website: "https://partial-fixture.test" }); const d = mockDeps(c); const { job } = await createJob(c, { companyId: co2.id, mode: "quick" }, { provider: d.provider }); await runJob(c, job.id, d);
    const s = await researchStats(c); expect(s).toMatchObject({ companiesResearched: 1, completed: 1, simulatedRuns: 1, evidenceBacked: 1 }); expect(s.aiRequests).toBe(2); expect(s.tokens).toBeGreaterThan(0);
  });
  it("is workspace-isolated", async () => {
    const co = await acme(); await runLive(co, aboutClaim); const o = await otherWorkspace(db);
    await expect(companyIntelligence(o, co.id)).rejects.toMatchObject({ code: "not_found" }); expect((await researchStats(o)).evidenceBacked).toBe(0);
    const [f] = await rows(co.id); await expect(verifyFinding(o, f.id)).rejects.toMatchObject({ code: "not_found" }); await expect(rejectFinding(o, f.id)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("worker endpoint", () => {
  const req = (token?: string) => new Request("http://x/api/research/worker?budgetMs=5000", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} });
  it("is disabled without a token, rejects wrong tokens (constant-time), and runs queued jobs with the right one", async () => {
    const co = await acme(); const { job } = await createJob(c, { companyId: co.id, mode: "quick" });
    expect((await handleWorker(req("t"), c, { env: {} as never })).status).toBe(503); expect((await handleWorker(req(), c, { env: { RESEARCH_WORKER_TOKEN: "secret" } as never })).status).toBe(401); expect((await handleWorker(req("wrong"), c, { env: { RESEARCH_WORKER_TOKEN: "secret" } as never })).status).toBe(401);
    expect((await db.select().from(researchJobs).where(eq(researchJobs.id, job.id)))[0].status).toBe("queued");
    const ok = await handleWorker(req("secret"), c, { env: { RESEARCH_WORKER_TOKEN: "secret" } as never, deps: async (cx) => mockDeps(cx) }); expect(ok.status).toBe(200); const body = await ok.json(); expect(body.processed).toHaveLength(1);
    expect((await db.select().from(researchJobs).where(eq(researchJobs.id, job.id)))[0].status).toMatch(/completed|partial/);
  });
});
