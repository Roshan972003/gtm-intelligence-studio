import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { insights } from "@/server/conversations/insights";
import { InsightsView } from "@/components/discovery/insights-view";
import { OutreachMetricsView } from "@/components/discovery/outreach-metrics-view";
import { drillResponses, outreachMetrics } from "@/server/conversations/metrics";
import { STRATEGIES } from "@/lib/outreach/schemas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Insights" };
type SP = Promise<Record<string, string | string[] | undefined>>; const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function InsightsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams; const f = { industry: one(sp.industry), designation: one(sp.designation), category: one(sp.category), sim: one(sp.sim) === "1" };
  const c = await getContext(); const mf = { industry: f.industry || undefined, designation: f.designation || undefined, channel: one(sp.channel) || undefined, strategy: one(sp.strategy) || undefined, from: one(sp.from) || undefined, to: one(sp.to) || undefined, sim: f.sim }; const stage = one(sp.stage);
  const [m, drill] = await Promise.all([outreachMetrics(c, mf), stage ? drillResponses(c, mf, stage) : Promise.resolve([])]);
  const d = await insights(c, { industry: f.industry || undefined, designation: f.designation || undefined, category: f.category || undefined, sim: f.sim });
  return <div className="space-y-5"><div><h2 className="text-3xl font-light tracking-tight sm:text-4xl">Insights</h2><p className="text-[13px] text-muted">What customers actually told you. Built only from messages and responses you recorded or synced. Observational data – differences between groups are not proof of cause.</p></div><OutreachMetricsView m={m} drill={drill} stage={stage} strategies={[...STRATEGIES]} /><InsightsView d={d} filters={f} /></div>;
}
