import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { outreachDraftVersions, outreachDrafts, outreachPackages } from "@/db/schema";
import { generatePackage } from "@/server/outreach/generate";
import { suppressProspect } from "@/server/services/suppression";
import { dbAiStore } from "@/server/ai/provider";
import { saveOutreachSettings } from "@/server/outreach/settings";
import { MockProvider } from "@/lib/ai/mock";
import { ctxOf } from "./crm-helpers";
import { FOUNDED, liveWriter, seed } from "./outreach-helpers";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";
import type { GenerateInput } from "@/lib/outreach/prompts";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const refFor = (i: GenerateInput, text: string) => i.evidence.find((e) => e.claim.includes(text))?.ref ?? "E1";
const distinct = (i: GenerateInput) => {
  const r = refFor(i, "marketing analytics"); const obs = "I read that Acme Fixture builds marketing analytics software for retail brands.";
  return { candidates: [
    { body: `Hi Priya,\n\n${obs} How does your team plan and coordinate campaign work today?\n\nThanks,`, claims: [{ excerpt: obs, type: "company_fact" as const, evidenceRefs: [r] }], strategy: "research" as const },
    { body: "Hi Priya,\n\nHow does your team plan and coordinate campaign work today?\n\nI'm asking because I'm researching how retail marketing teams work.\n\nThanks,", strategy: "direct_question" as const, subject: "One quick question" },
    { body: "Hi Priya,\n\nI'm curious how retail marketing teams juggle measurement and planning across channels. What does that look like for you?\n\nThanks,", strategy: "curiosity" as const, subject: "Curious about your approach" },
  ] };
};

describe("outreach package generation", () => {
  it("one combined generate call + one independent critique call; three variations; nothing sent; provenance stored", async () => {
    const { pr } = await seed(c, { publishBusiness: true }); const p = liveWriter({ gen: distinct });
    const r = await generatePackage(c, { prospectId: pr.id, kinds: ["email"], variations: 3 }, { provider: p, store: dbAiStore(c) });
    if (!r.ok) throw new Error("blocked"); expect(r.draftIds).toHaveLength(3);
    expect(p.calls["outreach.generate"]).toBe(1); expect(p.calls["outreach.critique"]).toBe(1); expect(r.counters.aiCalls).toBeLessThanOrEqual(4);
    const [pkg] = await db.select().from(outreachPackages).where(eq(outreachPackages.id, r.packageId));
    expect(pkg).toMatchObject({ simulated: false, status: "ready" }); expect(pkg.instructionRef).toMatchObject({ versionNumber: 1 }); expect((pkg.instructionSnapshot as { compiledText: string }).compiledText).toContain("SYSTEM RULES");
    expect((pkg.evidenceSnapshot as { items: unknown[] }).items.length).toBeGreaterThan(0);
    const vs = await db.select().from(outreachDraftVersions); expect(vs.every((v) => v.source === "generated" || v.source === "refined")).toBe(true);
    const bodies = new Set(vs.filter((v) => v.source === "generated").map((v) => v.body)); expect(bodies.size).toBe(3);
    expect(vs.find((v) => v.body.includes("Sam Rivera"))).toBeTruthy();   // CONFIGURED signature appended by the system
  });
  it("a fabricated personalisation that reads well is a HARD failure (no evidence mapping) and the draft is quality_blocked", async () => {
    const { pr } = await seed(c); const lie = "I saw that Acme Fixture recently raised a Series B round led by Globex Capital.";
    const p = liveWriter({ gen: () => ({ candidates: [{ body: `Hi Priya,\n\n${lie} How does your team plan campaign work?\n\nThanks,`, claims: [] }] }) });
    const r = await generatePackage(c, { prospectId: pr.id, kinds: ["email"], variations: 1, refine: false }, { provider: p, store: dbAiStore(c) });
    if (!r.ok) throw new Error("blocked"); const [d] = await db.select().from(outreachDrafts).where(eq(outreachDrafts.id, r.draftIds[0])); expect(d.status).toBe("quality_blocked"); expect(r.noEligibleDraft).toBe(true);
    const [v] = await db.select().from(outreachDraftVersions); expect(JSON.stringify(v.evaluation)).toContain("unsupported_factual_claim");
  });
  it("citing real evidence for an unrelated claim is rejected by alignment (not just 'has a citation')", async () => {
    const { pr } = await seed(c); const lie = "Acme Fixture serves more than 400 enterprise customers across Europe.";
    const p = liveWriter({ gen: (i) => ({ candidates: [{ body: `Hi Priya,\n\n${lie} How does your team plan campaign work?\n\nThanks,`, claims: [{ excerpt: lie, type: "company_fact", evidenceRefs: [refFor(i, "marketing analytics")] }] }] }) });
    const r = await generatePackage(c, { prospectId: pr.id, kinds: ["email"], variations: 1, refine: false }, { provider: p, store: dbAiStore(c) }); if (!r.ok) throw new Error();
    const [v] = await db.select().from(outreachDraftVersions); expect(v.blocking).toBe(true);
  });
  it("a suppressed prospect yields NO draft and no AI call", async () => {
    const { pr } = await seed(c); await suppressProspect(c, pr.id, { reason: "asked to stop" }); const p = liveWriter();
    const r = await generatePackage(c, { prospectId: pr.id }, { provider: p, store: dbAiStore(c) });
    expect(r).toMatchObject({ ok: false, blocked: true }); expect(Object.keys(p.calls)).toHaveLength(0); expect(await db.select().from(outreachDrafts)).toHaveLength(0);
  });
  it("identical repeat is served from the persistent cache (0 AI calls); explicit regeneration bypasses it", async () => {
    const { pr } = await seed(c); const p = liveWriter({ gen: distinct }); const deps = { provider: p, store: dbAiStore(c) };
    const a = await generatePackage(c, { prospectId: pr.id, refine: false }, deps); if (!a.ok) throw new Error(); const calls1 = a.counters.aiCalls; expect(calls1).toBe(2);
    const b = await generatePackage(c, { prospectId: pr.id, refine: false }, deps); if (!b.ok) throw new Error(); expect(b.counters.aiCalls).toBe(0); expect(b.counters.aiCacheHits).toBe(2);
    const f = await generatePackage(c, { prospectId: pr.id, refine: false, forceRefresh: true }, deps); if (!f.ok) throw new Error(); expect(f.counters.aiCalls).toBe(2);
  });
  it("refinement is bounded: at most one round, and a WORSE revision is not adopted (lineage kept)", async () => {
    const { pr } = await seed(c); const bad = "Hi Priya,\n\nWe've built a platform that unlocks unprecedented growth. Want a call?\n\nThanks,";
    const p = liveWriter({ gen: () => ({ candidates: [{ body: "Hi Priya,\n\nHow do marketing teams plan campaign work? And what tools do you use? Would a quick call help?\n\nThanks,", claims: [] }] }), refine: () => ({ subject: "Hi", body: bad, changes: ["worse"], claims: [], primaryQuestion: "" }) });
    const r = await generatePackage(c, { prospectId: pr.id, kinds: ["email"], variations: 1 }, { provider: p, store: dbAiStore(c) }); if (!r.ok) throw new Error();
    expect(p.calls["outreach.refine"]).toBe(1); expect(r.counters.aiCalls).toBeLessThanOrEqual(4);
    const vs = await db.select().from(outreachDraftVersions).orderBy(outreachDraftVersions.number); expect(vs.map((v) => v.source)).toEqual(["generated", "refined"]);
    const [d] = await db.select().from(outreachDrafts); expect(d.currentVersionId).toBe(vs[0].id); expect(vs[1].note).toMatch(/NOT adopted/); expect(vs[1].parentVersionId).toBe(vs[0].id);
  });
  it("the refinement is skipped when the AI budget cannot cover refine + re-evaluate", async () => {
    const { pr } = await seed(c); await saveOutreachSettings(c, { maxAiCallsPerPackage: 2 }); const p = liveWriter({ gen: () => ({ candidates: [{ body: "Hi Priya,\n\nHow do marketing teams plan work? And what tools? Would a quick call help?\n\nThanks," }] }) });
    const r = await generatePackage(c, { prospectId: pr.id, kinds: ["email"], variations: 1 }, { provider: p, store: dbAiStore(c) }); if (!r.ok) throw new Error(); expect(p.calls["outreach.refine"] ?? 0).toBe(0); expect(r.counters.aiCalls).toBe(2); expect(r.notes.join()).toMatch(/budget/i);
  });
  it("cancellation after the AI calls writes NOTHING (no partial draft)", async () => {
    const { pr } = await seed(c); const ac = new AbortController(); const p = liveWriter({ gen: () => ({ candidates: [{ body: "Hi Priya,\n\nHow do you plan campaign work today?\n\nThanks," }] }) }); const orig = p.complete.bind(p);
    p.complete = async (q) => { const r = await orig(q); if (q.agent === "outreach.critique") ac.abort(); return r; };
    await expect(generatePackage(c, { prospectId: pr.id, kinds: ["email"], variations: 1, refine: false }, { provider: p, store: dbAiStore(c), signal: ac.signal })).rejects.toThrow(/Cancelled/); expect(await db.select().from(outreachDrafts)).toHaveLength(0); expect(await db.select().from(outreachPackages)).toHaveLength(0);
  });
  it("mock provider: everything is labelled simulated and the pipeline completes within budget", async () => {
    const { pr } = await seed(c); const r = await generatePackage(c, { prospectId: pr.id, kinds: ["email", "linkedin_connection", "linkedin_dm"] }, { provider: new MockProvider(), store: dbAiStore(c) }); if (!r.ok) throw new Error();
    expect(r.simulated).toBe(true); expect(r.counters.aiCalls).toBeLessThanOrEqual(4); const ds = await db.select().from(outreachDrafts); expect(ds.length).toBe(5); expect(ds.every((d) => d.simulated)).toBe(true);
  });
  it("evidence text is exposed to the model only via refs; the recipient email address is never sent", async () => {
    const { pr } = await seed(c); let seen = ""; const p = liveWriter({ gen: (i) => { seen = JSON.stringify(i); return { candidates: [] }; } });
    await generatePackage(c, { prospectId: pr.id, kinds: ["email"], variations: 1, refine: false }, { provider: p, store: dbAiStore(c) });
    expect(seen).not.toContain("priya@acme-fixture.test"); expect(seen).not.toContain("linkedin.com/in/"); expect(seen).toContain(FOUNDED.slice(0, 20));
  });
});
