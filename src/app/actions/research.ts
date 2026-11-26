"use server";
import { and, eq, like } from "drizzle-orm";
import { z } from "zod";
import { apiCache } from "@/db/schema";
import { guard, wrap, type R } from "./wrap";
import { rateLimit } from "@/server/services/rate-limit";
import { cancelJob, createJob, previewPlan, retryJob, startJobInProcess, type CreateJobInput } from "@/server/research/jobs";
import { rejectFinding, resolveFactConflict, resolveFindingConflict, restoreFinding, verifyFinding } from "@/server/research/verification";
import { addUrlSource, setSourceExcluded } from "@/server/research/sources";
import { applyPaste, previewPaste, type PasteItem } from "@/server/research/paste";
import { getResearchSettings, saveResearchSettings } from "@/server/research/settings";
import { getProviderStatus, saveProviderChoice, testProviderConnection } from "@/server/ai/provider";
import { getFetcher } from "@/server/research/safe-fetch";
import { AREAS } from "@/lib/research/schemas";

export type { R };
const Id = z.string().uuid();
const JobInput = z.object({ companyId: Id, prospectId: Id.nullish(), mode: z.enum(["quick", "deep", "custom", "refresh"]), topics: z.array(z.string().max(200)).max(10).optional(), userUrls: z.array(z.string().max(2048)).max(5).optional(), refreshAreas: z.array(z.enum(AREAS)).max(4).optional(), force: z.boolean().optional(), maxPages: z.number().int().min(1).max(30).optional() });

/** Scope preview: planning only – no network access, no AI call. */
export const previewPlanAction = async (input: unknown) => wrap(async (c) => {
  const p = await previewPlan(c, guard(JobInput, input) as CreateJobInput);
  return { plan: { known: p.plan.known, unknown: p.plan.unknown, reasons: p.plan.reasons, justified: p.plan.justified, general: p.plan.general, estimate: p.plan.estimate, steps: p.plan.steps.map((s) => ({ kind: s.kind, url: s.url ?? null, category: s.category, reason: s.reason })), wanted: p.plan.wantedCategories, areas: p.plan.areasToResearch }, budget: p.budget, instructionStatus: p.instructionStatus, blockingReasons: p.blockingReasons, provider: p.provider, providerError: p.providerError, existingActive: p.existingActive };
});

/** Creates the job and (for a fresh job) starts it in this server process. Serverless hosts should run the worker route instead (docs/RESEARCH.md). */
export const startResearchAction = async (input: unknown) => wrap(async (c) => {
  rateLimit(`research:${c.ws}`, 30, 60_000);
  const r = await createJob(c, guard(JobInput, input) as CreateJobInput);
  if (!r.cached && process.env.RESEARCH_EXECUTION !== "worker") startJobInProcess(c, r.job.id);
  return { jobId: r.job.id, cached: r.cached, status: r.job.status };
});
export const cancelJobAction = async (id: string) => wrap(async (c) => { await cancelJob(c, guard(Id, id)); return null; });
export const retryJobAction = async (id: string) => wrap(async (c) => { const r = await retryJob(c, guard(Id, id)); if (!r.cached && process.env.RESEARCH_EXECUTION !== "worker") startJobInProcess(c, r.job.id); return { jobId: r.job.id }; });

export const verifyFindingAction = async (id: string) => wrap(async (c) => { await verifyFinding(c, guard(Id, id)); return null; });
export const rejectFindingAction = async (id: string, reason?: string) => wrap(async (c) => { await rejectFinding(c, guard(Id, id), reason ? String(reason).slice(0, 200) : undefined); return null; });
export const restoreFindingAction = async (id: string) => wrap(async (c) => { await restoreFinding(c, guard(Id, id)); return null; });
export const resolveFindingConflictAction = async (id: string) => wrap(async (c) => { await resolveFindingConflict(c, guard(Id, id)); return null; });
export const resolveFactConflictAction = async (id: string) => wrap(async (c) => { await resolveFactConflict(c, guard(Id, id)); return null; });

export const excludeSourceAction = async (id: string, reason: string) => wrap(async (c) => { await setSourceExcluded(c, guard(Id, id), true, String(reason)); return null; });
export const includeSourceAction = async (id: string) => wrap(async (c) => { await setSourceExcluded(c, guard(Id, id), false); return null; });
export const addSourceUrlAction = async (companyId: string, url: string) => wrap(async (c) => {
  rateLimit(`addsrc:${c.ws}`, 20, 60_000);
  const s = await getResearchSettings(c);
  return (await addUrlSource(c, guard(Id, companyId), String(url), getFetcher({ maxRedirects: s.maxRedirects, maxBytes: s.maxResponseBytes, timeoutMs: s.fetchTimeoutMs }), s.maxCharsPerSource)).id;
});

const PasteInput = z.object({ companyId: Id, prospectId: Id.nullish(), text: z.string().max(50_000), hint: z.enum(["company", "prospect"]) });
export const pastePreviewAction = async (input: unknown) => wrap((c) => previewPaste(c, guard(PasteInput, input)));
export const pasteApplyAction = async (input: unknown, items: PasteItem[]) => wrap((c) => applyPaste(c, guard(PasteInput, input), items));

export const getAiSettingsAction = async () => wrap(async (c) => ({ provider: await getProviderStatus(c), research: await getResearchSettings(c) }));
export const saveProviderAction = async (provider: string, model: string) => wrap(async (c) => { await saveProviderChoice(c, { provider: guard(z.enum(["mock", "gemini"]), provider), model: String(model ?? "").slice(0, 120) || null }); return null; });
export const testProviderAction = async () => wrap(async (c) => { rateLimit(`provtest:${c.ws}`, 6, 60_000); return testProviderConnection(c); });
export const saveResearchSettingsAction = async (patch: unknown) => wrap(async (c) => saveResearchSettings(c, patch));
export const clearAiCacheAction = async () => wrap(async (c) => { const r = await c.db.delete(apiCache).where(and(eq(apiCache.workspaceId, c.ws), like(apiCache.key, `ai:${c.ws}:%`))).returning({ k: apiCache.key }); return r.length; });

export const prospectOptionsAction = async (companyId: string) => wrap(async (c) => {
  const { prospects } = await import("@/db/schema"); const { isNull } = await import("drizzle-orm");
  return (await c.db.select({ id: prospects.id, name: prospects.displayName, email: prospects.email }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.companyId, guard(Id, companyId)), isNull(prospects.mergedIntoId), isNull(prospects.archivedAt))).limit(100)).map((p) => ({ id: p.id, label: p.name ?? p.email ?? "Unnamed prospect" }));
});

export const setFactVerificationAction = async (factId: string, v: string) => wrap(async (c) => { const { setVerification } = await import("@/server/services/provenance"); await setVerification(c, guard(Id, factId), guard(z.enum(["unverified", "verified", "disputed"]), v)); return null; });
