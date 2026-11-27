import { and, desc, eq, inArray } from "drizzle-orm";
import { companies, conversationAnalyses, conversationMessages, conversations, gmailSends, outreachDraftVersions, outreachEvents, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { ACTIONABLE, ANSWERED, CLASS_LABELS, type ResponseClass } from "@/lib/discovery/classify";
import { openTrackingState } from "../integrations/tracking";

export type MetricFilters = { industry?: string; designation?: string; channel?: string; strategy?: string; from?: string; to?: string; sim?: boolean };
type Send = { prospectId: string; at: Date; channel: string; strategy: string | null; subject: string | null };
const HUMAN = ["reply", "transcript"];
const weekStart = (d: Date) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
const median = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null);
const uniq = <T,>(a: Iterable<T>) => new Set(a);

/** Everything the metrics, drill-down, chat and exports need, loaded once. Real stored data only. */
export async function loadOutreachData(c: Ctx, f: MetricFilters = {}) {
  const ev = await c.db.select({ e: outreachEvents, strategy: outreachDraftVersions.strategy, subject: outreachDraftVersions.subject }).from(outreachEvents).leftJoin(outreachDraftVersions, eq(outreachDraftVersions.id, outreachEvents.versionId)).where(and(eq(outreachEvents.workspaceId, c.ws), inArray(outreachEvents.type, ["gmail_sent", "manually_sent"])));
  const msgs = await c.db.select({ m: conversationMessages, prospectId: conversations.prospectId }).from(conversationMessages).innerJoin(conversations, eq(conversations.id, conversationMessages.conversationId)).where(eq(conversationMessages.workspaceId, c.ws));
  const sends: Send[] = [...ev.map((r) => ({ prospectId: r.e.prospectId, at: r.e.occurredAt, channel: r.e.channel, strategy: r.strategy ?? null, subject: r.subject ?? null })), ...msgs.filter((r) => r.m.kind === "sent" && !r.m.externalId).map((r) => ({ prospectId: r.prospectId, at: r.m.sentAt, channel: r.m.channel, strategy: null, subject: null }))];   // Gmail sends already appear as events; their conversation copy has an external id
  const gs = await c.db.select().from(gmailSends).where(eq(gmailSends.workspaceId, c.ws));
  const ids = [...uniq([...sends.map((s) => s.prospectId), ...msgs.map((r) => r.prospectId)])];
  const people = ids.length ? await c.db.select({ id: prospects.id, name: prospects.displayName, designation: prospects.designation, industry: companies.industry, company: companies.name }).from(prospects).leftJoin(companies, eq(companies.id, prospects.companyId)).where(and(eq(prospects.workspaceId, c.ws), inArray(prospects.id, ids))) : [];
  const info = new Map(people.map((p) => [p.id, p])); const lo = f.from ? new Date(f.from).getTime() : -Infinity; const hi = f.to ? new Date(f.to).getTime() + 86400000 : Infinity;
  const okP = (id: string) => { const p = info.get(id); return !!p && (!f.industry || p.industry === f.industry) && (!f.designation || p.designation === f.designation); };
  const okSend = (s: Send) => okP(s.prospectId) && (!f.channel || s.channel === f.channel) && (!f.strategy || s.strategy === f.strategy) && s.at.getTime() >= lo && s.at.getTime() < hi;
  return { sends: sends.filter(okSend), msgs: msgs.filter((r) => okP(r.prospectId) && r.m.sentAt.getTime() >= lo && r.m.sentAt.getTime() < hi), gs: gs.filter((g) => okP(g.prospectId)), info, sim: !!f.sim };
}
type Data = Awaited<ReturnType<typeof loadOutreachData>>;
/** A class from the mock provider is simulated and is ignored in real metrics. */
const clsOf = (d: Data, m: { responseClass: string | null; classSource: string | null }) => (m.classSource === "mock" && !d.sim ? null : (m.responseClass as ResponseClass | null));

export async function outreachMetrics(c: Ctx, f: MetricFilters = {}, env: NodeJS.ProcessEnv = process.env) {
  const d = await loadOutreachData(c, f); const trk = await openTrackingState(c, env);
  const contacted = uniq(d.sends.map((s) => s.prospectId)); const nC = contacted.size;
  const human = d.msgs.filter((r) => HUMAN.includes(r.m.kind)); const humanP = uniq(human.map((r) => r.prospectId)); const linked = [...humanP].filter((id) => contacted.has(id));
  const byClass = new Map<string, Set<string>>(); let unclassified = 0;
  for (const r of human) { const k = clsOf(d, r.m); if (!k) { if (contacted.has(r.prospectId)) unclassified++; continue; } if (contacted.has(r.prospectId)) (byClass.get(k) ?? byClass.set(k, new Set()).get(k)!).add(r.prospectId); }
  const inClasses = (cl: readonly string[]) => uniq([...byClass].filter(([k]) => cl.includes(k)).flatMap(([, s]) => [...s]));
  const answered = inClasses(ANSWERED); const actionable = inClasses(ACTIONABLE); const optOuts = byClass.get("opt_out") ?? new Set<string>();
  const bounced = uniq(d.msgs.filter((r) => r.m.kind === "bounce" && contacted.has(r.prospectId)).map((r) => r.prospectId)); const autoReplied = uniq(d.msgs.filter((r) => r.m.kind === "auto_reply" && contacted.has(r.prospectId)).map((r) => r.prospectId));
  const accepted = d.gs.filter((g) => g.status === "sent"); const tracked = accepted.filter((g) => g.tracked); const opened = uniq(tracked.filter((g) => g.firstOpenAt).map((g) => g.prospectId)); const trackedP = uniq(tracked.map((g) => g.prospectId));
  // response time: first send → first human reply AFTER it, per respondent
  const times: number[] = []; for (const id of linked) { const first = Math.min(...d.sends.filter((s) => s.prospectId === id).map((s) => s.at.getTime())); const rep = human.filter((r) => r.prospectId === id && r.m.sentAt.getTime() >= first).map((r) => r.m.sentAt.getTime()); if (rep.length) times.push((Math.min(...rep) - first) / 3600000); }
  // weekly trend (message-level sends/bounces/auto replies; unique prospects by first human reply week)
  const weeks = new Map<string, { sent: number; replied: number; bounced: number; auto: number }>(); const wk = (dt: Date) => weeks.get(weekStart(dt)) ?? weeks.set(weekStart(dt), { sent: 0, replied: 0, bounced: 0, auto: 0 }).get(weekStart(dt))!;
  for (const s of d.sends) wk(s.at).sent++; for (const r of d.msgs) { if (r.m.kind === "bounce") wk(r.m.sentAt).bounced++; if (r.m.kind === "auto_reply") wk(r.m.sentAt).auto++; }
  for (const id of linked) wk(new Date(Math.min(...human.filter((r) => r.prospectId === id).map((r) => r.m.sentAt.getTime())))).replied++;
  const rate = (set: Set<string>) => ({ n: set.size, pct: pct(set.size, nC) });
  const group = (keyOf: (s: Send) => string | null, limit = 10) => { const m = new Map<string, Set<string>>(); for (const s of d.sends) { const k = keyOf(s); if (k) (m.get(k) ?? m.set(k, new Set()).get(k)!).add(s.prospectId); } return [...m].map(([label, set]) => { const rep = [...set].filter((id) => humanP.has(id)).length; return { label, contacted: set.size, replied: rep, pct: pct(rep, set.size), lowSample: set.size < 10 }; }).sort((a, b) => b.contacted - a.contacted || a.label.localeCompare(b.label)).slice(0, limit); };
  const person = (key: "industry" | "designation") => group((s) => d.info.get(s.prospectId)?.[key] || "Unknown");
  // question-level (latest analysis per conversation)
  const an = await c.db.select({ a: conversationAnalyses, prospectId: conversations.prospectId }).from(conversationAnalyses).innerJoin(conversations, eq(conversations.id, conversationAnalyses.conversationId)).where(eq(conversationAnalyses.workspaceId, c.ws)).orderBy(desc(conversationAnalyses.createdAt));
  const seen = new Set<string>(); const qmap = new Map<string, { analysed: number; answered: number; partial: number; notAnswered: number; unverified: number; quotes: { prospectId: string; quote: string }[] }>();
  for (const r of an) { if (seen.has(r.a.conversationId)) continue; seen.add(r.a.conversationId); if ((r.a.simulated && !d.sim) || !contacted.has(r.prospectId)) continue;
    for (const q of ((r.a.result as { questionAnswers?: { question: string; status: string; quote: string | null; verified: boolean }[] })?.questionAnswers ?? [])) { const e = qmap.get(q.question) ?? qmap.set(q.question, { analysed: 0, answered: 0, partial: 0, notAnswered: 0, unverified: 0, quotes: [] }).get(q.question)!; e.analysed++; if (q.status === "not_answered") e.notAnswered++; else if (!q.verified) e.unverified++; else { if (q.status === "answered") e.answered++; else e.partial++; if (q.quote && e.quotes.length < 3) e.quotes.push({ prospectId: r.prospectId, quote: q.quote }); } } }
  const analysedRespondents = seen.size;
  // marketing-CRM landscape from the latest analysis of each contacted respondent (verified quotes only)
  type CrmDetail = { usesAny: string; tools: string[]; loves: { point: string; quote: string | null }[]; frictions: { point: string; quote: string | null }[] };
  const crm = { analysed: 0, yes: 0, no: 0, unclear: 0, tools: [] as { label: string; count: number }[], loves: [] as { point: string; quote: string | null; prospectId: string }[], frictions: [] as { point: string; quote: string | null; prospectId: string }[] }; const toolMap = new Map<string, { label: string; who: Set<string> }>(); const seenC = new Set<string>();
  for (const r of an) { if (seenC.has(r.a.conversationId)) continue; seenC.add(r.a.conversationId); if ((r.a.simulated && !d.sim) || !contacted.has(r.prospectId)) continue; const k = ((r.a.result as { detail?: { crm?: CrmDetail | null } })?.detail?.crm) ?? null; if (!k) continue; crm.analysed++; if (k.usesAny === "yes") crm.yes++; else if (k.usesAny === "no") crm.no++; else crm.unclear++;
    for (const t of k.tools) { const key = t.trim().toLowerCase(); if (key) (toolMap.get(key) ?? toolMap.set(key, { label: t.trim(), who: new Set() }).get(key)!).who.add(r.prospectId); }
    for (const x of k.loves) crm.loves.push({ ...x, prospectId: r.prospectId }); for (const x of k.frictions) crm.frictions.push({ ...x, prospectId: r.prospectId }); }
  crm.tools = [...toolMap.values()].map((x) => ({ label: x.label, count: x.who.size })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, 10); crm.loves = crm.loves.slice(0, 12); crm.frictions = crm.frictions.slice(0, 12);
  return {
    n: { contacted: nC, sentMessages: d.sends.length, humanRespondents: linked.length, unlinkedRespondents: humanP.size - linked.length },
    funnel: [{ key: "contacted", label: "Contacted", n: nC }, { key: "accepted", label: "Accepted by Gmail", n: uniq(accepted.map((g) => g.prospectId)).size }, ...(trk.active || tracked.length ? [{ key: "opened", label: "Opened (estimate)", n: opened.size }] : []), { key: "replied", label: "Human reply", n: linked.length }, { key: "answered", label: "Answered discovery", n: answered.size }, { key: "actionable", label: "Actionable", n: actionable.size }, { key: "pilot", label: "Pilot interest", n: (byClass.get("pilot_interest") ?? new Set()).size }],
    rates: { humanReply: rate(new Set(linked)), discoveryAnswer: rate(answered), actionable: rate(actionable), optOut: rate(optOuts), bounce: rate(bounced), autoReply: rate(autoReplied), estOpen: { available: trk.available, enabled: trk.enabled, n: opened.size, of: trackedP.size, pct: pct(opened.size, trackedP.size) } },
    message: { sent: d.sends.length, acceptedByGmail: accepted.length, bouncedMessages: d.gs.filter((g) => g.bouncedAt).length, autoReplies: d.msgs.filter((r) => r.m.kind === "auto_reply").length, humanReplies: human.length, opens: tracked.reduce((a, g) => a + g.openCount, 0) },
    responseTime: { n: times.length, avgHours: times.length ? Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 10) / 10 : null, medianHours: median(times) === null ? null : Math.round(median(times)! * 10) / 10 },
    classes: Object.keys(CLASS_LABELS).map((k) => ({ key: k, label: CLASS_LABELS[k as ResponseClass], n: k === "bounce" ? bounced.size : k === "automatic_reply" ? autoReplied.size : (byClass.get(k) ?? new Set()).size })),
    trend: [...weeks].sort(([a], [b]) => a.localeCompare(b)).map(([week, v]) => ({ week, ...v })),
    byIndustry: person("industry"), byDesignation: person("designation"), byStrategy: group((s) => s.strategy ?? "Not recorded"), byChannel: group((s) => s.channel), bySubject: group((s) => s.subject),
    questions: [...qmap].map(([question, v]) => ({ question, ...v })), analysedRespondents, crm,
    missing: { unclassifiedReplies: unclassified, sendsWithoutStrategy: d.sends.filter((s) => !s.strategy).length, respondentsNotAnalysed: Math.max(0, linked.length - analysedRespondents), openTracking: trk.active ? null : trk.available ? "Disabled (off by default)" : "Unavailable: no public HTTPS address configured" },
    notes: ["Prospect-level rates use unique contacted prospects as the denominator; message-level counts are shown separately.", "Automatic replies and bounces are excluded from human response metrics.", "Group comparisons are observational: strategy, subject and channel were not randomly assigned, so differences are not proof of cause.", "Opens are estimates (image pre-fetching inflates, blocked images deflate)."],
  };
}
export type OutreachMetrics = Awaited<ReturnType<typeof outreachMetrics>>;

/** Original customer responses behind a chart segment (verbatim). stage: replied | answered | actionable | optout | bounce | auto | a class key | unclassified. */
export async function drillResponses(c: Ctx, f: MetricFilters, stage: string) {
  const d = await loadOutreachData(c, f); const contacted = uniq(d.sends.map((s) => s.prospectId)); const cls = (m: Data["msgs"][number]["m"]) => clsOf(d, m);
  const keep = (r: Data["msgs"][number]) => { const k = cls(r.m); const hum = HUMAN.includes(r.m.kind);
    switch (stage) { case "replied": return hum && contacted.has(r.prospectId); case "answered": return hum && !!k && ANSWERED.includes(k); case "actionable": return hum && !!k && ACTIONABLE.includes(k); case "optout": return hum && k === "opt_out"; case "bounce": return r.m.kind === "bounce"; case "auto": case "automatic_reply": return r.m.kind === "auto_reply"; case "unclassified": return hum && !k; default: return hum && k === stage; } };
  return d.msgs.filter(keep).sort((a, b) => b.m.sentAt.getTime() - a.m.sentAt.getTime()).slice(0, 100).map((r) => ({ id: r.m.id, prospectId: r.prospectId, who: d.info.get(r.prospectId)?.name ?? "Unnamed", company: d.info.get(r.prospectId)?.company ?? null, kind: r.m.kind, cls: cls(r.m), channel: r.m.channel, at: r.m.sentAt, text: r.m.body.slice(0, 1500) }));
}

