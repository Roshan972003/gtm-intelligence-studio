import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { outreachApprovals, outreachDraftVersions, outreachDrafts, outreachEvents, prospects, researchFindings } from "@/db/schema";
import { generatePackage } from "@/server/outreach/generate";
import { addVersion, approveDraft, archiveDraft, composeDraft, editDraft, getDraft, getDraftDetail, hashContent, recordCopied, recordManualSend, rejectDraft, restoreVersion, revalidateApproval } from "@/server/outreach/drafts";
import { aiEditDraft, applyProposal, copilotAsk, runCritic } from "@/server/outreach/assist";
import { exportDraftsCsv, listLibrary, outreachStats } from "@/server/outreach/queries";
import { cancelGenerationJob, createGenerationJob, getGenerationJob, previewBatch, recoverStaleGeneration, retryFailedItems, runGenerationJob } from "@/server/outreach/jobs";
import { suppressProspect } from "@/server/services/suppression";
import { rejectFinding } from "@/server/research/verification";
import { createProspect, updateProspect } from "@/server/services/prospects";
import { dbAiStore } from "@/server/ai/provider";
import { ctxOf } from "./crm-helpers";
import { liveWriter, seed } from "./outreach-helpers";
import { otherWorkspace } from "./db";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";
import type { GenerateInput } from "@/lib/outreach/prompts";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const GOOD = "Hi Priya,\n\nI'm researching how marketing teams plan and coordinate campaign work across channels, and I'm trying to understand what that looks like day to day. How does your team plan and coordinate campaign work today?\n\nThanks,";
const deps = (p = liveWriter({ gen: () => ({ candidates: [{ body: GOOD }] }) })) => ({ provider: p, store: dbAiStore(c) });
async function one(o: { evidence?: boolean } = {}, writer = liveWriter({ gen: () => ({ candidates: [{ body: GOOD }] }) })) {
  const s = await seed(c, { publishBusiness: true, evidence: false, ...o }); const r = await generatePackage(c, { prospectId: s.pr.id, kinds: ["email"], variations: 1, refine: false }, deps(writer)); if (!r.ok) throw new Error("blocked");
  return { ...s, draftId: r.draftIds[0], writer };
}
const versions = (id: string) => db.select().from(outreachDraftVersions).where(eq(outreachDraftVersions.draftId, id)).orderBy(outreachDraftVersions.number);

describe("draft lifecycle, versioning and approval", () => {
  it("a clean draft is ready for approval; approval is explicit, bound to the exact content, and sends nothing", async () => {
    const { draftId } = await one(); const d = await getDraft(c, draftId); expect(d.status).toBe("ready_for_approval");
    const { approval } = await approveDraft(c, draftId); expect(approval).toMatchObject({ decision: "approved", channel: "email" }); expect(approval.contentHash).toBe((await versions(draftId))[0].contentHash);
    expect((await getDraft(c, draftId)).status).toBe("approved"); expect(await db.select().from(outreachEvents)).toHaveLength(0);   // approving is not sending
  });
  it("editing creates a NEW immutable version, keeps the old one verbatim, and invalidates the approval", async () => {
    const { draftId } = await one(); await approveDraft(c, draftId); const before = (await versions(draftId))[0];
    const { version } = await editDraft(c, draftId, { subject: "A question about campaign planning", body: before.body.replace("day to day", "week to week") });
    const vs = await versions(draftId); expect(vs).toHaveLength(2); expect(vs[0]).toMatchObject({ id: before.id, body: before.body, contentHash: before.contentHash }); expect(vs[1]).toMatchObject({ source: "user_edit", parentVersionId: before.id, number: 2 }); expect(version.contentHash).not.toBe(before.contentHash);
    const d = await getDraft(c, draftId); expect(d.status).toBe("manually_edited"); expect(d.approvedVersionId).toBeNull();
    const [a] = await db.select().from(outreachApprovals); expect(a.invalidatedAt).toBeTruthy(); expect((await revalidateApproval(c, draftId)).state).toBe("none");
    await expect(editDraft(c, draftId, { subject: version.subject, body: version.body })).rejects.toThrow(/Nothing changed/);
  });
  it("restoring an old version creates a new version (history is never rewritten)", async () => {
    const { draftId } = await one(); const v1 = (await versions(draftId))[0]; await editDraft(c, draftId, { subject: v1.subject, body: v1.body + "\nP.S. Happy to share what I learn." });
    await restoreVersion(c, draftId, v1.id); const vs = await versions(draftId); expect(vs.map((v) => v.source)).toEqual(["generated", "user_edit", "restored"]); expect(vs[2].contentHash).toBe(v1.contentHash);
  });
  it("hard failures cannot be approved and there is no score override; soft warnings need an acknowledgement with a reason", async () => {
    const { draftId } = await one(); await editDraft(c, draftId, { subject: "Quick question", body: "Hi Priya,\n\nHope this email finds you well. I recently saw that Acme Fixture raised 40 million dollars. How do you plan campaigns?\n\nThanks," });
    await expect(approveDraft(c, draftId, { acknowledge: true, reason: "I know it is fine" })).rejects.toThrow(/Hard failures block approval/);
    await editDraft(c, draftId, { subject: "Quick question", body: "Hi Priya,\n\nHow do you plan campaigns?\n\nThanks," });   // short → soft warning only
    await expect(approveDraft(c, draftId)).rejects.toThrow(/warnings/); await expect(approveDraft(c, draftId, { acknowledge: true, reason: "ok" })).rejects.toThrow(/at least 5/);
    const r = await approveDraft(c, draftId, { acknowledge: true, reason: "Short on purpose" }); expect(r.warnings.length).toBeGreaterThan(0); expect(r.approval.acceptedWarnings).toEqual(r.warnings); expect(r.approval.reason).toBe("Short on purpose");
  });
  it("suppression after approval makes the approval stale; suppressed recipients can't be approved or AI-edited", async () => {
    const { draftId, pr } = await one(); await approveDraft(c, draftId); expect((await revalidateApproval(c, draftId)).state).toBe("approved");
    await suppressProspect(c, pr.id, { reason: "asked to stop" }); const st = await revalidateApproval(c, draftId); expect(st.state).toBe("stale"); expect(st.reasons.join()).toMatch(/suppressed/);
    expect((await getDraft(c, draftId)).status).toBe("requires_review"); await expect(approveDraft(c, draftId)).rejects.toThrow(/suppressed/);
    await expect(aiEditDraft(c, draftId, { action: "shorter" }, { provider: liveWriter(), store: dbAiStore(c) })).rejects.toThrow(/suppressed/);
    await expect(recordManualSend(c, draftId, { sentAt: new Date(), content: GOOD })).rejects.toThrow(/suppressed/);
  });
  it("tampering with stored content (bypassing the service) is detected: the approval goes stale", async () => {
    const { draftId } = await one(); await approveDraft(c, draftId); const [v] = await versions(draftId);
    await db.update(outreachDraftVersions).set({ body: v.body + "\nSneaky change." }).where(eq(outreachDraftVersions.id, v.id));
    const st = await revalidateApproval(c, draftId); expect(st.state).toBe("stale"); expect(st.reasons.join()).toMatch(/content changed/i);
  });
  it("approval is refused for a suppressed recipient even if the stored evaluation looked clean", async () => {
    const { draftId, pr } = await one(); await suppressProspect(c, pr.id, { reason: "asked to stop" }); await expect(approveDraft(c, draftId, { acknowledge: true, reason: "override attempt" })).rejects.toThrow(/suppressed/);
  });
  it("changing the recipient's email after approval invalidates it (recipient identity is part of the binding)", async () => {
    const { draftId, pr } = await one(); await approveDraft(c, draftId); await updateProspect(c, pr.id, { email: "someone.else@acme-fixture.test" } as never);
    const st = await revalidateApproval(c, draftId); expect(st.state).toBe("stale"); expect(st.reasons.join()).toMatch(/contact details/);
  });
  it("evidence that becomes ineligible (rejected) after approval invalidates approvals that relied on it", async () => {
    const obs = "I read that Acme Fixture builds marketing analytics software for retail brands.";
    const w = liveWriter({ gen: (i: GenerateInput) => ({ candidates: [{ body: `Hi Priya,\n\n${obs} I'm trying to understand how retail marketing teams plan and coordinate campaign work. How does your team plan and coordinate campaign work today?\n\nThanks,`, claims: [{ excerpt: obs, type: "company_fact" as const, evidenceRefs: [i.evidence.find((e) => e.claim.includes("analytics"))!.ref] }] }] }) });
    const { draftId, findingIds } = await one({ evidence: true }, w); await approveDraft(c, draftId, { acknowledge: true, reason: "Checked on the About page" }); expect((await revalidateApproval(c, draftId)).state).toBe("approved");
    const [f] = await db.select().from(researchFindings).where(eq(researchFindings.claim, "Acme Fixture builds marketing analytics software for retail brands.")); expect(findingIds).toContain(f.id);
    await rejectFinding(c, f.id, "wrong"); const st = await revalidateApproval(c, draftId); expect(st.state).toBe("stale"); expect(st.reasons.join()).toMatch(/hard failure|Evidence/);
  });
  it("source-backed (lexical-only) evidence never grants unrestricted use: the draft needs a human review/acknowledgement", async () => {
    const obs = "I read that Acme Fixture builds marketing analytics software for retail brands.";
    const w = liveWriter({ gen: (i: GenerateInput) => ({ candidates: [{ body: `Hi Priya,\n\n${obs} I'm trying to understand how retail marketing teams plan and coordinate campaign work. How does your team plan and coordinate campaign work today?\n\nThanks,`, claims: [{ excerpt: obs, type: "company_fact" as const, evidenceRefs: [i.evidence.find((e) => e.claim.includes("analytics"))!.ref] }] }] }) });
    const { draftId } = await one({ evidence: true }, w); expect((await getDraft(c, draftId)).status).toBe("requires_review"); await expect(approveDraft(c, draftId)).rejects.toThrow(/warnings/);
    const [v] = await versions(draftId); const m = (v.evaluation as { mappings: { status: string; reviewer: string }[] }).mappings.find((x) => x.status === "needs_review"); expect(m).toMatchObject({ reviewer: "pending" });
  });
  it("copying is recorded but is NOT sending; copy of an approved draft marks it copied only", async () => {
    const { draftId } = await one(); const a = await recordCopied(c, draftId, "all"); expect(a.approved).toBe(false); expect((await getDraft(c, draftId)).outreachState).toBe("none");
    await approveDraft(c, draftId); await recordCopied(c, draftId, "body"); expect((await getDraft(c, draftId)).outreachState).toBe("copied"); expect((await db.select().from(outreachEvents)).map((e) => e.type)).toEqual(["copied", "copied"]);
  });
  it("manual sent logging: records actual content/time, flags edits, never claims delivery, rejects future times and empty content", async () => {
    const { draftId, pr } = await one(); await approveDraft(c, draftId); const v = (await versions(draftId))[0];
    await expect(recordManualSend(c, draftId, { sentAt: new Date(Date.now() + 3_600_000), content: v.body })).rejects.toThrow(/future/); await expect(recordManualSend(c, draftId, { sentAt: new Date(), content: "  " })).rejects.toThrow(/exact content/);
    const ev = await recordManualSend(c, draftId, { sentAt: new Date(Date.now() - 60_000), content: v.body + "\nPS: edited in Gmail", subject: v.subject, notes: "sent from my phone" });
    expect(ev).toMatchObject({ type: "manually_sent", editedAfterApproval: true, channel: "email" }); expect((await getDraft(c, draftId)).outreachState).toBe("manually_sent");
    const types = (await db.select().from(outreachEvents)).map((e) => e.type); expect(types).not.toContain("delivered"); expect(types).not.toContain("provider_accepted");
    const [p] = await db.select().from(prospects).where(eq(prospects.id, pr.id)); expect(p.engagementStatus).toBe("contacted");
  });
  it("reject / archive demote approvals; compose creates a re-evaluated version", async () => {
    const { draftId } = await one(); await approveDraft(c, draftId); await rejectDraft(c, draftId, "not the right angle"); expect((await getDraft(c, draftId)).status).toBe("rejected"); expect((await revalidateApproval(c, draftId)).state).not.toBe("approved");
    await archiveDraft(c, draftId); expect((await getDraft(c, draftId)).archivedAt).toBeTruthy(); await expect(approveDraft(c, draftId)).rejects.toThrow(/Archived/);
  });
  it("compose: combining parts of two variations yields a new, re-checked version (and only for the same recipient/channel)", async () => {
    const s = await seed(c, { publishBusiness: true }); const w = liveWriter({ gen: () => ({ candidates: [{ body: GOOD, subject: "Subject A" }, { body: GOOD.replace("day to day", "every week"), subject: "Subject B" }] }) });
    const r = await generatePackage(c, { prospectId: s.pr.id, kinds: ["email"], variations: 2, refine: false }, deps(w)); if (!r.ok) throw new Error(); const [a, b] = r.draftIds;
    const out = await composeDraft(c, a, { subjectFromDraftId: b }); expect(out.version.subject).toBe("Subject B"); expect(out.version.source).toBe("composed"); expect((await versions(a))).toHaveLength(2);
    const other = await createProspect(c, { firstName: "Lee", displayName: "Lee Chan", email: "lee@acme-fixture.test", companyId: s.co.id }); const r2 = await generatePackage(c, { prospectId: other.id, kinds: ["email"], variations: 1, refine: false }, deps()); if (!r2.ok) throw new Error();
    await expect(composeDraft(c, a, { bodyFromDraftId: r2.draftIds[0] })).rejects.toThrow(/same recipient/);
  });
  it("cross-workspace access is impossible", async () => {
    const { draftId } = await one(); const o = await otherWorkspace(db);
    await expect(getDraft(o, draftId)).rejects.toThrow(/not found/); await expect(approveDraft(o, draftId)).rejects.toThrow(/not found/); expect(await listLibrary(o)).toHaveLength(0);
  });
});

describe("AI writing assistant and copilot", () => {
  it("an AI rewrite is a NEW version, re-checked; a rewrite that adds a fabricated fact is blocked and the previous version stays recoverable", async () => {
    const { draftId } = await one(); const w = liveWriter(); const r = await aiEditDraft(c, draftId, { action: "shorter" }, { provider: w, store: dbAiStore(c) });
    expect(r.version.source).toBe("ai_edit"); expect((await versions(draftId))).toHaveLength(2); expect(w.calls["outreach.critique"]).toBe(1);   // the same checks + an independent critique
    const bad = liveWriter(); bad.complete = async (q) => ({ text: JSON.stringify(q.agent === "outreach.edit" ? { subject: "x", body: "Hi Priya,\n\nCongratulations on the 50 million dollar Series B! How do you plan campaigns?\n\nThanks,", changes: ["added"], claims: [], primaryQuestion: "" } : { items: [{ assetKey: "current", dimensions: { factual: 1, relevance: 1, tone: 1, ease: 1, discovery: 1, clarity: 1, subject: 1 }, personalisation: { couldSendToAnotherCompany: false, meaningfulObservation: true, relevantToObjective: true, questionFitsRole: true, genericCompliment: false, repeatsKnownInfo: false, notes: "" }, instructionViolations: [], unsupportedClaims: [], humanReview: [], issues: [], summary: "" }] }), inputTokens: 1, outputTokens: 1 });
    const r2 = await aiEditDraft(c, draftId, { action: "improve_personalisation" }, { provider: bad, store: dbAiStore(c) }); expect(r2.evaluation.blocking).toBe(true); expect((await getDraft(c, draftId)).status).toBe("quality_blocked");
    await expect(approveDraft(c, draftId)).rejects.toThrow(/Hard failures/); expect((await versions(draftId))).toHaveLength(3);
  });
  it("custom edit needs text; rewrite_selection needs a selection that exists in the draft", async () => {
    const { draftId } = await one(); const d = { provider: liveWriter(), store: dbAiStore(c) };
    await expect(aiEditDraft(c, draftId, { action: "custom" }, d)).rejects.toThrow(/Describe/); await expect(aiEditDraft(c, draftId, { action: "rewrite_selection" }, d)).rejects.toThrow(/Select/); await expect(aiEditDraft(c, draftId, { action: "rewrite_selection", selection: "not in the draft" }, d)).rejects.toThrow(/no longer/);
  });
  it("copilot proposals never change a draft until explicitly applied; proposals that fail hard checks cannot be applied", async () => {
    const { draftId, pr } = await one(); const w = liveWriter(); w.complete = async () => ({ text: JSON.stringify({ reply: "Here is a shorter option.", proposal: { subject: "Short", body: "Hi Priya,\n\nHow do you plan campaigns?\n\nThanks,", note: "shorter" } }), inputTokens: 1, outputTokens: 1 });
    const { assistant } = await copilotAsk(c, { prospectId: pr.id, draftId, question: "Can we make it shorter?" }, { provider: w, store: dbAiStore(c) }); expect(assistant.proposalStatus).toBe("proposed"); expect((await versions(draftId))).toHaveLength(1);
    await applyProposal(c, assistant.id); expect((await versions(draftId))).toHaveLength(2); await expect(applyProposal(c, assistant.id)).rejects.toThrow(/No pending/);
    const bad = liveWriter(); bad.complete = async () => ({ text: JSON.stringify({ reply: "Try this.", proposal: { subject: "x", body: "Hi Priya,\n\nWe've built a platform that customers love. How do you plan campaigns?\n\nThanks," } }), inputTokens: 1, outputTokens: 1 });
    const r = await copilotAsk(c, { prospectId: pr.id, draftId, question: "Make it more persuasive" }, { provider: bad, store: dbAiStore(c) }); await expect(applyProposal(c, r.assistant.id)).rejects.toThrow(/cannot be applied/);
  });
  it("copilot context isolation: another prospect's evidence, drafts and chat are never in the payload", async () => {
    const a = await one(); const b = await createProspect(c, { firstName: "Lee", displayName: "Lee Chan", email: "lee@other-fixture.test" }); const rb = await generatePackage(c, { prospectId: b.id, kinds: ["email"], variations: 1, refine: false }, deps(liveWriter({ gen: () => ({ candidates: [{ body: GOOD.replace("Priya", "Lee") }] }) }))); if (!rb.ok) throw new Error();
    await copilotAsk(c, { prospectId: a.pr.id, draftId: a.draftId, question: "SECRET-QUESTION-A about Priya" }, { provider: liveWriter(), store: dbAiStore(c) });
    let payload = ""; const w = liveWriter(); w.complete = async (q) => { payload = q.system + q.user; return { text: JSON.stringify({ reply: "ok" }), inputTokens: 1, outputTokens: 1 }; };
    await copilotAsk(c, { prospectId: b.id, draftId: rb.draftIds[0], question: "hello" }, { provider: w, store: dbAiStore(c) });
    expect(payload).not.toContain("SECRET-QUESTION-A"); expect(payload).not.toContain("Acme Fixture"); expect(payload).not.toContain("Priya"); expect(payload).not.toContain("priya@");
    await expect(copilotAsk(c, { prospectId: b.id, draftId: a.draftId, question: "x?" }, { provider: liveWriter(), store: dbAiStore(c) })).rejects.toThrow(/another prospect/);
  });
  it("running the critic refreshes the evaluation record without changing content", async () => {
    const { draftId } = await one(); await editDraft(c, draftId, { subject: "S", body: GOOD + "\nP.S. no pressure." }); const before = (await getDraftDetail(c, draftId)).current;
    expect((before.evaluation as { critic: { ran: boolean } }).critic.ran).toBe(false); await runCritic(c, draftId, { provider: liveWriter(), store: dbAiStore(c) });
    const after = (await getDraftDetail(c, draftId)).current; expect(after.contentHash).toBe(before.contentHash); expect((after.evaluation as { critic: { ran: boolean } }).critic.ran).toBe(true);
    void addVersion; void hashContent;
  });
});

describe("generation jobs (bulk)", () => {
  async function many() { const s = await seed(c, { publishBusiness: true }); const mk = (n: string, e: string) => createProspect(c, { firstName: n, displayName: `${n} Test`, email: e, companyId: s.co.id }); const b = await mk("Bo", "bo@acme-fixture.test"); const d = await mk("Di", "di@acme-fixture.test"); return { ids: [s.pr.id, b.id, d.id], s, b, d }; }
  const cfg = { kinds: ["email" as const], variations: 1, refine: false };
  it("preview makes no AI call, applies readiness per prospect and enforces the batch limit", async () => {
    const { ids, b } = await many(); await suppressProspect(c, b.id, { reason: "not interested" }); const w = liveWriter();
    const p = await previewBatch(c, { prospectIds: ids, config: cfg }); expect(p.ready).toBe(2); expect(p.blocked).toBe(1); expect(p.items.find((i) => i.prospectId === b.id)?.readiness.level).toBe("blocked"); expect(Object.keys(w.calls)).toHaveLength(0);
    await expect(previewBatch(c, { prospectIds: Array.from({ length: 11 }, (_, i) => `00000000-0000-0000-0000-0000000000${String(i).padStart(2, "0")}`), config: cfg })).rejects.toThrow(/limited to 10/);
  });
  it("runs independently per prospect, persists progress, skips blocked prospects, and does not auto-approve", async () => {
    const { ids, b } = await many(); await suppressProspect(c, b.id, { reason: "not interested" }); const w = liveWriter({ gen: () => ({ candidates: [{ body: GOOD }] }) });
    const job = await createGenerationJob(c, { prospectIds: ids, config: cfg }); const done = await runGenerationJob(c, job.id, { provider: w, store: dbAiStore(c) });
    expect(done.status).toBe("partial"); const { items } = await getGenerationJob(c, job.id); expect(items.map((i) => i.status).sort()).toEqual(["blocked", "completed", "completed"]);
    const ds = await db.select().from(outreachDrafts); expect(ds).toHaveLength(2); expect(ds.every((x) => x.status !== "approved")).toBe(true); expect(await db.select().from(outreachEvents)).toHaveLength(0);
  });
  it("a failing prospect doesn't stop the others (partial success); retry re-runs ONLY failed items", async () => {
    const { ids } = await many(); let n = 0; const w = liveWriter({ gen: () => ({ candidates: [{ body: GOOD }] }) }); const orig = w.complete.bind(w);
    w.complete = async (q) => { if (q.agent === "outreach.generate" && ++n === 2) throw Object.assign(new Error("boom"), { code: "provider_error" }); return orig(q); };
    const job = await createGenerationJob(c, { prospectIds: ids, config: cfg }); const done = await runGenerationJob(c, job.id, { provider: w, store: dbAiStore(c) }); expect(done.status).toBe("partial");
    const items = (await getGenerationJob(c, job.id)).items; expect(items.filter((i) => i.status === "failed")).toHaveLength(1);
    expect(await retryFailedItems(c, job.id)).toBe(1); const again = await runGenerationJob(c, job.id, { provider: w, store: dbAiStore(c) }); expect(again.status).toBe("completed"); expect(await db.select().from(outreachDrafts)).toHaveLength(3);
  });
  it("cancellation: queued prospects are cancelled and no half-written draft is left", async () => {
    const { ids } = await many(); const w = liveWriter({ gen: () => ({ candidates: [{ body: GOOD }] }) }); const job = await createGenerationJob(c, { prospectIds: ids, config: cfg });
    await cancelGenerationJob(c, job.id); const j = (await getGenerationJob(c, job.id)).job; expect(j.status).toBe("cancelled"); expect((await getGenerationJob(c, job.id)).items.every((i) => i.status === "cancelled")).toBe(true); expect(await db.select().from(outreachDrafts)).toHaveLength(0); void w;
  });
  it("duplicate concurrent generation for the same prospect is prevented", async () => {
    const { ids } = await many(); const j1 = await createGenerationJob(c, { prospectIds: [ids[0]], config: cfg }); const j2 = await createGenerationJob(c, { prospectIds: [ids[0]], config: cfg });
    expect((await getGenerationJob(c, j1.id)).items[0].status).toBe("queued"); const i2 = (await getGenerationJob(c, j2.id)).items[0]; expect(i2.status).toBe("blocked"); expect(i2.error).toMatch(/already in progress/);
  });
  it("stale (crashed) jobs are marked failed/retryable instead of stuck", async () => {
    const { ids } = await many(); const job = await createGenerationJob(c, { prospectIds: [ids[0]], config: cfg }); await db.execute(`update generation_jobs set status='generating', heartbeat_at = now() - interval '1 hour' where id='${job.id}'` as never).catch(async () => undefined);
    const { sql } = await import("drizzle-orm"); await db.execute(sql`update generation_jobs set status='generating', heartbeat_at = now() - interval '1 hour' where id=${job.id}`); await db.execute(sql`update generation_job_items set status='generating' where job_id=${job.id}`);
    expect(await recoverStaleGeneration(c)).toBe(1); const x = await getGenerationJob(c, job.id); expect(x.items[0]).toMatchObject({ status: "failed" }); expect(x.job.status).toBe("failed");
  });
});

describe("library, export and stats", () => {
  it("CSV export is formula-injection safe and workspace-scoped; stats are real (simulated drafts are counted separately)", async () => {
    const { draftId } = await one(); await editDraft(c, draftId, { subject: "=HYPERLINK(\"http://x\")", body: "=cmd|' /C calc'!A0\n" + GOOD });
    const csv = await exportDraftsCsv(c, [draftId]); expect(csv).toContain("'=HYPERLINK"); expect(csv).toContain("'=cmd"); expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    const o = await otherWorkspace(db); expect(await exportDraftsCsv(o, [draftId])).not.toContain("HYPERLINK");
    const st = await outreachStats(c); expect(st).toMatchObject({ emails: 1, approved: 0, manuallySent: 0 }); expect(st.scoreSample).toBe(1);
  });
  it("filters by quality, status, channel and text", async () => {
    const { draftId } = await one(); expect((await listLibrary(c, { channel: "linkedin" }))).toHaveLength(0); expect((await listLibrary(c, { channel: "email", status: "ready_for_approval" }))).toHaveLength(1);
    expect((await listLibrary(c, { q: "coordinate campaign" }))).toHaveLength(1); expect((await listLibrary(c, { q: "zzz" }))).toHaveLength(0); expect((await listLibrary(c, { quality: "blocked" }))).toHaveLength(0); void draftId;
  });
});
