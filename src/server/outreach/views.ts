import { and, desc, eq } from "drizzle-orm";
import { generationJobItems, generationJobs, prospects, researchJobs } from "@/db/schema";
import type { Ctx } from "../db/context";
import { getDraftDetail, type VersionRow } from "./drafts";
import { listLibrary } from "./queries";
import { getOutreachSettings } from "./settings";
import { listSenders } from "./senders";
import type { ActiveJob, DraftExtra, DraftView, Limits, SenderView, VersionView } from "@/components/outreach/types";
import type { Evaluation } from "@/lib/outreach/score";

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : "");
export const versionView = (v: VersionRow): VersionView => ({ id: v.id, number: v.number, source: v.source, subject: v.subject, body: v.body, contentHash: v.contentHash, score: v.score, blocking: v.blocking, evaluation: (v.evaluation as Evaluation | null) ?? null, claims: v.claims as VersionView["claims"], strategy: v.strategy, discoveryObjective: v.discoveryObjective, primaryQuestion: v.primaryQuestion, rationale: v.rationale, weaknesses: v.weaknesses as string[], subjectOptions: v.subjectOptions as string[], note: v.note, createdAt: iso(v.createdAt), createdBy: v.createdBy, simulated: v.simulated, wordCount: v.wordCount, charCount: v.charCount, promptVersion: v.promptVersion, provider: v.provider, model: v.model, instructionVersion: (v.instructionRef as { versionNumber?: number } | null)?.versionNumber ?? null });

/** Serialisable Studio data for one prospect. Approval state is RE-VALIDATED on every load, so a stale approval can never be shown as ready. */
export async function studioData(c: Ctx, prospectId: string, selectedId: string | null) {
  const rows = await listLibrary(c, { prospectId, includeArchived: true, limit: 100 });
  const settings = await getOutreachSettings(c); const senders = (await listSenders(c)).map((s): SenderView => ({ id: s.id, label: s.label, name: s.name, designation: s.designation, organisation: s.organisation, isDefault: s.isDefault }));
  const drafts: DraftView[] = []; let extra: DraftExtra | null = null; const live = rows.filter((r) => r.status !== "archived"); const first = live.find((r) => r.kind === "email" && r.isRecommended) ?? live.find((r) => r.kind === "email") ?? live[0];
  const pick = selectedId && rows.some((r) => r.id === selectedId) ? selectedId : first?.id ?? null;
  for (const r of rows) {
    const d = await getDraftDetail(c, r.id); const approvedRow = d.approvals.find((a) => a.decision === "approved" && !a.invalidatedAt);
    drafts.push({ id: d.draft.id, channel: d.draft.channel, kind: d.draft.kind, slot: d.draft.slot, label: d.draft.label, conditional: d.draft.conditional, isRecommended: d.draft.isRecommended, preferred: d.draft.preferred, status: d.draft.status, outreachState: d.draft.outreachState, simulated: d.draft.simulated, packageId: d.draft.packageId, prospectId: d.draft.prospectId, createdAt: iso(d.draft.createdAt), current: versionView(d.current), approval: { state: d.approval.state, reasons: d.approval.reasons, approvedAt: approvedRow ? iso(approvedRow.decidedAt) : null, acceptedWarnings: (approvedRow?.acceptedWarnings as string[]) ?? [], reason: approvedRow?.reason ?? null } });
    if (r.id === pick) extra = {
      versions: d.versions.map((v) => ({ id: v.id, number: v.number, source: v.source, score: v.score, blocking: v.blocking, createdAt: iso(v.createdAt), note: v.note, createdBy: v.createdBy })), events: d.events.map((e) => ({ id: e.id, type: e.type, occurredAt: iso(e.occurredAt), notes: e.notes, editedAfterApproval: e.editedAfterApproval, subject: e.subject })),
      approvals: d.approvals.map((a) => ({ id: a.id, decision: a.decision, decidedAt: iso(a.decidedAt), reason: a.reason, invalidatedAt: a.invalidatedAt ? iso(a.invalidatedAt) : null, invalidatedReason: a.invalidatedReason, acceptedWarnings: a.acceptedWarnings as string[] })),
      pkg: d.pkg ? { id: d.pkg.id, counters: d.pkg.counters as never, provider: d.pkg.provider, model: d.pkg.model, simulated: d.pkg.simulated, exploratory: d.pkg.exploratory, strategy: d.pkg.strategy as never, instructionSnapshot: d.pkg.instructionSnapshot as never, notes: (d.pkg.notes as string[]) ?? [], promptVersions: d.pkg.promptVersions as Record<string, string>, contextVersion: d.pkg.contextVersion } : null,
    };
  }
  const limits: Limits = { linkedinConnectionChars: settings.linkedinConnectionChars, linkedinMessageChars: settings.linkedinMessageChars, threshold: settings.qualityThreshold, maxAiCalls: settings.maxAiCallsPerPackage, variations: settings.variations };
  const [j] = await c.db.select({ j: generationJobs, i: generationJobItems }).from(generationJobItems).innerJoin(generationJobs, eq(generationJobs.id, generationJobItems.jobId)).where(and(eq(generationJobItems.workspaceId, c.ws), eq(generationJobItems.prospectId, prospectId))).orderBy(desc(generationJobItems.createdAt)).limit(1);
  const job: ActiveJob = j && Date.now() - j.j.updatedAt.getTime() < 30 * 60_000 ? { id: j.j.id, status: j.j.status, stage: j.j.stage, items: [{ name: null, status: j.i.status, error: j.i.error }] } : null;
  const [pr] = await c.db.select({ companyId: prospects.companyId }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, prospectId)));
  const [rj] = pr?.companyId ? await c.db.select({ id: researchJobs.id, status: researchJobs.status, stage: researchJobs.stage, updatedAt: researchJobs.updatedAt }).from(researchJobs).where(and(eq(researchJobs.workspaceId, c.ws), eq(researchJobs.companyId, pr.companyId))).orderBy(desc(researchJobs.createdAt)).limit(1) : [];
  const research = rj && Date.now() - rj.updatedAt.getTime() < 30 * 60_000 ? { id: rj.id, status: rj.status } : null;
  return { drafts, selectedId: pick, extra, senders, limits, job, research };
}
