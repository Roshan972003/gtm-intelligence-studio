import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { insights } from "@/server/conversations/insights";
import { InsightsView } from "@/components/discovery/insights-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Insights" };
type SP = Promise<Record<string, string | string[] | undefined>>; const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function InsightsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams; const f = { industry: one(sp.industry), designation: one(sp.designation), category: one(sp.category), sim: one(sp.sim) === "1" };
  const d = await insights(await getContext(), { industry: f.industry || undefined, designation: f.designation || undefined, category: f.category || undefined, sim: f.sim });
  return <div className="space-y-5"><div><h2 className="text-xl font-semibold tracking-tight">Insights</h2><p className="text-[13px] text-muted">What customers actually told you. Built only from responses you recorded and analysed – no estimates.</p></div><InsightsView d={d} filters={f} /></div>;
}
