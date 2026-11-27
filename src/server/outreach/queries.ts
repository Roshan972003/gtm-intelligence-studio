import { and, desc, eq, gte, ilike, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { aiRequestLogs, companies, generationJobs, outreachDraftVersions, outreachDrafts, outreachEvents, outreachPackages, prospects, suppressionList } from "@/db/schema";
import { getOutreachSettings } from "./settings";
import type { Ctx } from "../db/context";
import { toCsv } from "@/lib/crm/csv-export";
import { buildContext, type ContextInput } from "./context";
import { DRAFT_EXPORT_COLUMNS } from "./drafts";
import { logEvent } from "../services/activity";
import { getAiProvider } from "../ai/provider";
import type { AiProvider } from "@/lib/ai/provider";
import type { AssetKind } from "@/lib/outreach/schemas";

export type LibraryFilters = { q?: string; companyId?: string; prospectId?: string; campaignId?: string; channel?: string; strategy?: string; quality?: "blocked" | "review" | "ready"; status?: string; outreachState?: string; from?: string; to?: string; instructionVersion?: number; includeArchived?: boolean; limit?: number; offset?: number };

/** Draft library rows: always workspace-scoped. Archived drafts are hidden unless asked for. */
export async function listLibrary(c: Ctx, f: LibraryFilters = {}) {
  const where: (SQL | undefined)[] = [eq(outreachDrafts.workspaceId, c.ws), f.includeArchived ? undefined : isNull(outreachDrafts.archivedAt)];
  if (f.companyId) where.push(eq(outreachDrafts.companyId, f.companyId)); if (f.prospectId) where.push(eq(outreachDrafts.prospectId, f.prospectId)); if (f.campaignId) where.push(eq(outreachDrafts.campaignId, f.campaignId)); if (f.channel) where.push(eq(outreachDrafts.channel, f.channel));
  if (f.status) where.push(eq(outreachDrafts.status, f.status)); if (f.outreachState) where.push(eq(outreachDrafts.outreachState, f.outreachState)); if (f.strategy) where.push(eq(outreachDraftVersions.strategy, f.strategy));
  if (f.quality === "blocked") where.push(eq(outreachDraftVersions.blocking, true)); if (f.quality === "ready") where.push(and(eq(outreachDraftVersions.blocking, false), eq(outreachDrafts.status, "ready_for_approval"))); if (f.quality === "review") where.push(and(eq(outreachDraftVersions.blocking, false), or(eq(outreachDrafts.status, "requires_review"), eq(outreachDrafts.status, "manually_edited"))));
  if (f.from) where.push(gte(outreachDrafts.createdAt, new Date(f.from))); if (f.to) where.push(lte(outreachDrafts.createdAt, new Date(`${f.to}T23:59:59.999Z`)));
  if (f.instructionVersion) where.push(sql`(${outreachDraftVersions.instructionRef}->>'versionNumber')::int = ${f.instructionVersion}`);
  if (f.q?.trim()) { const q = `%${f.q.trim().replace(/[%_\\]/g, "\\$&")}%`; where.push(or(ilike(outreachDraftVersions.subject, q), ilike(outreachDraftVersions.body, q), ilike(prospects.displayName, q), ilike(companies.name, q))); }
  const rows = await c.db.select({ d: outreachDrafts, v: outreachDraftVersions, prospectName: prospects.displayName, companyName: companies.name }).from(outreachDrafts)
    .innerJoin(outreachDraftVersions, eq(outreachDraftVersions.id, outreachDrafts.currentVersionId)).innerJoin(prospects, eq(prospects.id, outreachDrafts.prospectId)).leftJoin(companies, eq(companies.id, outreachDrafts.companyId))
    .where(and(...where)).orderBy(desc(outreachDrafts.createdAt)).limit(Math.min(f.limit ?? 50, 200)).offset(f.offset ?? 0);
  return rows.map((r) => ({ ...r.d, current: { id: r.v.id, number: r.v.number, subject: r.v.subject, body: r.v.body, score: r.v.score, blocking: r.v.blocking, strategy: r.v.strategy, wordCount: r.v.wordCount, source: r.v.source, instructionVersion: (r.v.instructionRef as { versionNumber?: number } | null)?.versionNumber ?? null }, prospectName: r.prospectName, companyName: r.companyName }));
}
export type LibraryRow = Awaited<ReturnType<typeof listLibrary>>[number];

/** CSV export of selected drafts (workspace-scoped, formula-injection-safe). Exporting is logged and is NOT sending. */
export async function exportDraftsCsv(c: Ctx, ids: string[]): Promise<string> {
  const rows = (await listLibrary(c, { includeArchived: true, limit: 200 })).filter((r) => ids.includes(r.id));
  await logEvent(c.db, c, { entityType: "workspace", entityId: null, type: "outreach.exported", summary: `Exported ${rows.length} draft(s) (export is not sending)`, meta: { count: rows.length } });
  return toCsv(DRAFT_EXPORT_COLUMNS, rows.map((r) => ({ prospect: r.prospectName, company: r.companyName, channel: r.channel, kind: r.kind, status: r.status, outreachState: r.outreachState, subject: r.current.subject, body: r.current.body, score: r.current.score, strategy: r.current.strategy, simulated: r.simulated ? "yes" : "no", created: r.createdAt.toISOString() })));
}

/** Everything the Outreach Studio left panel needs for one prospect (also the readiness preview). Makes no AI call. */
export async function studioContext(c: Ctx, o: { prospectId: string; kinds?: AssetKind[]; campaignId?: string | null; senderId?: string | null; temporaryInstructions?: string | null; primaryQuestion?: string | null; useDraftInstructions?: boolean; strategy?: string | null; provider?: AiProvider }) {
  let provider: AiProvider | undefined = o.provider; let providerError: string | null = null; if (!provider) { try { provider = await getAiProvider(c); } catch (e) { providerError = e instanceof Error ? e.message : "AI provider unavailable"; } }
  const input: ContextInput = { prospectId: o.prospectId, kinds: o.kinds?.length ? o.kinds : ["email"], campaignId: o.campaignId, senderId: o.senderId, temporaryInstructions: o.temporaryInstructions, primaryQuestion: o.primaryQuestion, useDraftInstructions: o.useDraftInstructions, strategy: (o.strategy as never) ?? "auto", provider: provider ?? { id: "none", defaultModel: "", simulated: true } };
  const x = await buildContext(c, input); const res = x.effective.resolution;
  return {
    provider: provider ? { id: provider.id, model: provider.defaultModel, simulated: provider.simulated } : null, providerError,
    prospect: { id: x.prospect.id, displayName: x.prospect.displayName, firstName: x.prospect.firstName, designation: x.prospect.designation, department: x.prospect.department, seniority: x.prospect.seniority, companyId: x.prospect.companyId, hasEmail: !!x.prospect.emailNormalized, hasLinkedin: !!x.prospect.linkedinCanonical, status: x.prospect.engagementStatus, archived: !!x.prospect.archivedAt },
    company: x.company ? { id: x.company.id, name: x.company.name, industry: x.company.industry, domain: x.company.domain } : null,
    sender: x.sender ? { id: x.sender.id, label: x.sender.label, name: x.sender.name, designation: x.sender.designation, organisation: x.sender.organisation } : null, signature: x.signature,
    readiness: x.readiness, evidence: x.allow.items.map((e) => ({ id: e.id, ref: e.ref, scope: e.scope, category: e.category, claim: e.claim, excerpt: e.excerpt, tier: e.tier, confidence: e.confidence, sourceUrl: e.sourceUrl, sourceTitle: e.sourceTitle, simulated: e.simulated })), excluded: x.allow.excluded.slice(0, 20),
    opportunities: x.opportunities, hypotheses: x.hypotheses, questions: x.questions.slice(0, 8), primaryQuestion: x.primaryQuestion?.text ?? null, strategies: x.strategies.filter((s) => s.eligible).slice(0, 6), strategiesExcluded: x.strategies.filter((s) => !s.eligible).map((s) => ({ strategy: s.strategy, reason: s.excludedReason })),
    objectives: x.objectives, exploratory: x.exploratory, history: x.history, rules: { mandatory: x.rules.mandatoryQuotes, avoid: x.rules.avoid, maxWords: (await getOutreachSettings(c)).maxEmailWords },
    instructions: { mode: x.instructionMode, version: x.effective.published ? { number: x.effective.published.number, publishedAt: x.effective.published.publishedAt, contentHash: x.effective.published.contentHash } : null, status: res.status, blockingReasons: res.blockingReasons, included: res.included.map((d) => ({ id: d.block.id, title: d.block.title, scope: d.block.scope, classification: d.block.classification, origin: d.origin, rank: d.rank })), fieldCount: res.filledFields.length, unchecked: x.rules.unchecked, temporary: x.temporary?.text ?? null, avoidCount: x.rules.avoid.length, mandatoryCount: x.rules.mandatoryQuotes.length },
  };
}
export type StudioContext = Awaited<ReturnType<typeof studioContext>>;

/** Prospect 360 Outreach tab: every draft with its state, plus manual events. Real data only. */
export async function prospectOutreach(c: Ctx, prospectId: string) {
  const drafts = (await listLibrary(c, { prospectId, includeArchived: true, limit: 100 }));
  const events = await c.db.select().from(outreachEvents).where(and(eq(outreachEvents.workspaceId, c.ws), eq(outreachEvents.prospectId, prospectId))).orderBy(desc(outreachEvents.occurredAt)).limit(50);
  const pkgs = await c.db.select({ id: outreachPackages.id, strategy: outreachPackages.strategy, createdAt: outreachPackages.createdAt, simulated: outreachPackages.simulated, exploratory: outreachPackages.exploratory, instructionRef: outreachPackages.instructionRef, counters: outreachPackages.counters }).from(outreachPackages).where(and(eq(outreachPackages.workspaceId, c.ws), eq(outreachPackages.prospectId, prospectId))).orderBy(desc(outreachPackages.createdAt)).limit(10);
  return { drafts, events, packages: pkgs };
}

/** Company 360: aggregates computed from the associated prospects' real drafts/events – no invented sending or response metrics. */
export async function companyOutreach(c: Ctx, companyId: string) {
  const drafts = await listLibrary(c, { companyId, includeArchived: false, limit: 200 });
  const sent = await c.db.select({ n: sql<number>`count(*)::int` }).from(outreachEvents).innerJoin(prospects, eq(prospects.id, outreachEvents.prospectId)).where(and(eq(outreachEvents.workspaceId, c.ws), eq(prospects.companyId, companyId), eq(outreachEvents.type, "manually_sent")));
  const real = drafts.filter((d) => !d.simulated);
  return { total: drafts.length, simulated: drafts.length - real.length, prospectsWithDrafts: new Set(drafts.map((d) => d.prospectId)).size, byStatus: Object.fromEntries([...new Set(drafts.map((d) => d.status))].map((s) => [s, drafts.filter((d) => d.status === s).length])), approved: drafts.filter((d) => d.status === "approved").length, manuallySent: sent[0].n, recent: drafts.slice(0, 5) };
}

/** Overview metrics from persisted data only. Simulated drafts are counted separately and excluded from the headline numbers. Reply/conversion rates are intentionally absent. */
export async function outreachStats(c: Ctx) {
  const rows = await c.db.select({ d: outreachDrafts, score: outreachDraftVersions.score, blocking: outreachDraftVersions.blocking }).from(outreachDrafts).leftJoin(outreachDraftVersions, eq(outreachDraftVersions.id, outreachDrafts.currentVersionId)).where(and(eq(outreachDrafts.workspaceId, c.ws), isNull(outreachDrafts.archivedAt)));
  const real = rows.filter((r) => !r.d.simulated); const n = (f: (r: (typeof rows)[number]) => boolean) => real.filter(f).length;
  const scores = real.map((r) => r.score).filter((s): s is number => typeof s === "number");
  const sent = (await c.db.select({ n: sql<number>`count(*)::int`, sim: sql<number>`count(*) filter (where ${outreachDrafts.simulated})::int` }).from(outreachEvents).leftJoin(outreachDrafts, eq(outreachDrafts.id, outreachEvents.draftId)).where(and(eq(outreachEvents.workspaceId, c.ws), eq(outreachEvents.type, "manually_sent"))))[0];
  const ai = (await c.db.select({ calls: sql<number>`count(*) filter (where ${aiRequestLogs.agent} like 'outreach.%' and ${aiRequestLogs.cached} = false and ${aiRequestLogs.ok})::int`, cached: sql<number>`count(*) filter (where ${aiRequestLogs.agent} like 'outreach.%' and ${aiRequestLogs.cached})::int` }).from(aiRequestLogs).where(eq(aiRequestLogs.workspaceId, c.ws)))[0];
  const withDrafts = new Set(rows.map((r) => r.d.prospectId));
  const ready = await c.db.select({ id: prospects.id }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), isNull(prospects.archivedAt), isNull(prospects.mergedIntoId), or(sql`${prospects.emailNormalized} is not null`, sql`${prospects.linkedinCanonical} is not null`), sql`not exists (select 1 from ${suppressionList} s where s.workspace_id = ${prospects.workspaceId} and s.lifted_at is null and s.prospect_id = ${prospects.id})`));
  const recent = await c.db.select({ id: outreachDrafts.id, kind: outreachDrafts.kind, status: outreachDrafts.status, createdAt: outreachDrafts.createdAt, simulated: outreachDrafts.simulated, prospectName: prospects.displayName }).from(outreachDrafts).innerJoin(prospects, eq(prospects.id, outreachDrafts.prospectId)).where(eq(outreachDrafts.workspaceId, c.ws)).orderBy(desc(outreachDrafts.createdAt)).limit(6);
  const jobs = await c.db.select({ n: sql<number>`count(*) filter (where ${generationJobs.status} in ('queued','preparing','generating','evaluating','refining'))::int` }).from(generationJobs).where(eq(generationJobs.workspaceId, c.ws));
  return {
    readyForGeneration: ready.filter((p) => !withDrafts.has(p.id)).length, prospectsWithDrafts: new Set(real.map((r) => r.d.prospectId)).size,
    emails: n((r) => r.d.channel === "email"), linkedin: n((r) => r.d.channel === "linkedin"), requireReview: n((r) => ["requires_review", "manually_edited", "ready_for_approval"].includes(r.d.status)), qualityBlocked: n((r) => r.d.status === "quality_blocked"), approved: n((r) => r.d.status === "approved"), manuallySent: sent.n - sent.sim,
    avgScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null, scoreSample: scores.length, simulatedDrafts: rows.length - real.length, aiCalls: ai.calls, cacheHits: ai.cached, recent, activeJobs: jobs[0].n,
  };
}
