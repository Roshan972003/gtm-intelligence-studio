import { background } from "../background";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { generationJobItems, generationJobs, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { logEvent } from "../services/activity";
import { dbAiStore, getAiProvider } from "../ai/provider";
import { AiError, type AiProvider } from "@/lib/ai/provider";
import type { AiStore } from "@/lib/ai/run";
import type { AssetKind, StrategyId } from "@/lib/outreach/schemas";
import { buildContext, type Readiness } from "./context";
import { generatePackage, type Counters, type PackageInput } from "./generate";
import { getOutreachSettings } from "./settings";

export const ITEM_ACTIVE = ["queued", "preparing", "generating", "evaluating", "refining"] as const;
export const JOB_ACTIVE = ["queued", "preparing", "generating", "evaluating", "refining"] as const;
export type GenJobRow = typeof generationJobs.$inferSelect; export type GenItemRow = typeof generationJobItems.$inferSelect;
export type GenConfig = { kinds: AssetKind[]; campaignId?: string | null; strategy?: StrategyId | "auto"; senderId?: string | null; temporaryInstructions?: string | null; variations?: number; useDraftInstructions?: boolean; refine?: boolean; forceRefresh?: boolean; primaryQuestion?: string | null; userStrategy?: string | null; temporaryMandatory?: boolean };
const own = (c: Ctx, id: string) => and(eq(generationJobs.workspaceId, c.ws), eq(generationJobs.id, id));
const zero = (): Counters & { itemsCompleted: number; itemsFailed: number; itemsBlocked: number; itemsCancelled: number; itemsTotal: number } => ({ aiCalls: 0, aiCacheHits: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, budget: 0, itemsCompleted: 0, itemsFailed: 0, itemsBlocked: 0, itemsCancelled: 0, itemsTotal: 0 });
const aborts = new Map<string, AbortController>();

export type BatchPreview = { limit: number; items: { prospectId: string; name: string; readiness: Readiness }[]; ready: number; blocked: number; estimatedAiCalls: { min: number; max: number }; effectiveInstructions: { mode: string; versionNumber: number | null; blockCount: number; conflicts: number }; provider: { id: string; model: string; simulated: boolean } | null; providerError: string | null };

/** Per-prospect readiness + budget estimate. Makes NO AI calls. Instruction/suppression checks are applied to each prospect individually. */
export async function previewBatch(c: Ctx, o: { prospectIds: string[]; config: GenConfig }): Promise<BatchPreview> {
  const s = await getOutreachSettings(c); const ids = [...new Set(o.prospectIds)];
  if (!ids.length) throw new DomainError("validation", "Select at least one prospect.");
  if (ids.length > s.batchLimit) throw new DomainError("validation", `Batches are limited to ${s.batchLimit} prospects (configurable in Outreach settings).`);
  let provider: AiProvider | null = null; let providerError: string | null = null; try { provider = await getAiProvider(c); } catch (e) { providerError = e instanceof Error ? e.message : "AI provider unavailable"; }
  const items: BatchPreview["items"] = []; let eff: BatchPreview["effectiveInstructions"] = { mode: "none", versionNumber: null, blockCount: 0, conflicts: 0 };
  for (const id of ids) {
    const ctx = await buildContext(c, { prospectId: id, kinds: o.config.kinds, campaignId: o.config.campaignId, senderId: o.config.senderId, temporaryInstructions: o.config.temporaryInstructions, useDraftInstructions: o.config.useDraftInstructions, strategy: o.config.strategy, primaryQuestion: o.config.primaryQuestion, temporaryMandatory: o.config.temporaryMandatory, provider: provider ?? { simulated: true, id: "none", defaultModel: "" } });
    items.push({ prospectId: id, name: ctx.prospect.displayName ?? ctx.prospect.firstName ?? "Unnamed prospect", readiness: ctx.readiness });
    if (items.length === 1) eff = { mode: ctx.instructionMode, versionNumber: ctx.effective.published?.number ?? null, blockCount: ctx.effective.resolution.included.length, conflicts: ctx.effective.resolution.conflicts.length };
  }
  const ready = items.filter((i) => i.readiness.canGenerate).length;
  return { limit: s.batchLimit, items, ready, blocked: items.length - ready, estimatedAiCalls: { min: ready * 2, max: ready * s.maxAiCallsPerPackage }, effectiveInstructions: eff, provider: provider ? { id: provider.id, model: provider.defaultModel, simulated: provider.simulated } : null, providerError };
}

/** Create a persisted job with one item per prospect. Blocked prospects are recorded as blocked (never generated). A prospect with an ACTIVE item elsewhere cannot be queued twice (partial unique index). */
export async function createGenerationJob(c: Ctx, o: { prospectIds: string[]; config: GenConfig; kind?: "package" | "bulk" }): Promise<GenJobRow> {
  const pv = await previewBatch(c, o); if (pv.providerError || !pv.provider) throw new DomainError("validation", pv.providerError ?? "AI provider unavailable");
  const job = await c.db.transaction(async (tx) => {
    const [j] = await tx.insert(generationJobs).values({ workspaceId: c.ws, kind: o.kind ?? (o.prospectIds.length > 1 ? "bulk" : "package"), campaignId: o.config.campaignId ?? null, config: o.config, estimate: { ...pv.estimatedAiCalls, ready: pv.ready, blocked: pv.blocked }, counters: { ...zero(), itemsTotal: pv.items.length }, simulated: pv.provider!.simulated }).returning();
    for (const it of pv.items) {
      if (!it.readiness.canGenerate) { await tx.insert(generationJobItems).values({ workspaceId: c.ws, jobId: j.id, prospectId: it.prospectId, status: "blocked", readiness: it.readiness, error: it.readiness.blockingReasons[0] ?? "Not ready" }); continue; }
      const dup = await tx.select({ id: generationJobItems.id }).from(generationJobItems).where(and(eq(generationJobItems.workspaceId, c.ws), eq(generationJobItems.prospectId, it.prospectId), inArray(generationJobItems.status, [...ITEM_ACTIVE])));
      if (dup.length) { await tx.insert(generationJobItems).values({ workspaceId: c.ws, jobId: j.id, prospectId: it.prospectId, status: "blocked", readiness: it.readiness, error: "A generation is already in progress for this prospect." }); continue; }
      await tx.insert(generationJobItems).values({ workspaceId: c.ws, jobId: j.id, prospectId: it.prospectId, status: "queued", readiness: it.readiness });
    }
    return j;
  });
  const items = await c.db.select().from(generationJobItems).where(eq(generationJobItems.jobId, job.id));
  if (!items.some((i) => i.status === "queued")) { await finish(c, job.id); }
  return (await getGenerationJob(c, job.id)).job;
}

export async function getGenerationJob(c: Ctx, id: string) {
  const [job] = await c.db.select().from(generationJobs).where(own(c, id)); if (!job) throw new DomainError("not_found", "Generation job not found");
  const items = await c.db.select({ i: generationJobItems, name: prospects.displayName }).from(generationJobItems).innerJoin(prospects, eq(prospects.id, generationJobItems.prospectId)).where(eq(generationJobItems.jobId, id)).orderBy(asc(generationJobItems.createdAt));
  return { job, items: items.map((x) => ({ ...x.i, prospectName: x.name })) };
}
export async function listGenerationJobs(c: Ctx, limit = 20) { return c.db.select().from(generationJobs).where(eq(generationJobs.workspaceId, c.ws)).orderBy(desc(generationJobs.createdAt)).limit(limit); }

const bump = (c: Ctx, id: string, patch: Partial<typeof generationJobs.$inferInsert>) => c.db.update(generationJobs).set({ ...patch, heartbeatAt: new Date(), updatedAt: new Date() }).where(own(c, id));
const setItem = (c: Ctx, id: string, patch: Partial<typeof generationJobItems.$inferInsert>) => c.db.update(generationJobItems).set({ ...patch, updatedAt: new Date() }).where(and(eq(generationJobItems.workspaceId, c.ws), eq(generationJobItems.id, id)));

/** Final status from the persisted item states. A cancelled/interrupted item can never leave a half-written draft: drafts are written in ONE transaction at the very end of a package. */
async function finish(c: Ctx, jobId: string) {
  const { job, items } = await getGenerationJob(c, jobId); const count = (...s: string[]) => items.filter((i) => s.includes(i.status)).length; const total = items.length;
  const done = count("completed", "cache_hit"); const failed = count("failed"); const blocked = count("blocked"); const cancelled = count("cancelled");
  const status = job.cancelRequested || cancelled ? "cancelled" : done === total ? (count("cache_hit") === total ? "cache_hit" : "completed") : done > 0 ? "partial" : blocked && !failed ? "blocked" : "failed";
  const counters = { ...(job.counters as ReturnType<typeof zero>), itemsCompleted: done, itemsFailed: failed, itemsBlocked: blocked, itemsCancelled: cancelled, itemsTotal: total };
  await bump(c, jobId, { status, stage: "done", counters, finishedAt: new Date() });
  await logEvent(c.db, c, { entityType: "workspace", entityId: null, type: "outreach.bulk", summary: `Draft generation ${status} (${done}/${total} prospects; nothing was sent)`, meta: { jobId, status, done, failed, blocked } });
}

export type JobDeps = { provider: AiProvider; store: AiStore };
export async function defaultGenerationDeps(c: Ctx): Promise<JobDeps> { return { provider: await getAiProvider(c), store: dbAiStore(c) }; }

/** Sequential, independent generation per prospect. Each item persists its stage; cancellation is honoured between stages and before each prospect. */
export async function runGenerationJob(c: Ctx, jobId: string, depsIn?: JobDeps): Promise<GenJobRow> {
  const deps = depsIn ?? (await defaultGenerationDeps(c)); const ac = new AbortController(); aborts.set(jobId, ac);
  try {
    const { job } = await getGenerationJob(c, jobId); const cfg = job.config as GenConfig; await bump(c, jobId, { status: "preparing", stage: "preparing", startedAt: job.startedAt ?? new Date(), attempt: job.attempt + 1 });
    const agg = { ...(job.counters as ReturnType<typeof zero>) };
    for (;;) {
      const [cur] = await c.db.select({ cancel: generationJobs.cancelRequested }).from(generationJobs).where(own(c, jobId)); const next = (await c.db.select().from(generationJobItems).where(and(eq(generationJobItems.jobId, jobId), eq(generationJobItems.status, "queued"))).orderBy(asc(generationJobItems.createdAt)).limit(1))[0];
      if (cur?.cancel || ac.signal.aborted) { await c.db.update(generationJobItems).set({ status: "cancelled", updatedAt: new Date() }).where(and(eq(generationJobItems.jobId, jobId), eq(generationJobItems.status, "queued"))); break; }
      if (!next) break;
      await setItem(c, next.id, { status: "preparing", attempt: next.attempt + 1 }); await bump(c, jobId, { status: "preparing", stage: next.prospectId });
      const input: PackageInput = { prospectId: next.prospectId, kinds: cfg.kinds, campaignId: cfg.campaignId, strategy: cfg.strategy, senderId: cfg.senderId, temporaryInstructions: cfg.temporaryInstructions, useDraftInstructions: cfg.useDraftInstructions, variations: cfg.variations, refine: cfg.refine, forceRefresh: cfg.forceRefresh, primaryQuestion: cfg.primaryQuestion, userStrategy: cfg.userStrategy, temporaryMandatory: cfg.temporaryMandatory };
      try {
        const r = await generatePackage(c, input, { provider: deps.provider, store: deps.store, signal: ac.signal, onStage: async (st) => { await setItem(c, next.id, { status: st === "evaluating" ? "evaluating" : st }); await bump(c, jobId, { status: st, stage: next.prospectId }); } });
        if (!r.ok) await setItem(c, next.id, { status: "blocked", readiness: r.readiness, error: r.readiness.blockingReasons[0] ?? "Not ready" });
        else { await setItem(c, next.id, { status: r.counters.aiCalls === 0 && r.counters.aiCacheHits > 0 ? "cache_hit" : "completed", packageId: r.packageId, counters: r.counters, readiness: r.readiness }); agg.aiCalls += r.counters.aiCalls; agg.aiCacheHits += r.counters.aiCacheHits; agg.inputTokens += r.counters.inputTokens; agg.outputTokens += r.counters.outputTokens; agg.costUsd = agg.costUsd === null || r.counters.costUsd === null ? null : agg.costUsd + r.counters.costUsd; }
      } catch (e) {
        const cancelled = e instanceof AiError && e.code === "cancelled";
        await setItem(c, next.id, { status: cancelled ? "cancelled" : "failed", error: cancelled ? "Cancelled" : (e instanceof Error ? e.message : "error").slice(0, 300) });
      }
      await bump(c, jobId, { counters: agg });
    }
    await bump(c, jobId, { counters: agg }); await finish(c, jobId);
  } finally { aborts.delete(jobId); }
  return (await getGenerationJob(c, jobId)).job;
}

/** Request cancellation: queued prospects are cancelled, the running one stops at its next AI/stage boundary and writes nothing. */
export async function cancelGenerationJob(c: Ctx, jobId: string) {
  const { job } = await getGenerationJob(c, jobId); if (!(JOB_ACTIVE as readonly string[]).includes(job.status)) return;
  await c.db.update(generationJobs).set({ cancelRequested: true, updatedAt: new Date() }).where(own(c, jobId)); aborts.get(jobId)?.abort();
  if (!aborts.has(jobId)) { await c.db.update(generationJobItems).set({ status: "cancelled", updatedAt: new Date() }).where(and(eq(generationJobItems.jobId, jobId), inArray(generationJobItems.status, [...ITEM_ACTIVE]))); await finish(c, jobId); }
}

/** Re-queue failed (and cancelled) items only; completed and blocked ones are untouched. Blocked prospects are never retried automatically – fix the cause first. */
export async function retryFailedItems(c: Ctx, jobId: string): Promise<number> {
  const { job } = await getGenerationJob(c, jobId); if ((JOB_ACTIVE as readonly string[]).includes(job.status)) throw new DomainError("conflict", "This job is still running.");
  const r = await c.db.update(generationJobItems).set({ status: "queued", error: null, updatedAt: new Date() }).where(and(eq(generationJobItems.jobId, jobId), inArray(generationJobItems.status, ["failed", "cancelled"]))).returning({ id: generationJobItems.id });
  if (!r.length) throw new DomainError("validation", "Nothing to retry.");
  await c.db.update(generationJobs).set({ status: "queued", stage: "queued", cancelRequested: false, finishedAt: null, updatedAt: new Date() }).where(own(c, jobId)); return r.length;
}

/** A process that died mid-run leaves items in an active state; mark them failed (retryable) so nothing is stuck and no partial draft exists. */
export async function recoverStaleGeneration(c: Ctx, olderThanMs = 10 * 60_000): Promise<number> {
  const stale = await c.db.select({ id: generationJobs.id }).from(generationJobs).where(and(eq(generationJobs.workspaceId, c.ws), inArray(generationJobs.status, [...JOB_ACTIVE]), sql`coalesce(${generationJobs.heartbeatAt}, ${generationJobs.updatedAt}) < now() - make_interval(secs => ${olderThanMs / 1000})`));
  for (const j of stale) { if (aborts.has(j.id)) continue; await c.db.update(generationJobItems).set({ status: "failed", error: "Interrupted (process stopped) – retry to continue", updatedAt: new Date() }).where(and(eq(generationJobItems.jobId, j.id), inArray(generationJobItems.status, [...ITEM_ACTIVE]))); await finish(c, j.id); }
  return stale.length;
}

/** Local/in-process execution. Production durability is NOT claimed: a serverless worker for generation jobs is not implemented or tested in Phase 4. */
export function startGenerationInProcess(c: Ctx, jobId: string, depsFactory: (c: Ctx) => Promise<JobDeps> = defaultGenerationDeps): void {
  background(async () => { try { await runGenerationJob(c, jobId, await depsFactory(c)); } catch (e) { console.error("[generation]", e instanceof Error ? e.message.slice(0, 200) : "error"); await c.db.update(generationJobs).set({ status: "failed", stage: "done", finishedAt: new Date(), updatedAt: new Date() }).where(own(c, jobId)).catch(() => undefined); } });
}
