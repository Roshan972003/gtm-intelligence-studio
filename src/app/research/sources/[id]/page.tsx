import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { and, desc, eq } from "drizzle-orm";
import { activityEvents, jobSources, researchFindings, researchJobs } from "@/db/schema";
import { getContext } from "@/server/db/context";
import { getSource, sourceVersions, companyRow } from "@/server/research/sources";
import { getResearchSettings } from "@/server/research/settings";
import { isDomainError } from "@/server/services/errors";
import { ageDays } from "@/lib/utils";
import { SourceDetail } from "@/components/research/studio";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Source" };

export default async function SourcePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const c = await getContext();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let s; try { s = await getSource(c, id); } catch (e) { if (isDomainError(e)) notFound(); throw e; }
  const [co, versions, findings, js, settings, hist] = await Promise.all([
    companyRow(c, s.companyId), sourceVersions(c, id),
    c.db.select().from(researchFindings).where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.sourceId, id))).orderBy(desc(researchFindings.relevance)).limit(100),
    c.db.select({ a: jobSources, j: researchJobs }).from(jobSources).innerJoin(researchJobs, eq(researchJobs.id, jobSources.jobId)).where(and(eq(jobSources.workspaceId, c.ws), eq(jobSources.canonicalUrl, s.canonicalUrl))).orderBy(desc(jobSources.attemptedAt)).limit(30),
    getResearchSettings(c),
    c.db.select().from(activityEvents).where(and(eq(activityEvents.workspaceId, c.ws), eq(activityEvents.companyId, s.companyId))).orderBy(desc(activityEvents.createdAt)).limit(200),
  ]);
  const history = hist.filter((e) => (e.type === "source.excluded" || e.type === "source.included") && (e.meta as { sourceId?: string })?.sourceId === id);
  return <SourceDetail source={s as never} company={{ id: co.id, name: co.name }} versions={versions} findings={findings.map((f) => ({ id: f.id, claim: f.claim, excerpt: f.excerpt, status: f.status, confidence: f.confidence, verification: f.verification, simulated: f.simulated }))}
    jobs={js.map((x) => ({ id: x.j.id, mode: x.j.mode, status: x.j.status, createdAt: x.j.createdAt }))} errors={js.filter((x) => x.a.error).map((x) => ({ jobId: x.j.id, error: x.a.error, at: x.a.attemptedAt }))} stale={ageDays(s.fetchedAt) > settings.freshnessDays.company} history={history.map((h) => ({ type: h.type, summary: h.summary, createdAt: h.createdAt }))} />;
}
