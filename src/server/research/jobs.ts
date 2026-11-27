import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { apiCache, campaigns, campaignCompanies, companies, intelligenceItems, jobSources, prospects, researchFindings, researchJobs, researchSources } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError, isDomainError } from "../services/errors";
import { logEvent } from "../services/activity";
import { addFact } from "../services/provenance";
import { resolveEffective } from "../services/entity-instructions";
import { getResearchSettings, type ResearchSettings } from "./settings";
import { companyRow, storeFetched, type SourceRow } from "./sources";
import { background } from "../background";
import { getFetcher, type FetchResult } from "./safe-fetch";
import { dbAiStore, getAiProvider, getProviderChoice } from "../ai/provider";
import { AiError, type AiProvider } from "@/lib/ai/provider";
import { runStructured, type AiStore } from "@/lib/ai/run";
import { planResearch, pickLinks, wantedForMode, homepageUrl, type Budget, type Plan, type ResearchMode } from "@/lib/research/plan";
import { canonicalizeUrl, validateUrl } from "@/lib/research/url";
import { categorizeUrl, type SourceCategory } from "@/lib/research/categories";
import { analysePrompts, extractPrompts } from "@/lib/research/prompts";
import { AnalysisSchema, CATEGORY_FIELD, ExtractionSchema, PROMPT_VERSIONS, areaOf, type Area } from "@/lib/research/schemas";
import { normalizeForMatch, verifyClaims, type JobCtx, type SourceCtx } from "@/lib/research/verify";
import { assessQuality, validateAnalysis, type FindingRef } from "@/lib/research/rank";
import { normalizeCompanyName } from "@/lib/crm/normalize";
import type { Fetcher } from "./safe-fetch";

export type JobRow = typeof researchJobs.$inferSelect;
export const ACTIVE_STATUSES = ["queued", "planning", "fetching", "extracting", "verifying", "analysing"] as const;
export const TERMINAL_STATUSES = ["completed", "partial", "failed", "cancelled", "cache_hit"] as const;
export const isActive = (s: string) => (ACTIVE_STATUSES as readonly string[]).includes(s);
const SINGLETON = new Set(Object.keys(CATEGORY_FIELD).concat(["identity", "company_association", "confirmed_name"]));

export type Counters = { sourcesAttempted: number; sourcesRetrieved: number; sourcesReused: number; sourcesFailed: number; fetchAttempts: number; aiCalls: number; aiCacheHits: number; inputTokens: number; outputTokens: number; costUsd: number | null; findingsAccepted: number; findingsFlagged: number; findingsRejected: number; hypotheses: number; opportunities: number; questions: number };
export const emptyCounters = (): Counters => ({ sourcesAttempted: 0, sourcesRetrieved: 0, sourcesReused: 0, sourcesFailed: 0, fetchAttempts: 0, aiCalls: 0, aiCacheHits: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, findingsAccepted: 0, findingsFlagged: 0, findingsRejected: 0, hypotheses: 0, opportunities: 0, questions: 0 });
export type JobConfig = { topics: string[]; userUrls: string[]; refreshAreas?: Area[]; customText?: string; force?: boolean; maxPages?: number };
export type JobError = { at: string; stage: string; code: string; message: string };

const own = (c: Ctx, id: string) => and(eq(researchJobs.workspaceId, c.ws), eq(researchJobs.id, id));
export async function getJobRow(c: Ctx, id: string): Promise<JobRow> { const [j] = await c.db.select().from(researchJobs).where(own(c, id)); if (!j) throw new DomainError("not_found", "Research job not found"); return j; }

export function budgetFor(mode: ResearchMode, s: ResearchSettings, maxPagesOverride?: number): Budget {
  const pages = mode === "quick" ? s.quickMaxPages : s.deepMaxPages;
  return { maxPages: Math.max(1, Math.min(pages, maxPagesOverride ?? pages)), maxFetchAttempts: s.maxFetchAttempts, maxRedirects: s.maxRedirects, maxAiCalls: s.maxAiCallsPerRun, maxCharsPerSource: s.maxCharsPerSource };
}

/** Hash of everything that determines the result. If it is unchanged and the previous result is still fresh, no external call is made. */
async function inputHashFor(c: Ctx, o: { companyId: string; prospectId: string | null; mode: ResearchMode; config: JobConfig; provider: AiProvider; instructionHash: string; company: { name: string; domain: string | null; website: string | null }; prospect: { name: string | null; title: string | null } | null }): Promise<string> {
  const pasted = await c.db.select({ h: researchSources.contentHash, x: researchSources.excluded }).from(researchSources).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.companyId, o.companyId), eq(researchSources.isCurrent, true), or(eq(researchSources.origin, "pasted"), eq(researchSources.origin, "user_url")))).orderBy(asc(researchSources.contentHash));
  const excluded = await c.db.select({ u: researchSources.canonicalUrl }).from(researchSources).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.companyId, o.companyId), eq(researchSources.excluded, true))).orderBy(asc(researchSources.canonicalUrl));
  return createHash("sha256").update(JSON.stringify({ w: c.ws, co: o.companyId, p: o.prospectId, m: o.mode, t: o.config.topics, u: o.config.userUrls, a: o.config.refreshAreas ?? null, pv: PROMPT_VERSIONS, prov: o.provider.id, model: o.provider.defaultModel, ih: o.instructionHash, c: o.company, pr: o.prospect, pasted, excluded })).digest("hex");
}

const normUrls = (urls: string[]) => [...new Set(urls.map((u) => validateUrl(u)).filter((v) => v.ok).map((v) => (v as { url: URL }).url.toString()))].slice(0, 5);

export type CreateJobInput = { companyId: string; prospectId?: string | null; mode: ResearchMode; topics?: string[]; userUrls?: string[]; refreshAreas?: Area[]; force?: boolean; maxPages?: number };

/** Preview of scope WITHOUT any network access or AI call. */
export async function previewPlan(c: Ctx, i: CreateJobInput): Promise<{ plan: Plan; budget: Budget; instructionStatus: "ok" | "blocked"; blockingReasons: string[]; provider: { id: string; model: string; simulated: boolean } | null; providerError: string | null; existingActive: string | null }> {
  const { co, pr, settings, config } = await loadScope(c, i);
  const eff = await resolveEffective(c, { companyId: co.id, prospectId: pr?.id ?? null, scopes: ["research"] });
  let provider: AiProvider | null = null; let providerError: string | null = null;
  try { provider = await getAiProvider(c); } catch (e) { providerError = e instanceof Error ? e.message : "AI provider unavailable"; }
  const plan = await buildPlan(c, { co, pr, settings, config, mode: i.mode, eff });
  const [active] = await c.db.select({ id: researchJobs.id }).from(researchJobs).where(and(eq(researchJobs.workspaceId, c.ws), eq(researchJobs.scopeKey, scopeKey(co.id, pr?.id ?? null)), inArray(researchJobs.status, [...ACTIVE_STATUSES])));
  return { plan, budget: budgetFor(i.mode, settings, config.maxPages), instructionStatus: eff.resolution.status, blockingReasons: eff.resolution.blockingReasons, provider: provider ? { id: provider.id, model: provider.defaultModel, simulated: provider.simulated } : null, providerError, existingActive: active?.id ?? null };
}
const scopeKey = (companyId: string, prospectId: string | null) => (prospectId ? `prospect:${prospectId}` : `company:${companyId}`);

async function loadScope(c: Ctx, i: CreateJobInput) {
  const co = await companyRow(c, i.companyId);
  let pr: typeof prospects.$inferSelect | null = null;
  if (i.prospectId) { const [p] = await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, i.prospectId))); if (!p) throw new DomainError("not_found", "Prospect not found"); if (p.companyId !== co.id) throw new DomainError("validation", "That prospect is not linked to this company."); pr = p; }
  const settings = await getResearchSettings(c);
  const topics = (i.topics ?? []).map((t) => t.trim().slice(0, 200)).filter(Boolean).slice(0, 10);
  if (i.mode === "custom" && !topics.length) throw new DomainError("validation", "Describe what you want researched (e.g. “marketing technology stack”).");
  const config: JobConfig = { topics, userUrls: normUrls(i.userUrls ?? []), refreshAreas: i.refreshAreas, force: !!i.force, maxPages: i.maxPages };
  return { co, pr, settings, config };
}

async function areaFreshness(c: Ctx, companyId: string, prospectId: string | null, simulated: boolean) {
  const rows = await c.db.select({ area: researchFindings.area, n: sql<number>`count(*)::int`, newest: sql<Date | null>`max(${researchFindings.retrievedAt})` }).from(researchFindings)
    .where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, companyId), eq(researchFindings.status, "accepted"), ne(researchFindings.verification, "rejected"), eq(researchFindings.simulated, simulated), prospectId ? or(isNull(researchFindings.prospectId), eq(researchFindings.prospectId, prospectId)) : isNull(researchFindings.prospectId))).groupBy(researchFindings.area);
  return Object.fromEntries(rows.map((r) => [r.area, { count: r.n, newestAt: r.newest ? new Date(r.newest) : null }])) as Partial<Record<Area, { count: number; newestAt: Date | null }>>;
}

async function buildPlan(c: Ctx, o: { co: typeof companies.$inferSelect; pr: typeof prospects.$inferSelect | null; settings: ResearchSettings; config: JobConfig; mode: ResearchMode; eff: Awaited<ReturnType<typeof resolveEffective>>; simulated?: boolean }): Promise<Plan> {
  const existing = await c.db.select({ id: researchSources.id, canonicalUrl: researchSources.canonicalUrl, category: researchSources.category, fetchedAt: researchSources.fetchedAt, status: researchSources.status, excluded: researchSources.excluded }).from(researchSources).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.companyId, o.co.id), eq(researchSources.isCurrent, true)));
  const pasted = existing.filter((s) => s.category.startsWith("pasted") && !s.excluded).length;
  const camps = await c.db.select({ d: campaigns.discoveryObjective }).from(campaignCompanies).innerJoin(campaigns, eq(campaigns.id, campaignCompanies.campaignId)).where(and(eq(campaignCompanies.workspaceId, c.ws), eq(campaignCompanies.companyId, o.co.id)));
  const keys = new Set(o.eff.resolution.filledFields.map((f) => f.key));
  return planResearch({
    mode: o.mode, company: { name: o.co.name, domain: o.co.domain, website: o.co.website }, prospect: o.pr ? { name: o.pr.displayName, hasNotes: !!(o.pr.notes || o.pr.professionalContext) } : null,
    existingSources: existing, existingFreshness: await areaFreshness(c, o.co.id, o.pr?.id ?? null, !!o.simulated), freshnessDays: o.settings.freshnessDays, userUrls: o.config.userUrls, pastedSources: pasted, customTopics: o.config.topics, refreshAreas: o.config.refreshAreas,
    budget: budgetFor(o.mode, o.settings, o.config.maxPages), instructions: { published: !!o.eff.published, researchSpecific: o.eff.resolution.included.some((d) => d.block.scope === "research"), discoveryObjectives: keys.has("discovery.objectives") || keys.has("discovery.questions") || keys.has("discovery.hypotheses"), campaignObjectives: camps.filter((x) => x.d && x.d.trim()).length }, now: new Date(),
  });
}

/**
 * Create a job. Blocked instructions stop it with actionable reasons. An identical, still-valid previous result is returned as a `cache_hit`
 * (no external calls). Two ACTIVE jobs for the same company/prospect cannot exist (partial unique index) – the second request gets the first job's id.
 */
export async function createJob(c: Ctx, i: CreateJobInput, o: { provider?: AiProvider } = {}): Promise<{ job: JobRow; cached: boolean }> {
  const { co, pr, settings, config } = await loadScope(c, i);
  const eff = await resolveEffective(c, { companyId: co.id, prospectId: pr?.id ?? null, scopes: ["research"] });
  if (eff.resolution.status === "blocked") throw new DomainError("conflict", `Research is blocked by conflicting mandatory instructions. ${eff.resolution.blockingReasons[0] ?? ""}`);
  let provider: AiProvider; try { provider = o.provider ?? (await getAiProvider(c)); } catch (e) { throw new DomainError("validation", e instanceof Error ? e.message : "AI provider unavailable"); }
  const hash = await inputHashFor(c, { companyId: co.id, prospectId: pr?.id ?? null, mode: i.mode, config, provider, instructionHash: eff.resolution.contentHash, company: { name: co.name, domain: co.domain, website: co.website }, prospect: pr ? { name: pr.displayName, title: pr.designation } : null });
  const freshMs = Math.min(settings.freshnessDays.signals, settings.freshnessDays.marketing, settings.freshnessDays.company) * 86400000;
  if (settings.cacheEnabled && !config.force && i.mode !== "refresh") {
    const [prev] = await c.db.select().from(researchJobs).where(and(eq(researchJobs.workspaceId, c.ws), eq(researchJobs.inputHash, hash), inArray(researchJobs.status, ["completed", "cache_hit"]))).orderBy(desc(researchJobs.finishedAt)).limit(1);
    if (prev?.finishedAt && Date.now() - prev.finishedAt.getTime() < freshMs) {
      const [j] = await c.db.insert(researchJobs).values({ workspaceId: c.ws, companyId: co.id, prospectId: pr?.id ?? null, mode: i.mode, status: "cache_hit", stage: "done", scopeKey: `cache:${randomKey()}`, budget: budgetFor(i.mode, settings, config.maxPages), config, plan: prev.plan, counters: emptyCounters(), instructionRef: eff.ref, inputHash: hash, cacheOfJobId: prev.cacheOfJobId ?? prev.id, provider: provider.id, model: provider.defaultModel, simulated: provider.simulated, promptVersions: PROMPT_VERSIONS, result: prev.result, startedAt: new Date(), finishedAt: new Date() }).returning();
      await logEvent(c.db, c, { entityType: "company", entityId: co.id, companyId: co.id, type: "research.completed", summary: "Research served from a still-valid identical result (no external calls)", meta: { mode: i.mode, cacheOf: j.cacheOfJobId } });
      return { job: j, cached: true };
    }
  }
  try {
    const [j] = await c.db.insert(researchJobs).values({ workspaceId: c.ws, companyId: co.id, prospectId: pr?.id ?? null, mode: i.mode, status: "queued", stage: "queued", scopeKey: scopeKey(co.id, pr?.id ?? null), budget: budgetFor(i.mode, settings, config.maxPages), config, counters: emptyCounters(), instructionRef: eff.ref, inputHash: hash, provider: provider.id, model: provider.defaultModel, simulated: provider.simulated, promptVersions: PROMPT_VERSIONS }).returning();
    await logEvent(c.db, c, { entityType: "company", entityId: co.id, companyId: co.id, type: "research.run", summary: `Research queued (${i.mode})`, meta: { jobId: j.id, mode: i.mode, simulated: provider.simulated } });
    return { job: j, cached: false };
  } catch (e) {
    if (/rj_one_active_per_scope|duplicate key/i.test(String((e as { cause?: { message?: string } })?.cause?.message ?? (e as Error)?.message))) {
      const [a] = await c.db.select({ id: researchJobs.id }).from(researchJobs).where(and(eq(researchJobs.workspaceId, c.ws), eq(researchJobs.scopeKey, scopeKey(co.id, pr?.id ?? null)), inArray(researchJobs.status, [...ACTIVE_STATUSES])));
      throw new DomainError("duplicate", "A research run is already in progress for this record.", { existingId: a?.id });
    }
    throw e;
  }
}
const randomKey = () => createHash("sha256").update(String(Math.random()) + Date.now()).digest("hex").slice(0, 16);

/* ------------------------------------------------------------------ execution ------------------------------------------------------------------ */
export type JobDeps = { fetcher: Pick<Fetcher, "fetch">; provider: AiProvider; store: AiStore; deadlineAt?: number };
const runs = new Map<string, AbortController>();
class Deadline extends Error {}
class Cancelled extends Error {}

export async function defaultJobDeps(c: Ctx, settings?: ResearchSettings): Promise<JobDeps> {
  const s = settings ?? (await getResearchSettings(c));
  const fetcher = getFetcher({ maxRedirects: s.maxRedirects, maxBytes: s.maxResponseBytes, timeoutMs: s.fetchTimeoutMs, perDomainConcurrency: s.perDomainConcurrency, globalConcurrency: s.globalConcurrency });
  return { fetcher, provider: await getAiProvider(c), store: dbAiStore(c) };
}

const addError = async (c: Ctx, id: string, stage: string, code: string, message: string) => {
  const j = await getJobRow(c, id); const errs = [...((j.errors as JobError[]) ?? []), { at: new Date().toISOString(), stage, code, message: message.slice(0, 300) }].slice(-20);
  await c.db.update(researchJobs).set({ errors: errs, updatedAt: new Date() }).where(own(c, id));
};
const touch = (c: Ctx, id: string, patch: Partial<typeof researchJobs.$inferInsert>) => c.db.update(researchJobs).set({ ...patch, heartbeatAt: new Date(), updatedAt: new Date() }).where(own(c, id));
const bump = async (c: Ctx, id: string, d: Partial<Record<keyof Counters, number>>) => {
  const j = await getJobRow(c, id); const cur = { ...emptyCounters(), ...(j.counters as Counters) } as Counters;
  for (const [k, v] of Object.entries(d)) { if (k === "costUsd") cur.costUsd = cur.costUsd === null || v === undefined ? null : cur.costUsd + (v as number); else (cur as unknown as Record<string, number>)[k] += v as number; }
  await c.db.update(researchJobs).set({ counters: cur, updatedAt: new Date() }).where(own(c, id));
};

/** Runs (or resumes) a job. Idempotent per stage: re-running a job never re-fetches stored sources, re-extracts sources that already have findings, or duplicates intelligence. */
export async function runJob(c: Ctx, jobId: string, deps: JobDeps): Promise<JobRow> {
  const job = await getJobRow(c, jobId);
  if (!isActive(job.status)) return job;
  if (runs.has(jobId)) return job;                        // already running in this process
  const ac = new AbortController(); runs.set(jobId, ac);
  const checkpoint = async () => {
    if (ac.signal.aborted) throw new Cancelled();
    const [f] = await c.db.select({ x: researchJobs.cancelRequested }).from(researchJobs).where(own(c, jobId)); if (f?.x) throw new Cancelled();
    if (deps.deadlineAt && Date.now() > deps.deadlineAt) throw new Deadline();
  };
  try {
    await touch(c, jobId, { status: "planning", stage: "planning", startedAt: job.startedAt ?? new Date(), attempt: job.attempt + 1 });
    await pipeline(c, jobId, deps, ac.signal, checkpoint);
  } catch (e) {
    if (e instanceof Cancelled) await finish(c, jobId, "cancelled", { note: "Cancelled by user. Evidence collected so far was kept." });
    else if (e instanceof Deadline) await touch(c, jobId, { status: "queued" });          // resumable slice for the worker
    else if (e instanceof AiError && e.code === "cancelled") await finish(c, jobId, "cancelled", { note: "Cancelled." });
    else { const msg = e instanceof Error ? e.message : "Unexpected error"; await addError(c, jobId, (await getJobRow(c, jobId)).stage, e instanceof AiError ? e.code : isDomainError(e) ? e.code : "internal", msg); await finish(c, jobId, "failed", { note: msg }); }
  } finally { runs.delete(jobId); }
  return getJobRow(c, jobId);
}

async function finish(c: Ctx, jobId: string, status: "completed" | "partial" | "failed" | "cancelled" | "cache_hit", result: Record<string, unknown>) {
  const j = await getJobRow(c, jobId);
  await touch(c, jobId, { status, stage: "done", finishedAt: new Date(), result: { ...((j.result as object) ?? {}), ...result } });
  const t = status === "completed" || status === "cache_hit" ? "research.completed" : status === "cancelled" ? "research.cancelled" : "research.failed";
  await logEvent(c.db, c, { entityType: "company", entityId: j.companyId, companyId: j.companyId, type: t, summary: `Research ${status.replace("_", " ")} (${j.mode})`, meta: { jobId, status, ...(j.counters as object) } });
}

async function pipeline(c: Ctx, jobId: string, deps: JobDeps, signal: AbortSignal, checkpoint: () => Promise<void>) {
  const job = await getJobRow(c, jobId);
  const settings = await getResearchSettings(c); const budget = job.budget as Budget; const config = job.config as JobConfig; const simulated = deps.provider.simulated;
  const co = await companyRow(c, job.companyId);
  const pr = job.prospectId ? (await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, job.prospectId))))[0] ?? null : null;
  const eff = await resolveEffective(c, { companyId: co.id, prospectId: pr?.id ?? null, scopes: ["research"] });
  if (eff.resolution.status === "blocked") throw new DomainError("conflict", `Blocked by conflicting mandatory instructions: ${eff.resolution.blockingReasons[0] ?? ""}`);
  const mode = job.mode as ResearchMode;

  /* ---- PLAN ---- */
  await checkpoint();
  const plan = await buildPlan(c, { co, pr, settings, config, mode, eff, simulated });
  await touch(c, jobId, { plan });
  const prospectIdentity = !!(pr && pr.displayName);
  const prospectNeedsWork = !!pr;                                     // a prospect run always (re)analyses for that person
  if (!plan.justified && !prospectNeedsWork && mode !== "refresh") { await finish(c, jobId, "cache_hit", { reusedOnly: true, reasons: plan.reasons, note: "Existing research is still fresh; nothing new was collected." }); return; }

  /* ---- FETCH ---- */
  await touch(c, jobId, { status: "fetching", stage: "fetching" });
  const known = new Set((await c.db.select({ u: jobSources.canonicalUrl }).from(jobSources).where(eq(jobSources.jobId, jobId))).map((r) => r.u));   // resume: skip what this job already did
  const collected = new Map<string, SourceRow>();
  const prior = await c.db.select().from(jobSources).where(and(eq(jobSources.jobId, jobId), inArray(jobSources.status, ["ok", "reused"])));
  for (const p of prior) if (p.sourceId) { const [s] = await c.db.select().from(researchSources).where(eq(researchSources.id, p.sourceId)); if (s) collected.set(s.canonicalUrl, s); }
  let attempts = ((await getJobRow(c, jobId)).counters as Counters).fetchAttempts ?? 0;
  const pagesUsed = () => collected.size;
  const record = async (url: string, canon: string, category: SourceCategory, status: string, extra: { sourceId?: string; error?: string; httpStatus?: number }) => {
    await c.db.insert(jobSources).values({ workspaceId: c.ws, jobId, sourceId: extra.sourceId ?? null, url, canonicalUrl: canon, category, status, error: extra.error ?? null, httpStatus: extra.httpStatus ?? null }).onConflictDoNothing();
    known.add(canon);
  };
  const doFetch = async (url: string, category: SourceCategory, origin: "fetched" | "user_url"): Promise<SourceRow | null> => {
    await checkpoint();
    const canon = canonicalizeUrl(url);
    if (known.has(canon)) return collected.get(canon) ?? null;
    if (attempts >= budget.maxFetchAttempts) { await record(url, canon, category, "skipped", { error: "fetch attempt budget reached" }); await bump(c, jobId, { sourcesAttempted: 0 }); return null; }
    attempts++; await bump(c, jobId, { fetchAttempts: 1, sourcesAttempted: 1 });
    const r: FetchResult = await deps.fetcher.fetch(url, { signal });
    if (!r.ok) { await record(url, canon, category, r.reason === "blocked_url" || r.reason === "blocked_ip" || r.reason === "robots" ? "blocked" : "failed", { error: `${r.reason}: ${r.message}`, httpStatus: r.status }); await bump(c, jobId, { sourcesFailed: 1 }); return null; }
    const st = await storeFetched(c, co.id, r, { category, maxChars: budget.maxCharsPerSource, origin });
    if (st.source.excluded) { await record(url, canon, category, "skipped", { sourceId: st.source.id, error: "source is excluded by the user" }); return null; }
    await record(r.finalUrl, canon, category, "ok", { sourceId: st.source.id, httpStatus: r.status }); collected.set(canon, st.source); await bump(c, jobId, { sourcesRetrieved: 1 });
    pageCache.set(st.source.id, st.page);
    return st.source;
  };
  const pageCache = new Map<string, { links: { url: string; text: string }[] }>();

  // reuse + homepage + user urls
  for (const step of plan.steps) {
    if (step.kind === "reuse" && step.sourceId) { const [s] = await c.db.select().from(researchSources).where(eq(researchSources.id, step.sourceId)); if (s && !s.excluded) { const canon = s.canonicalUrl; if (!known.has(canon)) { await record(s.url, canon, step.category, "reused", { sourceId: s.id }); await bump(c, jobId, { sourcesReused: 1 }); } collected.set(canon, s); } }
    else if (step.kind === "fetch" && step.url && pagesUsed() < budget.maxPages) await doFetch(step.url, step.category, step.category === "user_url" ? "user_url" : "fetched");
  }
  // fresh stored first-party pages of wanted categories count as already collected (reuse) BEFORE discovery, so they are not fetched again
  const existingUsable = await c.db.select().from(researchSources).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.companyId, co.id), eq(researchSources.isCurrent, true), eq(researchSources.excluded, false), eq(researchSources.status, "ok")));
  const freshEnough = (s: SourceRow) => !!s.fetchedAt && (Date.now() - s.fetchedAt.getTime()) / 86400000 <= (s.category === "press" || s.category === "blog" ? settings.freshnessDays.signals : settings.freshnessDays.company);
  if (mode !== "refresh") for (const s of existingUsable) if (plan.wantedCategories.includes(s.category as SourceCategory) && pagesUsed() < budget.maxPages && !collected.has(s.canonicalUrl) && s.firstParty && freshEnough(s)) { collected.set(s.canonicalUrl, s); if (!known.has(s.canonicalUrl)) { await record(s.url, s.canonicalUrl, s.category as SourceCategory, "reused", { sourceId: s.id }); await bump(c, jobId, { sourcesReused: 1 }); } }
  // discover first-party links from the homepage (stored copy or fresh)
  const home = homepageUrl({ name: co.name, domain: co.domain, website: co.website });
  const homeSrc = home ? collected.get(canonicalizeUrl(home)) : undefined;
  if (homeSrc && pagesUsed() < budget.maxPages) {
    // links are stored with the page, so discovery also works when the homepage itself is reused from storage
    const links = pageCache.get(homeSrc.id)?.links ?? ((homeSrc.links as { url: string; text: string }[]) ?? []);
    const wanted = plan.wantedCategories.filter((cat) => cat !== "homepage");
    const picks = pickLinks(links, { siteHost: new URL(homeSrc.url).hostname, wanted, remaining: budget.maxPages - pagesUsed(), exclude: new Set([...known, ...collected.keys()]) });
    for (const p of picks) { if (pagesUsed() >= budget.maxPages) break; await doFetch(p.url, p.category, "fetched"); }
  }
  // optional grounded discovery: ONE extra call; results are only URLs, fetched + verified through the normal pipeline (cached per company for 7 days)
  if (settings.groundedDiscovery && !simulated && deps.provider.ground && pagesUsed() < budget.maxPages && !signal?.aborted) {
    try {
      const gkey = `ground:${co.id}:${Math.floor(Date.now() / (7 * 86400000))}:${deps.provider.id}`; const [hit] = await c.db.select().from(apiCache).where(and(eq(apiCache.key, gkey), eq(apiCache.workspaceId, c.ws)));
      let urls = (hit?.value as { url: string }[] | undefined)?.map((x) => x.url);
      if (!urls) {
        const g = await deps.provider.ground({ query: `Find public web pages from the last 12 months about the firm "${co.name}"${co.domain ? ` (${co.domain})` : ""}: news and press (acquisitions, mergers, new offices, leadership changes, awards, rankings, new service lines), and articles, talks or interviews by or about ${pr?.displayName ? `"${pr.displayName}"` : "its leaders"}. Prefer the firm's own news pages and reputable trade press. Only list pages that exist.`, model: (await getProviderChoice(c)).model ?? deps.provider.defaultModel, timeoutMs: settings.aiTimeoutMs, signal });
        urls = g.urls.map((x) => x.url).slice(0, 6); await bump(c, jobId, { aiCalls: 1, inputTokens: g.inputTokens, outputTokens: g.outputTokens });
        await c.db.insert(apiCache).values({ key: gkey, workspaceId: c.ws, value: urls.map((u) => ({ url: u })), expiresAt: new Date(Date.now() + 7 * 86400000) }).onConflictDoNothing();
      }
      for (const u of urls) { if (pagesUsed() >= budget.maxPages) break; await doFetch(u, "other", "fetched"); }
    } catch (e) { await addError(c, jobId, "fetching", "grounding", e instanceof Error ? e.message : "grounded discovery failed"); }   // optional step: never fails the run
  }
  /* ---- EXTRACT ---- */
  await checkpoint(); await touch(c, jobId, { status: "extracting", stage: "extracting" });
  const pastedSources = existingUsable.filter((s) => s.origin === "pasted" || s.origin === "user_url");
  for (const s of pastedSources) collected.set(s.canonicalUrl, s);
  const all = [...collected.values()].filter((s) => !s.excluded);
  const jobNow = await getJobRow(c, jobId);
  if (!all.length && !(await anyEvidence(c, co.id))) {
    await addError(c, jobId, "fetching", "no_sources", "No source could be retrieved and no stored or pasted evidence exists.");
    await finish(c, jobId, "failed", { note: "No usable sources. Check the website, add a URL, or paste evidence.", reasons: plan.reasons }); return;
  }
  const extractedIds = new Set((await c.db.select({ s: researchFindings.sourceId }).from(researchFindings).where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, co.id), eq(researchFindings.simulated, simulated), sql`${researchFindings.promptVersion} = ${PROMPT_VERSIONS.extract}`))).map((r) => r.s).filter(Boolean) as string[]);
  const toExtract = all.filter((s) => !extractedIds.has(s.id));
  const areas: Area[] = [...new Set<Area>([...plan.areasToResearch, ...(pr ? (["prospect"] as Area[]) : [])])].length ? ([...new Set<Area>([...(plan.areasToResearch.length ? plan.areasToResearch : (["company"] as Area[])), ...(pr ? (["prospect"] as Area[]) : [])])]) : ["company"];
  let aiCalls = ((jobNow.counters as Counters).aiCalls ?? 0); let extractionFailed = false;
  const srcCtx = new Map<string, SourceCtx>(all.map((s) => [s.id, { id: s.id, companyId: s.companyId, url: s.url, host: s.domain, text: s.text, category: s.category, firstParty: s.firstParty, userSupplied: s.userSupplied, injectionSuspected: s.injectionSuspected, publishedAt: s.publishedAt }]));
  const jobCtx: JobCtx = { companyId: co.id, companyName: co.name, companyDomain: co.domain, prospect: prospectIdentity ? { name: pr!.displayName } : null };
  const alreadyExtracted = (await c.db.select({ n: sql<number>`count(*)::int` }).from(researchFindings).where(eq(researchFindings.jobId, jobId)))[0].n > 0;   // resume guard
  if (toExtract.length && !alreadyExtracted && aiCalls < budget.maxAiCalls) {
    const ex = toExtract.slice(0, Math.max(1, budget.maxPages + 2));
    const pp = extractPrompts({ instructionsText: eff.resolution.compiledText, company: { name: co.name, domain: co.domain }, prospect: pr && prospectIdentity ? { name: pr.displayName, title: pr.designation } : null, topics: config.topics, areas, maxClaims: 40,
      sources: ex.map((s) => ({ id: s.id, url: s.url, title: s.title ?? "", category: s.category, publishedAt: s.publishedAt, text: s.text.slice(0, budget.maxCharsPerSource) })) });
    try {
      const r = await runStructured({ agent: "research.extract", ...pp, schema: ExtractionSchema, maxOutputTokens: settings.maxOutputTokens, timeoutMs: settings.aiTimeoutMs, cacheSalt: ex.map((s) => s.contentHash).sort().join("|") + "|" + areas.join(",") + "|" + config.topics.join(","), forceRefresh: false }, deps.provider, { store: deps.store, signal });
      aiCalls += r.cached ? 0 : 1;
      await bump(c, jobId, { aiCalls: r.cached ? 0 : 1, aiCacheHits: r.cached ? 1 : 0, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, costUsd: r.usage.costUsd === null ? (undefined as never) : r.usage.costUsd });
      if (r.usage.costUsd === null) { const j = await getJobRow(c, jobId); await c.db.update(researchJobs).set({ counters: { ...(j.counters as Counters), costUsd: null } }).where(own(c, jobId)); }
      /* ---- VERIFY ---- */
      await checkpoint(); await touch(c, jobId, { status: "verifying", stage: "verifying" });
      const verified = verifyClaims(r.data.claims, srcCtx, jobCtx);
      const existingClaims = await c.db.select({ s: researchFindings.sourceId, claim: researchFindings.claim }).from(researchFindings).where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, co.id), eq(researchFindings.simulated, simulated)));
      const seen = new Set(existingClaims.map((x) => `${x.s}|${normalizeForMatch(x.claim)}`));
      let acc = 0, fl = 0, rj = 0;
      for (const v of verified) {
        const key = `${v.claim.sourceId}|${normalizeForMatch(v.claim.claim)}`; if (seen.has(key)) continue; seen.add(key);
        const dbSource = all.find((x) => x.id === v.claim.sourceId);
        await c.db.insert(researchFindings).values({
          workspaceId: c.ws, jobId, companyId: co.id, prospectId: v.claim.scope === "prospect" ? pr?.id ?? null : null, sourceId: dbSource ? dbSource.id : null, scope: v.claim.scope, area: areaOf(v.claim.category), category: v.claim.category, claim: v.claim.claim, excerpt: v.claim.excerpt.slice(0, 700),
          evidenceClass: v.evidenceClass, confidence: v.confidence, relevance: Math.round(v.claim.relevance), status: v.status, reasons: v.reasons, publicationDate: v.publicationDate, promptVersion: PROMPT_VERSIONS.extract, provider: deps.provider.id, model: r.model, simulated, field: CATEGORY_FIELD[v.claim.category] ?? null,
        });
        if (v.status === "accepted") acc++; else if (v.status === "flagged") fl++; else rj++;
      }
      await bump(c, jobId, { findingsAccepted: acc, findingsFlagged: fl, findingsRejected: rj });
      await markConflicts(c, co.id, simulated); if (!simulated) await mirrorFacts(c, jobId, co.id, pr?.id ?? null);
    } catch (e) { if (e instanceof Cancelled || e instanceof Deadline || (e instanceof AiError && e.code === "cancelled")) throw e; extractionFailed = true; await addError(c, jobId, "extracting", e instanceof AiError ? e.code : "internal", e instanceof Error ? e.message : "Extraction failed"); }
  }

  /* ---- ANALYSE ---- */
  await checkpoint(); await touch(c, jobId, { status: "analysing", stage: "analysing" });
  let analysisFailed = false; let dropped: unknown[] = []; let oppCount = 0;
  const accepted = await acceptedFindings(c, co.id, pr?.id ?? null, simulated);
  const haveItems = (await c.db.select({ n: sql<number>`count(*)::int` }).from(intelligenceItems).where(eq(intelligenceItems.jobId, jobId)))[0].n > 0;
  if (accepted.length && !haveItems) {
    const refs = new Map<string, FindingRef>(accepted.map((f) => [f.id, { id: f.id, scope: f.scope as "company" | "prospect", category: f.category, claim: f.claim, excerpt: f.excerpt, confidence: f.confidence as "low", verification: f.verification, relevance: f.relevance, publicationDate: f.publicationDate, firstParty: f.firstParty }]));
    const keys = new Set(eff.resolution.filledFields.map((f) => f.key)); const discoveryConfigured = keys.has("discovery.objectives") || keys.has("discovery.questions") || keys.has("discovery.hypotheses");
    const kw = [...new Set(eff.resolution.filledFields.filter((f) => f.key.startsWith("discovery.")).flatMap((f) => f.value.toLowerCase().match(/[a-z]{5,}/g) ?? []))].slice(0, 30);
    {
      const ap = analysePrompts({ instructionsText: eff.resolution.compiledText, company: { name: co.name, domain: co.domain }, prospect: pr && prospectIdentity ? { name: pr.displayName, title: pr.designation } : null, discoveryConfigured, findings: accepted.slice(0, 40).map((f) => ({ id: f.id, scope: f.scope, category: f.category, claim: f.claim, excerpt: f.excerpt.slice(0, 300), confidence: f.confidence, publicationDate: f.publicationDate })) });
      try {
        const r = await runStructured({ agent: "research.analyse", ...ap, schema: AnalysisSchema, maxOutputTokens: settings.maxOutputTokens, timeoutMs: settings.aiTimeoutMs, cacheSalt: accepted.map((f) => f.id).sort().join("|") + (pr?.id ?? ""), forceRefresh: false }, deps.provider, { store: deps.store, signal });
        await bump(c, jobId, { aiCalls: r.cached ? 0 : 1, aiCacheHits: r.cached ? 1 : 0, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, costUsd: r.usage.costUsd ?? 0 });
        const v = validateAnalysis(r.data, refs, { prospectIdentity, discoveryConfigured, discoveryKeywords: kw }); dropped = v.dropped; oppCount = v.opportunities.length;
        // supersede earlier active items of the same kind of provenance (real never replaces simulated and vice versa)
        await c.db.update(intelligenceItems).set({ status: "superseded", updatedAt: new Date() }).where(and(eq(intelligenceItems.workspaceId, c.ws), eq(intelligenceItems.companyId, co.id), eq(intelligenceItems.simulated, simulated), eq(intelligenceItems.status, "active"), pr ? eq(intelligenceItems.prospectId, pr.id) : isNull(intelligenceItems.prospectId)));
        const base = { workspaceId: c.ws, jobId, companyId: co.id, prospectId: pr?.id ?? null, simulated, promptVersion: PROMPT_VERSIONS.analyse, provider: deps.provider.id, model: r.model };
        const rows = [
          ...v.hypotheses.map((h) => ({ ...base, kind: "hypothesis", payload: h, evidenceFindingIds: h.evidenceFindingIds, confidence: h.confidence, score: null as number | null })),
          ...v.opportunities.map((o) => ({ ...base, kind: "opportunity", payload: o, evidenceFindingIds: o.evidenceFindingIds, confidence: null as string | null, score: o.score })),
          ...v.questions.map((q) => ({ ...base, kind: "question", payload: q, evidenceFindingIds: q.evidenceFindingIds, confidence: null as string | null, score: null as number | null })),
          ...v.avoidTopics.map((t) => ({ ...base, kind: "avoid_topic", payload: t, evidenceFindingIds: [] as string[], confidence: null as string | null, score: null as number | null })),
        ];
        if (rows.length) await c.db.insert(intelligenceItems).values(rows);
        await bump(c, jobId, { hypotheses: v.hypotheses.length, opportunities: v.opportunities.length, questions: v.questions.length });
      } catch (e) { if (e instanceof Cancelled || e instanceof Deadline || (e instanceof AiError && e.code === "cancelled")) throw e; analysisFailed = true; await addError(c, jobId, "analysing", e instanceof AiError ? e.code : "internal", e instanceof Error ? e.message : "Analysis failed"); }
    }
  }

  /* ---- QUALITY + COMPLETE ---- */
  const srcRows = await c.db.select().from(jobSources).where(eq(jobSources.jobId, jobId));
  const findingsAll = await c.db.select({ sourceId: researchFindings.sourceId, status: researchFindings.status, area: researchFindings.area, confidence: researchFindings.confidence, publicationDate: researchFindings.publicationDate, conflict: researchFindings.conflictGroup }).from(researchFindings).where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, co.id), eq(researchFindings.simulated, simulated)));
  const quality = assessQuality({ sources: all.map((s) => ({ id: s.id, category: s.category, ok: true, firstParty: s.firstParty, userSupplied: s.userSupplied, fetchedAt: s.fetchedAt })), findings: findingsAll.map((f) => ({ sourceId: f.sourceId ?? "", status: f.status, area: f.area, confidence: f.confidence, publicationDate: f.publicationDate, conflicting: !!f.conflict })), requestedAreas: areas.filter((a) => a !== "prospect"), prospect: pr ? { hasName: prospectIdentity } : null, opportunities: oppCount });
  const failedSources = srcRows.filter((s) => s.status === "failed" || s.status === "blocked").length;
  const status = failedSources > 0 || extractionFailed || analysisFailed ? "partial" : "completed";
  await finish(c, jobId, status, { quality, dropped, simulated, reasons: plan.reasons, failedSources, note: status === "partial" ? "Some sources or steps failed; everything collected successfully was kept." : undefined });
}

async function anyEvidence(c: Ctx, companyId: string) { return (await c.db.select({ n: sql<number>`count(*)::int` }).from(researchFindings).where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, companyId))))[0].n > 0; }

/** Accepted, non-rejected findings visible to this run: company-level plus THIS prospect's, from non-excluded sources, same provenance (real vs simulated) only. */
export async function acceptedFindings(c: Ctx, companyId: string, prospectId: string | null, simulated: boolean) {
  const rows = await c.db.select({ f: researchFindings, srcExcluded: researchSources.excluded, firstParty: researchSources.firstParty }).from(researchFindings).leftJoin(researchSources, eq(researchSources.id, researchFindings.sourceId))
    .where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, companyId), eq(researchFindings.status, "accepted"), ne(researchFindings.verification, "rejected"), eq(researchFindings.simulated, simulated), prospectId ? or(isNull(researchFindings.prospectId), eq(researchFindings.prospectId, prospectId)) : isNull(researchFindings.prospectId)))
    .orderBy(desc(researchFindings.relevance)).limit(60);
  return rows.filter((r) => !r.srcExcluded).map((r) => ({ ...r.f, firstParty: !!r.firstParty }));
}

/** Singleton categories (industry, business model …) with materially different accepted claims from different sources share a conflict group. Nothing is deleted or auto-resolved. */
export async function markConflicts(c: Ctx, companyId: string, simulated: boolean) {
  const rows = await c.db.select().from(researchFindings).where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, companyId), eq(researchFindings.status, "accepted"), ne(researchFindings.verification, "rejected"), eq(researchFindings.simulated, simulated)));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) if (SINGLETON.has(r.category)) groups.set(`${r.scope}:${r.category}`, [...(groups.get(`${r.scope}:${r.category}`) ?? []), r]);
  for (const [g, list] of groups) {
    const distinct = new Set(list.map((r) => normalizeForMatch(r.claim)));
    const differing = distinct.size > 1 && new Set(list.map((r) => r.sourceId)).size > 1;
    if (differing) await c.db.update(researchFindings).set({ conflictGroup: g, updatedAt: new Date() }).where(inArray(researchFindings.id, list.map((r) => r.id)));
  }
}

/** Mirror single-valued, non-simulated findings into the provenance store in RESEARCH mode: never supersedes user-provided, imported or verified values. */
async function mirrorFacts(c: Ctx, jobId: string, companyId: string, prospectId: string | null) {
  const rows = await c.db.select({ f: researchFindings, url: researchSources.url, origin: researchSources.origin }).from(researchFindings).leftJoin(researchSources, eq(researchSources.id, researchFindings.sourceId)).where(and(eq(researchFindings.jobId, jobId), eq(researchFindings.status, "accepted"), eq(researchFindings.simulated, false), sql`${researchFindings.field} is not null`));
  for (const r of rows) {
    const entity = r.f.scope === "prospect" ? (prospectId ? ({ type: "prospect", id: prospectId } as const) : null) : ({ type: "company", id: companyId } as const);
    if (!entity || !r.f.field) continue;
    try { await addFact(c.db, c, entity.type, entity.id, { field: r.f.field, value: r.f.claim, origin: r.origin === "pasted" ? "user_provided" : "public_source", sourceUrl: r.origin === "pasted" ? null : r.url, sourceNote: `Research run ${jobId.slice(0, 8)}`, evidenceExcerpt: r.f.excerpt, confidence: r.f.confidence as "low" }, "research"); } catch { /* provenance mirroring is best-effort */ }
  }
}

/* ------------------------------------------------------------------ lifecycle controls ------------------------------------------------------------------ */
export async function cancelJob(c: Ctx, jobId: string) {
  const j = await getJobRow(c, jobId);
  if (!isActive(j.status)) throw new DomainError("conflict", "This research run has already finished.");
  await c.db.update(researchJobs).set({ cancelRequested: true, updatedAt: new Date() }).where(own(c, jobId));
  runs.get(jobId)?.abort();
  if (j.status === "queued" && !runs.has(jobId)) await finish(c, jobId, "cancelled", { note: "Cancelled before it started." });
}
/** A retry is a NEW run linked to the old one: stored sources/findings are reused, only missing or failed work is redone. */
export async function retryJob(c: Ctx, jobId: string): Promise<{ job: JobRow; cached: boolean }> {
  const j = await getJobRow(c, jobId);
  if (isActive(j.status)) throw new DomainError("conflict", "This run is still in progress.");
  const cfg = j.config as JobConfig;
  const r = await createJob(c, { companyId: j.companyId, prospectId: j.prospectId, mode: j.mode as ResearchMode, topics: cfg.topics, userUrls: cfg.userUrls, refreshAreas: cfg.refreshAreas, force: true, maxPages: cfg.maxPages });
  await c.db.update(researchJobs).set({ parentJobId: j.id }).where(own(c, r.job.id));
  return { job: await getJobRow(c, r.job.id), cached: r.cached };
}

/** Jobs that stopped heartbeating (process died) go back to the queue; they resume from persisted state. */
export async function recoverStaleJobs(c: Ctx, olderThanMs = 5 * 60_000): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanMs);
  const rows = await c.db.update(researchJobs).set({ status: "queued", updatedAt: new Date() }).where(and(eq(researchJobs.workspaceId, c.ws), inArray(researchJobs.status, ["planning", "fetching", "extracting", "verifying", "analysing"]), sql`coalesce(${researchJobs.heartbeatAt}, ${researchJobs.updatedAt}) < ${cutoff}`)).returning({ id: researchJobs.id });
  return rows.length;
}
/** Worker entry: claims ONE queued job (FOR UPDATE SKIP LOCKED so parallel workers never take the same job) and runs a time-boxed slice. */
export async function runNextQueued(c: Ctx, deps: (c: Ctx) => Promise<JobDeps>, o: { budgetMs?: number } = {}): Promise<{ jobId: string | null; status?: string }> {
  const claimed = await c.db.transaction(async (tx) => {
    const res = (await tx.execute(sql`select id from research_jobs where workspace_id = ${c.ws} and status = 'queued' order by created_at asc limit 1 for update skip locked`)) as unknown as { id: string }[] | { rows: { id: string }[] };
    const row = (Array.isArray(res) ? res : res.rows)[0]; if (!row) return null;
    await tx.update(researchJobs).set({ status: "planning", heartbeatAt: new Date() }).where(eq(researchJobs.id, row.id));
    return row.id;
  });
  if (!claimed) return { jobId: null };
  const d = await deps(c); d.deadlineAt = Date.now() + (o.budgetMs ?? 45_000);
  const j = await runJob(c, claimed, d);
  return { jobId: claimed, status: j.status };
}
/** Local executor: fire-and-forget inside the long-lived Node server (dev / `next start`). On serverless hosts use the worker route instead. */
export function startJobInProcess(c: Ctx, jobId: string, depsFactory: (c: Ctx) => Promise<JobDeps> = defaultJobDeps): void {
  background(async () => { try { await runJob(c, jobId, await depsFactory(c)); } catch (e) { try { await addError(c, jobId, "start", "internal", e instanceof Error ? e.message : "start failed"); await finish(c, jobId, "failed", { note: e instanceof Error ? e.message : "failed to start" }); } catch { /* ignore */ } } });
}
export { normalizeCompanyName, wantedForMode, categorizeUrl };
