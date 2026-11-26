import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { outreachApprovals, outreachDraftVersions, outreachDrafts, outreachEvents, outreachPackages, prospects } from "@/db/schema";
import type { Ctx, } from "../db/context";
import type { Q } from "../db/client";
import { DomainError } from "../services/errors";
import { logEvent } from "../services/activity";
import { fingerprint } from "@/lib/instructions/hash";
import { normalizeForMatch } from "@/lib/research/verify";
import type { Evaluation } from "@/lib/outreach/score";
import { wordCount } from "@/lib/outreach/checks";
import { buildContext, type OutreachContext } from "./context";
import { evaluateText, type StoredClaim } from "./evaluate";
import { getOutreachSettings } from "./settings";
import type { Channel, DraftStatus } from "@/lib/outreach/schemas";

export type DraftRow = typeof outreachDrafts.$inferSelect;
export type VersionRow = typeof outreachDraftVersions.$inferSelect;
export type ApprovalRow = typeof outreachApprovals.$inferSelect;
export type PackageRow = typeof outreachPackages.$inferSelect;

/** Content hash binds approvals to exact text (subject + body, normalised line endings and outer whitespace only). */
export const hashContent = (subject: string | null, body: string) => createHash("sha256").update(JSON.stringify({ s: (subject ?? "").trim(), b: body.replace(/\r/g, "").trim() })).digest("hex");
export const recipientKeyFor = (p: { id: string; emailNormalized: string | null; linkedinCanonical: string | null }, channel: string) => fingerprint(`${p.id}|${channel === "email" ? p.emailNormalized ?? "" : p.linkedinCanonical ?? ""}|${channel}`);

export type NewVersion = {
  source: "generated" | "refined" | "user_edit" | "ai_edit" | "composed" | "restored"; parentVersionId?: string | null; subject: string | null; body: string; claims: StoredClaim[]; evaluation: Evaluation; strategy?: string | null; discoveryObjective?: string | null; primaryQuestion?: string | null; rationale?: string | null;
  weaknesses?: string[]; subjectOptions?: string[]; instructionRef?: unknown; instructionHash?: string | null; promptVersion?: string | null; provider?: string | null; model?: string | null; simulated?: boolean; note?: string | null; createdBy?: string; evidenceIds?: string[];
};
/** Append-only: every content change is a NEW row. Never updates an existing version. */
export async function insertVersion(q: Q, c: Ctx, draft: Pick<DraftRow, "id">, v: NewVersion): Promise<VersionRow> {
  const [m] = await q.select({ n: sql<number>`coalesce(max(${outreachDraftVersions.number}), 0)::int` }).from(outreachDraftVersions).where(eq(outreachDraftVersions.draftId, draft.id));
  const [row] = await q.insert(outreachDraftVersions).values({
    workspaceId: c.ws, draftId: draft.id, number: m.n + 1, source: v.source, parentVersionId: v.parentVersionId ?? null, subject: v.subject, body: v.body, contentHash: hashContent(v.subject, v.body), strategy: v.strategy ?? null, discoveryObjective: v.discoveryObjective ?? null, primaryQuestion: v.primaryQuestion ?? null, rationale: v.rationale ?? null,
    weaknesses: v.weaknesses ?? [], subjectOptions: v.subjectOptions ?? [], claims: v.claims, evidenceIds: v.evidenceIds ?? [...new Set(v.claims.flatMap((x) => x.evidenceIds))], evaluation: v.evaluation, score: v.evaluation.score, blocking: v.evaluation.blocking, wordCount: wordCount(v.body), charCount: v.body.length,
    instructionRef: v.instructionRef ?? null, instructionHash: v.instructionHash ?? null, promptVersion: v.promptVersion ?? null, provider: v.provider ?? null, model: v.model ?? null, simulated: v.simulated ?? false, note: v.note ?? null, createdBy: v.createdBy ?? c.actor,
  }).returning();
  return row;
}

const own = (c: Ctx, id: string) => and(eq(outreachDrafts.workspaceId, c.ws), eq(outreachDrafts.id, id));
export async function getDraft(c: Ctx, id: string): Promise<DraftRow> { const [d] = await c.db.select().from(outreachDrafts).where(own(c, id)); if (!d) throw new DomainError("not_found", "Draft not found"); return d; }
export async function getVersion(c: Ctx, id: string): Promise<VersionRow> { const [v] = await c.db.select().from(outreachDraftVersions).where(and(eq(outreachDraftVersions.workspaceId, c.ws), eq(outreachDraftVersions.id, id))); if (!v) throw new DomainError("not_found", "Version not found"); return v; }
async function currentVersion(c: Ctx, d: DraftRow) { if (!d.currentVersionId) throw new DomainError("not_found", "Draft has no content"); return getVersion(c, d.currentVersionId); }
const statusFor = (e: Evaluation, base: "manually_edited" | "generated" = "generated"): DraftStatus => (e.blocking ? "quality_blocked" : base === "manually_edited" ? "manually_edited" : e.status);

/** Rebuild the live context (current suppression, evidence eligibility, instructions) for an existing draft – used to RE-EVALUATE without any AI call. */
export async function contextForDraft(c: Ctx, d: DraftRow, o: { simulated?: boolean } = {}): Promise<{ ctx: OutreachContext; pkg: PackageRow | null }> {
  const [pkg] = d.packageId ? await c.db.select().from(outreachPackages).where(and(eq(outreachPackages.workspaceId, c.ws), eq(outreachPackages.id, d.packageId))) : [];
  const snap = (pkg?.instructionSnapshot as { draftTesting?: boolean } | null) ?? null;
  const ctx = await buildContext(c, { prospectId: d.prospectId, kinds: [d.kind as never], campaignId: d.campaignId, senderId: d.senderId, temporaryInstructions: pkg?.temporaryInstructions ?? null, useDraftInstructions: !!snap?.draftTesting, provider: { id: pkg?.provider ?? "mock", defaultModel: pkg?.model ?? "", simulated: o.simulated ?? d.simulated } });
  return { ctx, pkg: pkg ?? null };
}
const textOf = (v: VersionRow, d: DraftRow) => ({ kind: d.kind, channel: d.channel as Channel, subject: v.subject, body: v.body, claims: v.claims as StoredClaim[], conditional: d.conditional });

/* ------------------------------------------------------------------ approval state ------------------------------------------------------------------ */
export type ApprovalState = { state: "none" | "approved" | "stale" | "rejected"; approval: ApprovalRow | null; reasons: string[] };
async function latestApproval(c: Ctx, draftId: string) { const [a] = await c.db.select().from(outreachApprovals).where(and(eq(outreachApprovals.workspaceId, c.ws), eq(outreachApprovals.draftId, draftId))).orderBy(desc(outreachApprovals.decidedAt)).limit(1); return a ?? null; }

/**
 * An approval is VALID only while the exact content hash, recipient identity, channel AND evaluation context are unchanged, the recipient is not suppressed/archived,
 * and the cited evidence is still eligible. This re-checks everything (no AI call). If it is no longer valid the approval is invalidated and the draft is demoted – never silently "ready".
 */
export async function revalidateApproval(c: Ctx, draftId: string): Promise<ApprovalState> {
  const d = await getDraft(c, draftId); const a = await latestApproval(c, draftId);
  if (!a || a.decision !== "approved" || a.invalidatedAt) return { state: a?.decision === "rejected" ? "rejected" : "none", approval: a, reasons: a?.invalidatedReason ? [a.invalidatedReason] : [] };
  const v = await getVersion(c, a.versionId); const reasons: string[] = [];
  const [p] = await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, d.prospectId)));
  if (d.currentVersionId !== a.versionId || hashContent(v.subject, v.body) !== a.contentHash) reasons.push("The content changed after approval");
  if (!p || recipientKeyFor(p, d.channel) !== a.recipientKey) reasons.push("The recipient's contact details changed");
  if (d.channel !== a.channel) reasons.push("The channel changed");
  if (!reasons.length) {
    const { ctx } = await contextForDraft(c, d); const s = await getOutreachSettings(c);
    const { evaluation } = evaluateText(ctx, s, textOf(v, d), (v.evaluation as Evaluation | null)?.critique ?? null, { criticSimulated: v.simulated });
    if (ctx.suppressed) reasons.push("The recipient is now suppressed");
    if (ctx.prospect.archivedAt) reasons.push("The recipient is now archived");
    if (evaluation.blocking) reasons.push(`Re-check found a hard failure: ${evaluation.hardFailures[0]?.message ?? "see quality panel"}`);
    else if (evaluation.evalKey !== a.evalKey && evaluation.mappings.some((m) => m.status === "unsupported")) reasons.push("Evidence eligibility changed");
  }
  if (reasons.length) {
    await c.db.transaction(async (tx) => {
      await tx.update(outreachApprovals).set({ invalidatedAt: new Date(), invalidatedReason: reasons.join("; ") }).where(eq(outreachApprovals.id, a.id));
      await tx.update(outreachDrafts).set({ status: d.status === "approved" ? "requires_review" : d.status, approvedVersionId: null, updatedAt: new Date() }).where(own(c, d.id));
      await logEvent(tx, c, { entityType: "prospect", entityId: d.prospectId, companyId: d.companyId, type: "outreach.approval_invalidated", summary: "Approval no longer valid – recheck required", meta: { draftId: d.id, reasons } });
    });
    return { state: "stale", approval: a, reasons };
  }
  return { state: "approved", approval: a, reasons: [] };
}

/* ------------------------------------------------------------------ detail ------------------------------------------------------------------ */
export async function getDraftDetail(c: Ctx, id: string) {
  await revalidateApproval(c, id).catch(() => undefined);
  const d = await getDraft(c, id); const cur = await currentVersion(c, d);
  const versions = await c.db.select().from(outreachDraftVersions).where(eq(outreachDraftVersions.draftId, id)).orderBy(desc(outreachDraftVersions.number));
  const approvals = await c.db.select().from(outreachApprovals).where(eq(outreachApprovals.draftId, id)).orderBy(desc(outreachApprovals.decidedAt));
  const events = await c.db.select().from(outreachEvents).where(and(eq(outreachEvents.workspaceId, c.ws), eq(outreachEvents.draftId, id))).orderBy(desc(outreachEvents.occurredAt));
  const [pkg] = d.packageId ? await c.db.select().from(outreachPackages).where(eq(outreachPackages.id, d.packageId)) : [];
  const approval = await revalidateApproval(c, id).catch(() => ({ state: "none" as const, approval: null, reasons: [] as string[] }));
  return { draft: d, current: cur, versions, approvals, events, pkg: pkg ?? null, approval };
}

/* ------------------------------------------------------------------ edits / lifecycle ------------------------------------------------------------------ */
/** Carry forward claims whose sentences survive in the new text so unchanged, already-mapped sentences stay mapped. New factual sentences stay unmapped (and are flagged). */
export const carryClaims = (claims: StoredClaim[], body: string): StoredClaim[] => claims.filter((c) => normalizeForMatch(body).includes(normalizeForMatch(c.excerpt)));

async function demoteApproval(tx: Q, c: Ctx, d: DraftRow, reason: string) {
  const a = await tx.select().from(outreachApprovals).where(and(eq(outreachApprovals.draftId, d.id), isNull(outreachApprovals.invalidatedAt), eq(outreachApprovals.decision, "approved")));
  if (!a.length) return false;
  await tx.update(outreachApprovals).set({ invalidatedAt: new Date(), invalidatedReason: reason }).where(inArray(outreachApprovals.id, a.map((x) => x.id)));
  await logEvent(tx, c, { entityType: "prospect", entityId: d.prospectId, companyId: d.companyId, type: "outreach.approval_invalidated", summary: "Approval invalidated: content changed", meta: { draftId: d.id } });
  return true;
}

/** Create a new version with deterministic re-evaluation. `source` marks who changed it. Any content change invalidates a previous approval. */
export async function addVersion(c: Ctx, draftId: string, o: { source: "user_edit" | "ai_edit" | "composed" | "restored"; subject: string | null; body: string; claims?: StoredClaim[]; note?: string | null; primaryQuestion?: string | null; provider?: { id: string; model: string; simulated: boolean; promptVersion: string } | null; critique?: Evaluation["critique"] }): Promise<{ version: VersionRow; evaluation: Evaluation }> {
  const d = await getDraft(c, draftId); const cur = await currentVersion(c, d);
  const body = o.body.replace(/\r/g, "").trim(); if (!body) throw new DomainError("validation", "The message body cannot be empty.");
  const subject = d.channel === "email" ? (o.subject ?? "").trim() || null : null;
  if (hashContent(subject, body) === cur.contentHash) throw new DomainError("validation", "Nothing changed.");
  const { ctx, pkg } = await contextForDraft(c, d); const s = await getOutreachSettings(c);
  const claims = o.claims ?? carryClaims(cur.claims as StoredClaim[], body);
  const { evaluation } = evaluateText(ctx, s, { kind: d.kind, channel: d.channel as Channel, subject, body, claims, conditional: d.conditional }, o.critique ?? null, { criticSimulated: o.provider?.simulated });
  return c.db.transaction(async (tx) => {
    const v = await insertVersion(tx, c, d, { source: o.source, parentVersionId: cur.id, subject, body, claims, evaluation, strategy: cur.strategy, discoveryObjective: cur.discoveryObjective, primaryQuestion: o.primaryQuestion ?? cur.primaryQuestion, rationale: cur.rationale, weaknesses: [], subjectOptions: cur.subjectOptions as string[], instructionRef: pkg?.instructionRef ?? cur.instructionRef, instructionHash: cur.instructionHash, promptVersion: o.provider?.promptVersion ?? null, provider: o.provider?.id ?? null, model: o.provider?.model ?? null, simulated: o.provider?.simulated ?? cur.simulated, note: o.note ?? null, createdBy: o.source === "user_edit" || o.source === "composed" || o.source === "restored" ? c.actor : "ai" });
    const demoted = await demoteApproval(tx, c, d, "Content changed after approval");
    await tx.update(outreachDrafts).set({ currentVersionId: v.id, approvedVersionId: null, status: evaluation.blocking ? "quality_blocked" : "manually_edited", updatedAt: new Date() }).where(own(c, d.id));
    await logEvent(tx, c, { entityType: "prospect", entityId: d.prospectId, companyId: d.companyId, type: "outreach.edited", summary: `Draft edited (${o.source.replace("_", " ")})${demoted ? " – approval invalidated" : ""}`, meta: { draftId: d.id, versionId: v.id, source: o.source } });
    return { version: v, evaluation };
  });
}
export const editDraft = (c: Ctx, id: string, i: { subject: string | null; body: string; note?: string | null }) => addVersion(c, id, { source: "user_edit", subject: i.subject, body: i.body, note: i.note ?? null });

export async function restoreVersion(c: Ctx, draftId: string, versionId: string) {
  const v = await getVersion(c, versionId); if (v.draftId !== draftId) throw new DomainError("validation", "Version belongs to another draft.");
  return addVersion(c, draftId, { source: "restored", subject: v.subject, body: v.body, claims: v.claims as StoredClaim[], note: `Restored version ${v.number}` });
}

/** Compose a result from other variations (subject from A, body from B …). The composed text is a NEW version that must pass the same checks. */
export async function composeDraft(c: Ctx, targetId: string, o: { subjectFromDraftId?: string; bodyFromDraftId?: string; paragraph?: { fromDraftId: string; fromIndex: number; toIndex: number } }) {
  const t = await getDraft(c, targetId); const tv = await currentVersion(c, t); let subject = tv.subject; let body = tv.body; let claims = tv.claims as StoredClaim[];
  const src = async (id: string) => { const d = await getDraft(c, id); if (d.prospectId !== t.prospectId || d.channel !== t.channel) throw new DomainError("validation", "Only variations for the same recipient and channel can be combined."); return currentVersion(c, d); };
  if (o.subjectFromDraftId) subject = (await src(o.subjectFromDraftId)).subject;
  if (o.bodyFromDraftId) { const v = await src(o.bodyFromDraftId); body = v.body; claims = v.claims as StoredClaim[]; }
  if (o.paragraph) { const v = await src(o.paragraph.fromDraftId); const from = v.body.split(/\n\n/); const to = body.split(/\n\n/); const p = from[o.paragraph.fromIndex]; if (p === undefined || o.paragraph.toIndex < 0 || o.paragraph.toIndex >= to.length) throw new DomainError("validation", "Paragraph not found."); to[o.paragraph.toIndex] = p; body = to.join("\n\n"); claims = [...claims, ...(v.claims as StoredClaim[])]; }
  return addVersion(c, targetId, { source: "composed", subject, body, claims: carryClaims(claims, body), note: "Composed from other variations" });
}

export async function setPreferred(c: Ctx, draftId: string) {
  const d = await getDraft(c, draftId);
  await c.db.transaction(async (tx) => {
    await tx.update(outreachDrafts).set({ preferred: false }).where(and(eq(outreachDrafts.workspaceId, c.ws), eq(outreachDrafts.packageId, d.packageId ?? "00000000-0000-0000-0000-000000000000"), eq(outreachDrafts.kind, d.kind)));
    await tx.update(outreachDrafts).set({ preferred: true, updatedAt: new Date() }).where(own(c, draftId));
  });
}

export async function rejectDraft(c: Ctx, draftId: string, reason: string) {
  const d = await getDraft(c, draftId); const v = await currentVersion(c, d); const [p] = await c.db.select().from(prospects).where(eq(prospects.id, d.prospectId));
  await c.db.transaction(async (tx) => {
    await demoteApproval(tx, c, d, "Draft rejected");
    await tx.insert(outreachApprovals).values({ workspaceId: c.ws, draftId, versionId: v.id, decision: "rejected", contentHash: v.contentHash, recipientKey: recipientKeyFor(p, d.channel), channel: d.channel, evalKey: (v.evaluation as Evaluation | null)?.evalKey ?? "", reason: reason.slice(0, 400) || null, decidedBy: c.actor });
    await tx.update(outreachDrafts).set({ status: "rejected", approvedVersionId: null, updatedAt: new Date() }).where(own(c, draftId));
    await logEvent(tx, c, { entityType: "prospect", entityId: d.prospectId, companyId: d.companyId, type: "outreach.rejected", summary: "Draft rejected", meta: { draftId } });
  });
}
export async function archiveDraft(c: Ctx, draftId: string) {
  const d = await getDraft(c, draftId);
  await c.db.transaction(async (tx) => { await demoteApproval(tx, c, d, "Draft archived"); await tx.update(outreachDrafts).set({ status: "archived", archivedAt: new Date(), approvedVersionId: null, updatedAt: new Date() }).where(own(c, draftId)); await logEvent(tx, c, { entityType: "prospect", entityId: d.prospectId, companyId: d.companyId, type: "outreach.archived", summary: "Draft archived", meta: { draftId } }); });
}
export async function unarchiveDraft(c: Ctx, draftId: string) {
  const d = await getDraft(c, draftId); const v = await currentVersion(c, d); const e = v.evaluation as Evaluation | null;
  await c.db.update(outreachDrafts).set({ status: e?.blocking ? "quality_blocked" : "requires_review", archivedAt: null, updatedAt: new Date() }).where(own(c, draftId));
}

/* ------------------------------------------------------------------ approval ------------------------------------------------------------------ */
export type ApproveInput = { acknowledge?: boolean; reason?: string };
/**
 * Explicit human approval. Re-evaluates against the LIVE context first. Hard failures, suppression, identity problems and draft-testing instructions can never be overridden
 * (no score override exists). Soft warnings need an acknowledgement with a recorded reason. Approval never sends anything.
 */
export async function approveDraft(c: Ctx, draftId: string, i: ApproveInput = {}): Promise<{ approval: ApprovalRow; warnings: string[] }> {
  const d = await getDraft(c, draftId); if (d.archivedAt || d.status === "archived") throw new DomainError("conflict", "Archived drafts cannot be approved.");
  const v = await currentVersion(c, d); const { ctx, pkg } = await contextForDraft(c, d); const s = await getOutreachSettings(c);
  const { evaluation } = evaluateText(ctx, s, textOf(v, d), (v.evaluation as Evaluation | null)?.critique ?? null, { criticSimulated: v.simulated });
  if (ctx.suppressed) throw new DomainError("conflict", `The recipient is suppressed – approval refused. ${ctx.suppressionReasons[0] ?? ""}`.trim());
  if (ctx.prospect.archivedAt) throw new DomainError("conflict", "The recipient is archived – approval refused.");
  if (ctx.effective.resolution.status === "blocked") throw new DomainError("conflict", "Mandatory instruction conflicts must be resolved before approval.");
  if ((pkg?.instructionSnapshot as { draftTesting?: boolean } | null)?.draftTesting) throw new DomainError("conflict", "This draft was generated with unpublished draft instructions. Regenerate it with published instructions before approving.");
  if (evaluation.blocking) throw new DomainError("conflict", `Hard failures block approval (no override exists): ${evaluation.hardFailures.map((h) => h.message).slice(0, 3).join(" · ")}`);
  const warnings = [...evaluation.softWarnings.map((w) => w.message), ...(v.simulated ? ["SIMULATED draft (mock provider) – not real writing"] : []), ...(ctx.instructionMode === "none" ? [] : [])];
  if (warnings.length && (!i.acknowledge || (i.reason ?? "").trim().length < 5)) throw new DomainError("validation", "This draft has warnings. Acknowledge them and give a short reason (at least 5 characters) to approve.", { fieldErrors: { reason: "Required" } });
  // approval always re-snapshots the exact evaluation seen by the reviewer
  const [a] = await c.db.transaction(async (tx) => {
    await demoteApproval(tx, c, d, "Superseded by a new approval");
    const rows = await tx.insert(outreachApprovals).values({ workspaceId: c.ws, draftId, versionId: v.id, decision: "approved", contentHash: hashContent(v.subject, v.body), recipientKey: recipientKeyFor(ctx.prospect, d.channel), channel: d.channel, evalKey: evaluation.evalKey, acceptedWarnings: warnings, reason: (i.reason ?? "").trim().slice(0, 400) || null, decidedBy: c.actor }).returning();
    await tx.update(outreachDrafts).set({ status: "approved", approvedVersionId: v.id, updatedAt: new Date() }).where(own(c, draftId));
    await logEvent(tx, c, { entityType: "prospect", entityId: d.prospectId, companyId: d.companyId, type: "outreach.approved", summary: "Draft approved by a person (nothing was sent)", meta: { draftId, versionId: v.id, warnings: warnings.length } });
    return rows;
  });
  return { approval: a, warnings };
}

/* ------------------------------------------------------------------ copy / manual sent / export ------------------------------------------------------------------ */
export async function recordCopied(c: Ctx, draftId: string, part: "subject" | "body" | "all") {
  const d = await getDraft(c, draftId); const v = await currentVersion(c, d); const st = await revalidateApproval(c, draftId); const approved = st.state === "approved";
  await c.db.transaction(async (tx) => {
    await tx.insert(outreachEvents).values({ workspaceId: c.ws, prospectId: d.prospectId, draftId, versionId: v.id, channel: d.channel, type: "copied", contentHash: v.contentHash, notes: `${part}${approved ? "" : " (not approved)"}`, actor: c.actor });
    if (d.outreachState === "none" && approved) await tx.update(outreachDrafts).set({ outreachState: "copied", updatedAt: new Date() }).where(own(c, draftId));
    await logEvent(tx, c, { entityType: "prospect", entityId: d.prospectId, companyId: d.companyId, type: "outreach.copied", summary: `Copied ${part} (copying is not sending)`, meta: { draftId, approved } });
  });
  return { approved, text: part === "subject" ? v.subject ?? "" : part === "body" ? v.body : [v.subject ? `Subject: ${v.subject}` : "", v.body].filter(Boolean).join("\n\n") };
}

export type ManualSentInput = { sentAt: Date; content: string; subject?: string | null; senderId?: string | null; notes?: string };
/** The user reports that THEY sent this outside the app. We record the actual content, never claim delivery, and never mark it delivered. */
export async function recordManualSend(c: Ctx, draftId: string, i: ManualSentInput) {
  const d = await getDraft(c, draftId); const v = await currentVersion(c, d); const content = i.content.replace(/\r/g, "").trim();
  if (!content) throw new DomainError("validation", "Record the exact content you actually sent.");
  if (i.sentAt.getTime() > Date.now() + 5 * 60_000) throw new DomainError("validation", "The sent time cannot be in the future.");
  const { ctx } = await contextForDraft(c, d); if (ctx.suppressed) throw new DomainError("conflict", "This recipient is currently suppressed. Review the suppression before recording outreach.");
  const subject = d.channel === "email" ? (i.subject ?? v.subject ?? "").trim() || null : null; const hash = hashContent(subject, content);
  const approval = await revalidateApproval(c, draftId); const edited = hash !== v.contentHash || approval.state !== "approved";
  const [ev] = await c.db.transaction(async (tx) => {
    const rows = await tx.insert(outreachEvents).values({ workspaceId: c.ws, prospectId: d.prospectId, draftId, versionId: v.id, channel: d.channel, type: "manually_sent", occurredAt: i.sentAt, senderId: i.senderId ?? d.senderId, subject, content, contentHash: hash, editedAfterApproval: edited, notes: (i.notes ?? "").slice(0, 600) || null, actor: c.actor }).returning();
    await tx.update(outreachDrafts).set({ outreachState: "manually_sent", updatedAt: new Date() }).where(own(c, draftId));
    await tx.update(prospects).set({ engagementStatus: "contacted", statusChangedAt: new Date(), statusSource: "manual", updatedAt: new Date() }).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, d.prospectId), inArray(prospects.engagementStatus, ["not_contacted", "outreach_drafted", "awaiting_approval"])));
    await logEvent(tx, c, { entityType: "prospect", entityId: d.prospectId, companyId: d.companyId, type: "outreach.manually_sent", summary: "You recorded this message as sent manually (delivery is not tracked)", meta: { draftId, versionId: v.id, channel: d.channel, editedAfterApproval: edited } });
    return rows;
  });
  return ev;
}

export const DRAFT_EXPORT_COLUMNS = [{ key: "prospect", label: "Prospect" }, { key: "company", label: "Company" }, { key: "channel", label: "Channel" }, { key: "kind", label: "Type" }, { key: "status", label: "Status" }, { key: "outreachState", label: "Outreach state" }, { key: "subject", label: "Subject" }, { key: "body", label: "Body" }, { key: "score", label: "Internal quality score" }, { key: "strategy", label: "Strategy" }, { key: "simulated", label: "Simulated" }, { key: "created", label: "Created" }];
