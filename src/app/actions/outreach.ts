"use server";
import { z } from "zod";
import { guard, wrap, type R } from "./wrap";
import { rateLimit } from "@/server/services/rate-limit";
import { addVariation, aiEditDraft, applyProposal, copilotAsk, copilotHistory, dismissProposal, runCritic } from "@/server/outreach/assist";
import { approveDraft, archiveDraft, composeDraft, editDraft, getDraftDetail, recordCopied, recordManualSend, rejectDraft, restoreVersion, setPreferred, unarchiveDraft } from "@/server/outreach/drafts";
import { cancelGenerationJob, createGenerationJob, getGenerationJob, previewBatch, retryFailedItems, startGenerationInProcess, type GenConfig } from "@/server/outreach/jobs";
import { studioContext } from "@/server/outreach/queries";
import { startQuickOutreach } from "@/server/outreach/quick";
import { archiveSender, saveSender } from "@/server/outreach/senders";
import { getOutreachSettings, saveOutreachSettings } from "@/server/outreach/settings";
import { ASSET_KINDS, EDIT_ACTIONS, STRATEGIES } from "@/lib/outreach/schemas";

export type { R };
const Id = z.string().uuid();
const Cfg = z.object({
  kinds: z.array(z.enum(ASSET_KINDS)).min(1).max(8), campaignId: Id.nullish(), strategy: z.enum([...STRATEGIES, "auto"]).optional(), senderId: Id.nullish(), temporaryInstructions: z.string().max(2000).nullish(), temporaryMandatory: z.boolean().optional(),
  variations: z.number().int().min(1).max(6).optional(), useDraftInstructions: z.boolean().optional(), refine: z.boolean().optional(), forceRefresh: z.boolean().optional(), primaryQuestion: z.string().max(400).nullish(), userStrategy: z.string().max(300).nullish(),
});
const CtxIn = Cfg.partial({ kinds: true }).extend({ prospectId: Id });

/** Read-only: readiness, evidence allow-list, questions, strategies, instruction summary. No AI call. */
export const studioContextAction = async (input: unknown) => wrap(async (c) => studioContext(c, guard(CtxIn, input) as never));

/** Start a persisted generation job for ONE prospect (progress is visible and cancellable) and run it in this process. */
export const startGenerationAction = async (input: unknown) => wrap(async (c) => {
  rateLimit(`gen:${c.ws}`, 20, 60_000); const i = guard(CtxIn.extend({ kinds: Cfg.shape.kinds }), input);
  const job = await createGenerationJob(c, { prospectIds: [i.prospectId], kind: "package", config: { kinds: i.kinds, campaignId: i.campaignId, strategy: i.strategy, senderId: i.senderId, temporaryInstructions: i.temporaryInstructions, variations: i.variations, useDraftInstructions: i.useDraftInstructions, refine: i.refine, forceRefresh: i.forceRefresh, primaryQuestion: i.primaryQuestion, userStrategy: i.userStrategy, temporaryMandatory: i.temporaryMandatory } });
  if (job.status === "queued") startGenerationInProcess(c, job.id);
  const g = await getGenerationJob(c, job.id); return { jobId: job.id, status: job.status, blocked: g.items[0]?.status === "blocked" ? g.items[0].error : null };
});
export const jobStatusAction = async (id: string) => wrap(async (c) => { const g = await getGenerationJob(c, guard(Id, id)); return { status: g.job.status, stage: g.job.stage, counters: g.job.counters, items: g.items.map((i) => ({ id: i.id, prospectId: i.prospectId, name: i.prospectName, status: i.status, error: i.error, packageId: i.packageId })) }; });
export const cancelJobAction = async (id: string) => wrap(async (c) => { await cancelGenerationJob(c, guard(Id, id)); return null; });
export const retryJobAction = async (id: string) => wrap(async (c) => { const n = await retryFailedItems(c, guard(Id, id)); startGenerationInProcess(c, id); return { retried: n }; });

const BatchIn = z.object({ prospectIds: z.array(Id).min(1).max(50), config: Cfg.omit({ primaryQuestion: true, userStrategy: true, temporaryMandatory: true }) });
export const previewBatchAction = async (input: unknown) => wrap(async (c) => { const i = guard(BatchIn, input); return previewBatch(c, { prospectIds: i.prospectIds, config: i.config as GenConfig }); });
export const startBatchAction = async (input: unknown) => wrap(async (c) => {
  rateLimit(`bulk:${c.ws}`, 6, 60_000); const i = guard(BatchIn.extend({ confirmed: z.literal(true) }), input);
  const job = await createGenerationJob(c, { prospectIds: i.prospectIds, config: i.config as GenConfig, kind: "bulk" }); if (job.status === "queued") startGenerationInProcess(c, job.id); return { jobId: job.id };
});

/* ---- drafts ---- */
export const draftDetailAction = async (id: string) => wrap(async (c) => { const d = await getDraftDetail(c, guard(Id, id)); return { status: d.draft.status, approval: { state: d.approval.state, reasons: d.approval.reasons } }; });
export const saveEditAction = async (id: string, input: unknown) => wrap(async (c) => { const i = guard(z.object({ subject: z.string().max(300).nullable(), body: z.string().max(6000), note: z.string().max(300).nullish() }), input); const r = await editDraft(c, guard(Id, id), i); return { versionId: r.version.id, score: r.evaluation.score, blocking: r.evaluation.blocking }; });
export const aiEditAction = async (id: string, input: unknown) => wrap(async (c) => { const i = guard(z.object({ action: z.enum(EDIT_ACTIONS), customInstruction: z.string().max(600).nullish(), selection: z.string().max(4000).nullish() }), input); const r = await aiEditDraft(c, guard(Id, id), i); return { versionId: r.version.id, changes: r.changes, score: r.evaluation.score, blocking: r.evaluation.blocking, aiCalls: r.aiCalls }; });
export const restoreVersionAction = async (id: string, versionId: string) => wrap(async (c) => { await restoreVersion(c, guard(Id, id), guard(Id, versionId)); return null; });
export const composeAction = async (id: string, input: unknown) => wrap(async (c) => { const i = guard(z.object({ subjectFromDraftId: Id.optional(), bodyFromDraftId: Id.optional(), paragraph: z.object({ fromDraftId: Id, fromIndex: z.number().int().min(0).max(40), toIndex: z.number().int().min(0).max(40) }).optional() }), input); const r = await composeDraft(c, guard(Id, id), i); return { versionId: r.version.id, score: r.evaluation.score }; });
export const setPreferredAction = async (id: string) => wrap(async (c) => { await setPreferred(c, guard(Id, id)); return null; });
export const runCriticAction = async (id: string) => wrap(async (c) => { const r = await runCritic(c, guard(Id, id)); return { score: r.evaluation.score, aiCalls: r.aiCalls }; });
export const addVariationAction = async (prospectId: string, input: unknown) => wrap(async (c) => { rateLimit(`gen:${c.ws}`, 20, 60_000); const r = await addVariation(c, guard(Id, prospectId), guard(z.object({ kind: z.enum(ASSET_KINDS).optional(), campaignId: Id.nullish(), senderId: Id.nullish() }), input ?? {}) as never); return r.ok ? { ok: true as const, draftIds: r.draftIds, aiCalls: r.counters.aiCalls } : { ok: false as const, reason: r.readiness.blockingReasons[0] ?? "Not ready" }; });
export const approveAction = async (id: string, input: unknown) => wrap(async (c) => { const i = guard(z.object({ acknowledge: z.boolean().optional(), reason: z.string().max(400).optional() }), input ?? {}); const r = await approveDraft(c, guard(Id, id), i); return { warnings: r.warnings }; });
export const rejectAction = async (id: string, reason: string) => wrap(async (c) => { await rejectDraft(c, guard(Id, id), guard(z.string().max(400), reason ?? "")); return null; });
export const archiveAction = async (id: string) => wrap(async (c) => { await archiveDraft(c, guard(Id, id)); return null; });
export const unarchiveAction = async (id: string) => wrap(async (c) => { await unarchiveDraft(c, guard(Id, id)); return null; });
/** Returns the text to copy. Copying is logged and is NOT sending. */
export const copyAction = async (id: string, part: "subject" | "body" | "all") => wrap(async (c) => recordCopied(c, guard(Id, id), guard(z.enum(["subject", "body", "all"]), part)));
export const manualSentAction = async (id: string, input: unknown) => wrap(async (c) => { const i = guard(z.object({ sentAt: z.string().min(8).max(40), content: z.string().min(1).max(8000), subject: z.string().max(300).nullish(), notes: z.string().max(600).optional() }), input); const t = new Date(i.sentAt); if (Number.isNaN(t.getTime())) throw new Error("bad date"); const e = await recordManualSend(c, guard(Id, id), { sentAt: t, content: i.content, subject: i.subject, notes: i.notes }); return { eventId: e.id, editedAfterApproval: e.editedAfterApproval }; });

/* ---- copilot ---- */
export const copilotAskAction = async (input: unknown) => wrap(async (c) => { const i = guard(z.object({ prospectId: Id, draftId: Id.nullish(), question: z.string().min(2).max(1200) }), input); const r = await copilotAsk(c, i); return { id: r.assistant.id }; });
export const copilotHistoryAction = async (prospectId: string) => wrap(async (c) => (await copilotHistory(c, guard(Id, prospectId))).map((m) => ({ id: m.id, role: m.role, content: m.content, draftId: m.draftId, proposal: m.proposal as { subject: string | null; body: string; note: string; check: { hardFailures: string[]; warnings: number; score: number; blocking: boolean } } | null, proposalStatus: m.proposalStatus, simulated: m.simulated, createdAt: m.createdAt.toISOString() })));
export const applyProposalAction = async (id: string) => wrap(async (c) => { const r = await applyProposal(c, guard(Id, id)); return { versionId: r.version.id }; });
export const dismissProposalAction = async (id: string) => wrap(async (c) => { await dismissProposal(c, guard(Id, id)); return null; });

/* ---- senders & settings ---- */
export const saveSenderAction = async (input: unknown, id?: string) => wrap(async (c) => { const s = await saveSender(c, input, id ? guard(Id, id) : undefined); return { id: s.id }; });
export const archiveSenderAction = async (id: string) => wrap(async (c) => { await archiveSender(c, guard(Id, id)); return null; });
export const getOutreachSettingsAction = async () => wrap(async (c) => getOutreachSettings(c));
export const saveOutreachSettingsAction = async (patch: unknown) => wrap(async (c) => saveOutreachSettings(c, patch));

/** Home: contact + research + generate in one step (chains the existing services; all budgets and safety gates apply). */
export const quickOutreachAction = async (input: unknown) => wrap(async (c) => startQuickOutreach(c, input));
