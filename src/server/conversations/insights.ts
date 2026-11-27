import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { companies, conversationMessages, conversations, discoveryFindings, outreachEvents, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/lib/discovery/schemas";

export type InsightFilters = { industry?: string; designation?: string; category?: string; sim?: boolean };
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
const top = (m: Map<string, Set<string>>, n = 8) => [...m.entries()].map(([label, who]) => ({ label, count: who.size })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, n);

/**
 * Real, stored data only. "Contacted" = a prospect you recorded as sent (manual send event or a logged sent message); replies from people with no recorded send are reported separately as unlinked and never inflate the rate. Theme counts are DISTINCT respondents per identical statement,
 * so one verbose person cannot inflate a finding. Simulated (mock) findings are excluded unless explicitly included.
 */
export async function insights(c: Ctx, f: InsightFilters = {}) {
  const sent = await c.db.selectDistinct({ id: outreachEvents.prospectId }).from(outreachEvents).where(and(eq(outreachEvents.workspaceId, c.ws), inArray(outreachEvents.type, ["manually_sent", "gmail_sent"])));
  const sentMsg = await c.db.selectDistinct({ id: conversations.prospectId }).from(conversationMessages).innerJoin(conversations, eq(conversations.id, conversationMessages.conversationId)).where(and(eq(conversationMessages.workspaceId, c.ws), eq(conversationMessages.kind, "sent")));
  const rep = await c.db.selectDistinct({ id: conversations.prospectId }).from(conversationMessages).innerJoin(conversations, eq(conversations.id, conversationMessages.conversationId)).where(and(eq(conversationMessages.workspaceId, c.ws), inArray(conversationMessages.kind, ["reply", "transcript"])));
  const contactedIds = new Set([...sent, ...sentMsg].map((x) => x.id)); const respondentIds = new Set(rep.map((x) => x.id));
  const ids = [...new Set([...contactedIds, ...respondentIds])]; const people = ids.length ? await c.db.select({ id: prospects.id, name: prospects.displayName, designation: prospects.designation, companyId: prospects.companyId, industry: companies.industry, company: companies.name }).from(prospects).leftJoin(companies, eq(companies.id, prospects.companyId)).where(and(eq(prospects.workspaceId, c.ws), inArray(prospects.id, ids))) : [];
  const info = new Map(people.map((p) => [p.id, p])); const ok = (id: string) => { const p = info.get(id); return !!p && (!f.industry || p.industry === f.industry) && (!f.designation || p.designation === f.designation); };
  const contacted = [...contactedIds].filter(ok); const respondents = [...respondentIds].filter(ok); const linked = respondents.filter((id) => contactedIds.has(id)); const unlinked = respondents.length - linked.length;
  const all = await c.db.select({ x: discoveryFindings, name: prospects.displayName, company: companies.name }).from(discoveryFindings).leftJoin(prospects, eq(prospects.id, discoveryFindings.prospectId)).leftJoin(companies, eq(companies.id, prospects.companyId)).where(and(eq(discoveryFindings.workspaceId, c.ws), isNotNull(discoveryFindings.prospectId)));
  const hiddenSim = all.filter((r) => r.x.simulated).length; const rows = all.filter((r) => (f.sim || !r.x.simulated) && ok(r.x.prospectId!));
  const themes = (cats: Category[], onlyExplicit = false) => { const m = new Map<string, Set<string>>(); for (const r of rows) if (cats.includes(r.x.type as Category) && (!onlyExplicit || r.x.kind === "explicit")) { const k = norm(r.x.statement); if (k) (m.get(k) ?? m.set(k, new Set()).get(k)!).add(r.x.prospectId!); } return top(m); };
  const meaningful = new Set(rows.filter((r) => r.x.kind === "explicit" && r.x.type !== "next_question").map((r) => r.x.prospectId!));
  const group = (key: "industry" | "designation") => { const m = new Map<string, Set<string>>(); for (const id of respondents) { const k = info.get(id)?.[key] || "Unknown"; (m.get(k) ?? m.set(k, new Set()).get(k)!).add(id); } return top(m, 10); };
  const analysed = new Set(rows.map((r) => r.x.prospectId!));
  const drill = f.category ? rows.filter((r) => r.x.type === f.category).map((r) => ({ id: r.x.id, prospectId: r.x.prospectId!, who: r.name ?? "Unnamed", company: r.company, statement: r.x.statement, quote: r.x.evidenceQuote, kind: r.x.kind, simulated: r.x.simulated })) : [];
  const industries = [...new Set(people.map((p) => p.industry).filter(Boolean))] as string[]; const designations = [...new Set(people.map((p) => p.designation).filter(Boolean))] as string[];
  return {
    counts: { companiesContacted: new Set(contacted.map((id) => info.get(id)!.companyId).filter(Boolean)).size, prospectsContacted: contacted.length, respondents: respondents.length, analysedRespondents: analysed.size, meaningful: meaningful.size },
    replyRate: { respondents: linked.length, contacted: contacted.length, unlinked, pct: contacted.length ? Math.round((linked.length / contacted.length) * 100) : null, definition: "Unique recorded-as-contacted people who replied ÷ unique people you recorded as contacted. Counts recorded sends (Gmail or logged manually)." },
    pain: themes(["pain_point"]), tools: themes(["tool"]), features: themes(["feature_request"]), barriers: themes(["trust_concern", "objection"]), automation: themes(["automation_opportunity"]), manual: themes(["manual_task"]), opportunities: themes(["unmet_need", "feature_request", "automation_opportunity"]),
    byIndustry: group("industry"), byDesignation: group("designation"), industries, designations, hiddenSimulated: hiddenSim, drill, drillLabel: f.category ? CATEGORY_LABELS[f.category as Category] : null, categories: CATEGORIES,
  };
}
export type Insights = Awaited<ReturnType<typeof insights>>;
