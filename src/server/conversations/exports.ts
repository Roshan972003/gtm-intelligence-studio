import { toCsv } from "@/lib/crm/csv-export";
import type { Ctx } from "../db/context";
import { insights } from "./insights";
import { outreachMetrics, type MetricFilters } from "./metrics";

type Row = Record<string, unknown>;
/** Flat, spreadsheet-friendly rows. Sample sizes are always included; formulas are neutralised by toCsv. */
export async function metricsRows(c: Ctx, f: MetricFilters): Promise<Row[]> {
  const m = await outreachMetrics(c, f); const r: Row[] = []; const add = (section: string, label: string, n: unknown, of: unknown, rate: unknown, note = "") => r.push({ section, label, n, of, rate_pct: rate, note });
  for (const s of m.funnel) add("funnel (unique prospects)", s.label, s.n, m.n.contacted, s.n && m.n.contacted ? Math.round((s.n / m.n.contacted) * 100) : s.key === "contacted" ? 100 : 0);
  add("rates (prospect-level)", "Unique human reply rate", m.rates.humanReply.n, m.n.contacted, m.rates.humanReply.pct); add("rates (prospect-level)", "Discovery answer rate", m.rates.discoveryAnswer.n, m.n.contacted, m.rates.discoveryAnswer.pct); add("rates (prospect-level)", "Actionable response rate", m.rates.actionable.n, m.n.contacted, m.rates.actionable.pct); add("rates (prospect-level)", "Opt-out rate", m.rates.optOut.n, m.n.contacted, m.rates.optOut.pct); add("rates (prospect-level)", "Bounce rate", m.rates.bounce.n, m.n.contacted, m.rates.bounce.pct);
  add("rates (prospect-level)", "Estimated unique open rate", m.rates.estOpen.n, m.rates.estOpen.of, m.rates.estOpen.pct, m.rates.estOpen.available && m.rates.estOpen.enabled ? "estimate" : "open tracking not active");
  for (const [k, v] of Object.entries(m.message)) add("message-level counts", k, v, "", "");
  add("response time", "Average hours to first human reply", m.responseTime.n, "", m.responseTime.avgHours, `median ${m.responseTime.medianHours ?? "n/a"}h`);
  for (const k of m.classes) add("response classes (unique prospects)", k.label, k.n, m.n.contacted, k.n && m.n.contacted ? Math.round((k.n / m.n.contacted) * 100) : 0);
  for (const [sec, list] of [["industry", m.byIndustry], ["designation", m.byDesignation], ["strategy", m.byStrategy], ["channel", m.byChannel], ["subject", m.bySubject]] as const) for (const g of list) add(`by ${sec} (observational)`, g.label, g.replied, g.contacted, g.pct, g.lowSample ? "low sample (<10)" : "");
  for (const t of m.trend) add("weekly trend", t.week, t.sent, "", "", `human replies ${t.replied}, bounces ${t.bounced}, auto replies ${t.auto}`);
  return r;
}
export async function questionRows(c: Ctx, f: MetricFilters): Promise<Row[]> { const m = await outreachMetrics(c, f); return m.questions.map((q) => ({ question: q.question, respondents_analysed: q.analysed, answered_verified: q.answered, partial_verified: q.partial, not_answered: q.notAnswered, unverified_claims: q.unverified, example_customer_quote: q.quotes[0]?.quote ?? "" })); }
export async function insightRows(c: Ctx, f: MetricFilters): Promise<Row[]> {
  const i = await insights(c, { industry: f.industry, designation: f.designation, sim: f.sim }); const sets: [string, { label: string; count: number }[]][] = [["Pain points", i.pain], ["Tools", i.tools], ["Feature requests", i.features], ["AI adoption barriers", i.barriers], ["Automation opportunities", i.automation], ["Manual tasks", i.manual], ["Product opportunities", i.opportunities]];
  return sets.flatMap(([category, list]) => list.map((t) => ({ category, statement: t.label, distinct_respondents: t.count, analysed_respondents: i.counts.analysedRespondents })));
}
const COLS = (rows: Row[]) => Object.keys(rows[0] ?? { note: "" }).map((k) => ({ key: k, label: k }));
export async function exportCsv(c: Ctx, type: "metrics" | "questions" | "insights", f: MetricFilters): Promise<string> { const rows = type === "metrics" ? await metricsRows(c, f) : type === "questions" ? await questionRows(c, f) : await insightRows(c, f); return toCsv(COLS(rows), rows); }
