import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { listJobs, researchStats } from "@/server/research/queries";
import { StudioPage } from "@/components/research/studio";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Research Studio" };

export default async function ResearchPage() {
  const c = await getContext(); const [jobs, s] = await Promise.all([listJobs(c, { limit: 50 }), researchStats(c)]);
  return <StudioPage jobs={jobs.map((r) => ({ id: r.j.id, mode: r.j.mode, status: r.j.status, stage: r.j.stage, simulated: r.j.simulated, companyId: r.j.companyId, companyName: r.companyName, prospectName: r.prospectName, counters: r.j.counters as never, createdAt: r.j.createdAt, finishedAt: r.j.finishedAt, errors: r.j.errors as never, cacheOfJobId: r.j.cacheOfJobId, provider: r.j.provider, model: r.j.model }))}
    stats={[{ label: "Companies researched", value: s.companiesResearched, hint: "Real (non-simulated) runs only" }, { label: "Prospects researched", value: s.prospectsResearched }, { label: "Completed", value: s.completed }, { label: "Partial", value: s.partial }, { label: "Failed", value: s.failed }, { label: "Awaiting refresh", value: s.awaitingRefresh, hint: "Companies whose newest source is past the freshness window" }, { label: "Evidence-backed findings", value: s.evidenceBacked }, { label: "Opportunities", value: s.opportunities }, { label: "Open contradictions", value: s.contradictions }, { label: "AI requests", value: s.aiRequests }, { label: "Cache hits", value: s.cacheHits }, { label: "Tokens", value: s.tokens.toLocaleString() }]} />;
}
