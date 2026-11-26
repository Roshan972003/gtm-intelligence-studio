import { and, desc, eq, isNull, ne, or, sql } from "drizzle-orm";
import { companies, intelligenceItems, jobSources, prospects, researchFindings, researchJobs, researchSources } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { getJobRow, ACTIVE_STATUSES, type Counters } from "./jobs";
import { getResearchSettings } from "./settings";
import { AREAS, type Area } from "@/lib/research/schemas";
import type { Quality } from "@/lib/research/rank";

export async function listJobs(c: Ctx, o: { limit?: number; companyId?: string } = {}) {
  return c.db.select({ j: researchJobs, companyName: companies.name, prospectName: prospects.displayName }).from(researchJobs).innerJoin(companies, eq(companies.id, researchJobs.companyId)).leftJoin(prospects, eq(prospects.id, researchJobs.prospectId))
    .where(and(eq(researchJobs.workspaceId, c.ws), o.companyId ? eq(researchJobs.companyId, o.companyId) : undefined)).orderBy(desc(researchJobs.createdAt)).limit(o.limit ?? 50);
}
export async function getJobDetail(c: Ctx, id: string) {
  const j = await getJobRow(c, id);
  const [co] = await c.db.select({ id: companies.id, name: companies.name, domain: companies.domain }).from(companies).where(eq(companies.id, j.companyId));
  const pr = j.prospectId ? (await c.db.select({ id: prospects.id, name: prospects.displayName }).from(prospects).where(eq(prospects.id, j.prospectId)))[0] : null;
  const attempts = await c.db.select({ a: jobSources, title: researchSources.title }).from(jobSources).leftJoin(researchSources, eq(researchSources.id, jobSources.sourceId)).where(eq(jobSources.jobId, id)).orderBy(jobSources.attemptedAt);
  const f = await c.db.select({ status: researchFindings.status, n: sql<number>`count(*)::int` }).from(researchFindings).where(eq(researchFindings.jobId, id)).groupBy(researchFindings.status);
  const items = await c.db.select({ kind: intelligenceItems.kind, n: sql<number>`count(*)::int` }).from(intelligenceItems).where(eq(intelligenceItems.jobId, id)).groupBy(intelligenceItems.kind);
  return { job: j, company: co, prospect: pr, attempts, findings: Object.fromEntries(f.map((x) => [x.status, x.n])), items: Object.fromEntries(items.map((x) => [x.kind, x.n])), counters: j.counters as Counters, quality: (j.result as { quality?: Quality } | null)?.quality ?? null };
}

export type FindingView = Awaited<ReturnType<typeof companyIntelligence>>["findings"][number];

/** Everything the Research tab shows. Rejected (automatically or manually) claims are only returned when asked for. */
export async function companyIntelligence(c: Ctx, companyId: string, o: { prospectId?: string | null; includeRejected?: boolean } = {}) {
  const [co] = await c.db.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, companyId))); if (!co) throw new DomainError("not_found", "Company not found");
  const settings = await getResearchSettings(c);
  const rows = await c.db.select({ f: researchFindings, srcUrl: researchSources.url, srcTitle: researchSources.title, srcCategory: researchSources.category, srcFetchedAt: researchSources.fetchedAt, srcExcluded: researchSources.excluded, srcFirstParty: researchSources.firstParty, srcOrigin: researchSources.origin })
    .from(researchFindings).leftJoin(researchSources, eq(researchSources.id, researchFindings.sourceId))
    .where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, companyId), o.prospectId ? or(isNull(researchFindings.prospectId), eq(researchFindings.prospectId, o.prospectId)) : isNull(researchFindings.prospectId), o.includeRejected ? undefined : ne(researchFindings.status, "rejected"), o.includeRejected ? undefined : ne(researchFindings.verification, "rejected")))
    .orderBy(desc(researchFindings.relevance), desc(researchFindings.createdAt)).limit(400);
  const days = (a: string) => (a === "company" ? settings.freshnessDays.company : a === "marketing" ? settings.freshnessDays.marketing : a === "signal" ? settings.freshnessDays.signals : settings.freshnessDays.prospect);
  const findings = rows.map((r) => ({ ...r.f, source: r.f.sourceId ? { id: r.f.sourceId, url: r.srcUrl ?? "", title: r.srcTitle, category: r.srcCategory ?? "other", fetchedAt: r.srcFetchedAt, excluded: !!r.srcExcluded, firstParty: !!r.srcFirstParty, origin: r.srcOrigin ?? "fetched" } : null, stale: !!r.srcFetchedAt && (Date.now() - new Date(r.srcFetchedAt).getTime()) / 86400000 > days(r.f.area), conflicting: !!r.f.conflictGroup }));
  const visible = findings.filter((f) => !f.source?.excluded);
  const items = await c.db.select().from(intelligenceItems).where(and(eq(intelligenceItems.workspaceId, c.ws), eq(intelligenceItems.companyId, companyId), eq(intelligenceItems.status, "active"), o.prospectId ? or(isNull(intelligenceItems.prospectId), eq(intelligenceItems.prospectId, o.prospectId)) : isNull(intelligenceItems.prospectId))).orderBy(desc(intelligenceItems.score), desc(intelligenceItems.createdAt));
  const rejectedCount = (await c.db.select({ n: sql<number>`count(*)::int` }).from(researchFindings).where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, companyId), or(eq(researchFindings.status, "rejected"), eq(researchFindings.verification, "rejected")))))[0].n;
  const jobs = await listJobs(c, { companyId, limit: 15 });
  const lastDone = jobs.find((j) => ["completed", "partial", "cache_hit"].includes(j.j.status));
  const byArea: Partial<Record<Area, { count: number; newest: Date | null; stale: boolean }>> = {};
  for (const a of AREAS) { const fs = visible.filter((f) => f.area === a && f.status === "accepted"); if (fs.length) { const newest = fs.map((f) => new Date(f.retrievedAt)).sort((x, y) => y.getTime() - x.getTime())[0]; byArea[a] = { count: fs.length, newest, stale: (Date.now() - newest.getTime()) / 86400000 > days(a) }; } }
  const sources = await c.db.select().from(researchSources).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.companyId, companyId), eq(researchSources.isCurrent, true))).orderBy(desc(researchSources.fetchedAt));
  const q = (lastDone?.j.result as { quality?: Quality } | null)?.quality ?? null;
  return {
    company: co, findings: visible, hiddenExcludedCount: findings.length - visible.length, rejectedCount, items: { hypotheses: items.filter((i) => i.kind === "hypothesis"), opportunities: items.filter((i) => i.kind === "opportunity"), questions: items.filter((i) => i.kind === "question"), avoid: items.filter((i) => i.kind === "avoid_topic") },
    conflicts: Object.entries(visible.filter((f) => f.conflicting && f.status === "accepted").reduce<Record<string, typeof visible>>((m, f) => { (m[f.conflictGroup!] ??= []).push(f); return m; }, {})), byArea, sources, jobs, lastJob: lastDone?.j ?? null, quality: q,
    missing: q?.missing ?? [], activeJob: jobs.find((j) => (ACTIVE_STATUSES as readonly string[]).includes(j.j.status))?.j ?? null,
  };
}

/** Prospect view: company context + individual evidence, with an honest Phase-4 readiness summary. */
export async function prospectIntelligence(c: Ctx, prospectId: string) {
  const [p] = await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, prospectId))); if (!p) throw new DomainError("not_found", "Prospect not found");
  if (!p.companyId) return { prospect: p, linked: false as const, intel: null, readiness: { level: "none" as const, personalisation: "none" as const, summary: "Link a company to research this prospect.", blockers: ["No company linked"] } };
  const intel = await companyIntelligence(c, p.companyId, { prospectId });
  const accepted = intel.findings.filter((f) => f.status === "accepted");
  const individual = accepted.filter((f) => f.scope === "prospect" && f.prospectId === prospectId); const companyLevel = accepted.filter((f) => f.scope === "company");
  const verified = accepted.filter((f) => f.verification === "verified").length;
  const real = accepted.filter((f) => !f.simulated).length; const simulatedOnly = accepted.length > 0 && real === 0;
  const blockers: string[] = [];
  if (!accepted.length) blockers.push("No accepted research evidence yet – run research first.");
  if (simulatedOnly) blockers.push("All evidence is SIMULATED (mock provider). Re-run with a live provider before using it for personalisation.");
  if (!p.displayName) blockers.push("No confirmed prospect name: individual-level personalisation is not allowed.");
  const personalisation = individual.some((f) => !f.simulated) ? ("individual" as const) : companyLevel.some((f) => !f.simulated) ? ("company_only" as const) : ("none" as const);
  const level = !accepted.length ? ("none" as const) : simulatedOnly ? ("simulated" as const) : verified > 0 ? ("verified_available" as const) : ("source_backed" as const);
  const summary = personalisation === "individual" ? "Individual-level, source-backed context is available. Review it before use; verified items are safest." : personalisation === "company_only" ? "Personalisation must be limited to company context from retrieved sources. Outreach is NOT blocked – it just must not imply individual knowledge." : "No usable personalisation evidence yet.";
  return { prospect: p, linked: true as const, intel, individual, companyLevel, readiness: { level, personalisation, summary, blockers, verifiedCount: verified, acceptedCount: accepted.length, opportunities: intel.items.opportunities.filter((i) => i.prospectId === prospectId || i.prospectId === null).length } };
}

/** Overview metrics: real (non-simulated) data only; simulated runs are counted separately and never mixed in. */
export async function researchStats(c: Ctx) {
  const jobs = await c.db.select({ status: researchJobs.status, simulated: researchJobs.simulated, counters: researchJobs.counters, companyId: researchJobs.companyId, prospectId: researchJobs.prospectId }).from(researchJobs).where(eq(researchJobs.workspaceId, c.ws));
  const real = jobs.filter((j) => !j.simulated); const n = (s: string) => real.filter((j) => j.status === s).length;
  const sum = (k: keyof Counters) => real.reduce((t, j) => t + (Number((j.counters as Counters)?.[k]) || 0), 0);
  const f = await c.db.select({ simulated: researchFindings.simulated, status: researchFindings.status, verification: researchFindings.verification, conflict: researchFindings.conflictGroup, preferred: researchFindings.preferred }).from(researchFindings).where(eq(researchFindings.workspaceId, c.ws));
  const realF = f.filter((x) => !x.simulated && x.status === "accepted" && x.verification !== "rejected");
  const opps = await c.db.select({ n: sql<number>`count(*)::int` }).from(intelligenceItems).where(and(eq(intelligenceItems.workspaceId, c.ws), eq(intelligenceItems.kind, "opportunity"), eq(intelligenceItems.status, "active"), eq(intelligenceItems.simulated, false)));
  const settings = await getResearchSettings(c);
  const stale = await c.db.select({ n: sql<number>`count(distinct ${researchSources.companyId})::int` }).from(researchSources).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.isCurrent, true), eq(researchSources.excluded, false), sql`${researchSources.fetchedAt} < now() - make_interval(days => ${settings.freshnessDays.company})`));
  const done = real.filter((j) => ["completed", "partial", "cache_hit"].includes(j.status));
  const conflictGroups = new Set(realF.filter((x) => x.conflict && !x.preferred).map((x) => x.conflict)).size;
  return {
    companiesResearched: new Set(done.map((j) => j.companyId)).size, prospectsResearched: new Set(done.filter((j) => j.prospectId).map((j) => j.prospectId)).size, completed: n("completed"), partial: n("partial"), failed: n("failed"), awaitingRefresh: stale[0].n,
    evidenceBacked: realF.length, opportunities: opps[0].n, contradictions: conflictGroups, aiRequests: sum("aiCalls"), cacheHits: sum("aiCacheHits") + real.filter((j) => j.status === "cache_hit").length, tokens: sum("inputTokens") + sum("outputTokens"), active: jobs.filter((j) => (ACTIVE_STATUSES as readonly string[]).includes(j.status)).length,
    simulatedRuns: jobs.filter((j) => j.simulated).length,
  };
}
