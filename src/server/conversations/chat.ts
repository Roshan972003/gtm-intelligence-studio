import { and, asc, desc, eq } from "drizzle-orm";
import { aiChatMessages, aiChatSessions, companies, discoveryFindings, prospects, researchFindings } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { rateLimit } from "../services/rate-limit";
import { dbAiStore, getAiProvider } from "../ai/provider";
import type { AiProvider } from "@/lib/ai/provider";
import { resolveEffective } from "../services/entity-instructions";
import { runStructured } from "@/lib/ai/run";
import { ChatSchema, chatPrompts, CATEGORY_LABELS, type Category } from "@/lib/discovery/schemas";
import { insights } from "./insights";
import { drillResponses, outreachMetrics, type OutreachMetrics } from "./metrics";
import { CLASS_LABELS, type ResponseClass } from "@/lib/discovery/classify";
import "@/lib/discovery/mock";

const STOP = new Set("what which should when does have this that with from are our the and for how who why can you your their about most more tool tools customers customer".split(" "));
const tok = (s: string) => (s.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, ""));
const HINTS: [RegExp, Category[]][] = [[/pain|problem|struggl|solve/i, ["pain_point", "unmet_need"]], [/tool|using|stack|software/i, ["tool"]], [/feature|prioriti|mvp|build/i, ["feature_request", "unmet_need", "automation_opportunity"]], [/adopt|trust|barrier|prevent|objection|ai\b/i, ["trust_concern", "objection", "ai_adoption"]], [/automat/i, ["automation_opportunity", "manual_task"]], [/pay|price|budget/i, ["willingness_to_pay"]], [/pilot|trial/i, ["pilot_interest"]], [/workflow|process/i, ["workflow", "manual_task"]]];

/** Retrieval, not a dump: the ~25 most relevant stored findings (+ a few accepted research facts) and compact aggregate stats. Everything the model may cite gets a ref (S1…). */
export async function buildSources(c: Ctx, question: string, includeSim: boolean) {
  const qt = new Set(tok(question)); const cats = new Set(HINTS.filter(([re]) => re.test(question)).flatMap(([, x]) => x));
  const rows = await c.db.select({ x: discoveryFindings, who: prospects.displayName, company: companies.name }).from(discoveryFindings).leftJoin(prospects, eq(prospects.id, discoveryFindings.prospectId)).leftJoin(companies, eq(companies.id, prospects.companyId)).where(eq(discoveryFindings.workspaceId, c.ws)).orderBy(desc(discoveryFindings.createdAt)).limit(800);
  const scored = rows.filter((r) => includeSim || !r.x.simulated).map((r) => { const t = tok(`${r.x.statement} ${r.x.evidenceQuote ?? ""}`); const hit = t.filter((w) => qt.has(w)).length; return { r, s: hit * 3 + (cats.has(r.x.type as Category) ? 4 : 0) + (r.x.kind === "explicit" ? 1 : 0) }; }).sort((a, b) => b.s - a.s).slice(0, 25).filter((x) => x.s > 0 || rows.length <= 25);
  const sources: { ref: string; kind: string; text: string; who: string | null; prospectId: string | null }[] = scored.map(({ r }, i) => ({ ref: `S${i + 1}`, kind: r.x.kind === "explicit" ? `customer statement (${CATEGORY_LABELS[r.x.type as Category] ?? r.x.type})` : r.x.kind === "unattributed" ? `quote with unconfirmed speaker (${CATEGORY_LABELS[r.x.type as Category] ?? r.x.type})` : `AI interpretation (${CATEGORY_LABELS[r.x.type as Category] ?? r.x.type})`, text: r.x.evidenceQuote ? `“${r.x.evidenceQuote}” – ${r.x.statement}` : r.x.statement, who: [r.who, r.company].filter(Boolean).join(", ") || null, prospectId: r.x.prospectId }));
  const rf = await c.db.select({ f: researchFindings, co: companies.name }).from(researchFindings).innerJoin(companies, eq(companies.id, researchFindings.companyId)).where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.status, "accepted"))).orderBy(desc(researchFindings.relevance)).limit(150);
  rf.filter((x) => includeSim || !x.f.simulated).map((x) => ({ x, s: tok(x.f.claim).filter((w) => qt.has(w)).length })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 5).forEach(({ x }) => sources.push({ ref: `S${sources.length + 1}`, kind: "company research (source-backed, unverified)", text: x.f.claim, who: x.co, prospectId: null }));
  const ins = await insights(c, { sim: includeSim });
  const stats: Record<string, number | string> = { sampleSize: ins.counts.analysedRespondents, respondents: ins.counts.respondents, contacted: ins.counts.prospectsContacted, replyRate: ins.replyRate.pct === null ? "n/a" : `${ins.replyRate.pct}% (${ins.replyRate.respondents}/${ins.replyRate.contacted})`, topPainPoints: ins.pain.slice(0, 3).map((t) => `${t.label} (${t.count})`).join("; "), topTools: ins.tools.slice(0, 5).map((t) => `${t.label} (${t.count})`).join("; "), topFeatureRequests: ins.features.slice(0, 3).map((t) => `${t.label} (${t.count})`).join("; "), topBarriers: ins.barriers.slice(0, 3).map((t) => `${t.label} (${t.count})`).join("; ") };
  // outreach events + customer responses (verbatim, with their class) + question-level answers
  const m = await outreachMetrics(c, { sim: includeSim }); const resp = await drillResponses(c, { sim: includeSim }, "replied");
  resp.map((r) => ({ r, s: tok(r.text).filter((w) => qt.has(w)).length })).filter((x) => x.s > 0 || resp.length <= 5).sort((a, b) => b.s - a.s).slice(0, 6).forEach(({ r }) => sources.push({ ref: `S${sources.length + 1}`, kind: `customer response, verbatim${r.cls ? ` (${CLASS_LABELS[r.cls as ResponseClass]})` : ""}`, text: r.text.slice(0, 400), who: r.who, prospectId: r.prospectId }));
  m.questions.slice(0, 6).forEach((q) => sources.push({ ref: `S${sources.length + 1}`, kind: "discovery question coverage", text: `"${q.question}": ${q.answered} answered, ${q.partial} partial, ${q.notAnswered} not answered, ${q.unverified} unverified (of ${q.analysed} analysed)`, who: null, prospectId: null }));
  const p = (x: { n: number; pct: number | null }) => (x.pct === null ? "n/a" : `${x.pct}% (${x.n}/${m.n.contacted})`);
  Object.assign(stats, { funnel: m.funnel.map((s) => `${s.label} ${s.n}`).join(" > "), humanReplyRate: p(m.rates.humanReply), discoveryAnswerRate: p(m.rates.discoveryAnswer), actionableRate: p(m.rates.actionable), optOutRate: p(m.rates.optOut), bounceRate: p(m.rates.bounce), avgResponseHours: m.responseTime.avgHours === null ? "n/a" : `${m.responseTime.avgHours}h (n=${m.responseTime.n})`, byStrategy: m.byStrategy.map((g) => `${g.label}: ${g.replied}/${g.contacted}`).join("; "), byChannel: m.byChannel.map((g) => `${g.label}: ${g.replied}/${g.contacted}`).join("; "), openRate: m.rates.estOpen.pct === null ? "unavailable" : `${m.rates.estOpen.pct}% estimated (${m.rates.estOpen.n}/${m.rates.estOpen.of})`, caveat: "observational data; small samples" });
  return { sources, stats, metrics: m };
}

export const CHART_SERIES = ["funnel", "response_classes", "weekly_trend", "by_strategy", "by_channel", "by_industry", "pain_points"] as const;
/** Chart data comes ONLY from stored data, selected by series name – the model cannot supply numbers. */
export function chartFor(series: string, m: OutreachMetrics, pain: { label: string; count: number }[]) {
  const g = (l: { label: string; contacted: number; replied: number }[]) => l.map((x) => ({ label: x.label, value: x.replied, of: x.contacted }));
  const map: Record<string, { title: string; data: { label: string; value: number; of?: number }[] }> = { funnel: { title: "Outreach funnel (unique prospects)", data: m.funnel.map((s) => ({ label: s.label, value: s.n })) }, response_classes: { title: "Response classes (unique prospects)", data: m.classes.filter((k) => k.n).map((k) => ({ label: k.label, value: k.n })) }, weekly_trend: { title: "Messages sent per week", data: m.trend.map((t) => ({ label: t.week, value: t.sent })) }, by_strategy: { title: "Replied / contacted by strategy (observational)", data: g(m.byStrategy) }, by_channel: { title: "Replied / contacted by channel (observational)", data: g(m.byChannel) }, by_industry: { title: "Replied / contacted by industry (observational)", data: g(m.byIndustry) }, pain_points: { title: "Pain points (distinct respondents)", data: pain.map((x) => ({ label: x.label, value: x.count })) } };
  return map[series] && map[series].data.length ? map[series] : null;
}

export const listSessions = (c: Ctx) => c.db.select().from(aiChatSessions).where(eq(aiChatSessions.workspaceId, c.ws)).orderBy(desc(aiChatSessions.createdAt)).limit(30);
export const getMessages = (c: Ctx, sessionId: string) => c.db.select().from(aiChatMessages).where(and(eq(aiChatMessages.workspaceId, c.ws), eq(aiChatMessages.sessionId, sessionId))).orderBy(asc(aiChatMessages.createdAt));

export async function ask(c: Ctx, i: { sessionId?: string | null; question: string }, o: { provider?: AiProvider } = {}) {
  rateLimit(`chat:${c.ws}`, 30, 60_000); const q = i.question.trim().slice(0, 1500); if (q.length < 3) throw new DomainError("validation", "Ask a question.");
  let provider; try { provider = o.provider ?? (await getAiProvider(c)); } catch (e) { throw new DomainError("validation", e instanceof Error ? e.message : "AI provider unavailable"); }
  let sid = i.sessionId ?? null;
  if (sid) { const [s] = await c.db.select().from(aiChatSessions).where(and(eq(aiChatSessions.workspaceId, c.ws), eq(aiChatSessions.id, sid))); if (!s) throw new DomainError("not_found", "Chat not found"); }
  else { const [s] = await c.db.insert(aiChatSessions).values({ workspaceId: c.ws, title: q.slice(0, 60) }).returning(); sid = s.id; }
  const history = (await getMessages(c, sid)).slice(-6).map((m) => ({ role: m.role, content: m.content.slice(0, 800) }));
  const { sources, stats, metrics } = await buildSources(c, q, provider.simulated); const eff = await resolveEffective(c, { scopes: ["ai_chat"] });
  await c.db.insert(aiChatMessages).values({ workspaceId: c.ws, sessionId: sid, role: "user", content: q });
  const p = chatPrompts({ instructionsText: eff.resolution.compiledText, input: { question: q, history, sources: sources.map((s) => ({ ref: s.ref, kind: s.kind, text: s.text, who: s.who })), stats, chartSeries: [...CHART_SERIES] } });
  const r = await runStructured({ agent: "chat.answer", ...p, schema: ChatSchema, maxOutputTokens: 4000, timeoutMs: 90_000, cacheSalt: sources.map((s) => s.ref + s.text).join("|").slice(0, 4000) }, provider, { store: dbAiStore(c) });
  const cited = new Set(r.data.citations.flatMap((x) => x.match(/\bS\d+\b/g) ?? [])); const used = sources.filter((s) => cited.has(s.ref) || r.data.answer.includes(`[${s.ref}]`));   // citations the model invented are dropped
  const [m] = await c.db.insert(aiChatMessages).values({ workspaceId: c.ws, sessionId: sid, role: "assistant", content: r.data.answer, citations: { sources: used, simulated: provider.simulated, sampleSize: stats.sampleSize, chart: r.data.chart?.series && (CHART_SERIES as readonly string[]).includes(r.data.chart.series) ? chartFor(r.data.chart.series, metrics, (await insights(c, { sim: provider.simulated })).pain) : null } }).returning();
  return { sessionId: sid, messageId: m.id };
}
