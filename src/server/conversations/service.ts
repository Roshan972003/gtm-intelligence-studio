import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { companies, conversationAnalyses, conversationMessages, conversations, discoveryFindings, discoveryQuestions, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { logEvent } from "../services/activity";
import { rateLimit } from "../services/rate-limit";
import { contactEligibility, suppressProspect } from "../services/suppression";
import { resolveEffective } from "../services/entity-instructions";
import { dbAiStore, getAiProvider } from "../ai/provider";
import type { AiProvider } from "@/lib/ai/provider";
import { defaultSender } from "../outreach/senders";
import { runStructured } from "@/lib/ai/run";
import { normalizeForMatch } from "@/lib/research/verify";
import { productText } from "@/lib/outreach/rules";
import "@/lib/discovery/mock";
import { customerText, splitTurns } from "@/lib/discovery/transcript";
import { detectOptOut } from "@/lib/discovery/optout";
import { AnalysisSchema, ReplySchema, analysePrompts, replyPrompts, type Category } from "@/lib/discovery/schemas";

export const MSG_KINDS = ["reply", "sent", "transcript", "note", "auto_reply", "bounce"] as const; // auto replies and bounces are tracked but never analysed or counted as human responses
const HUMAN = ["reply", "transcript", "note"]; export const CHANNELS = ["email", "linkedin", "other"] as const;
export type MsgKind = (typeof MSG_KINDS)[number];
const KIND_LABEL: Record<MsgKind, string> = { reply: "Their reply", sent: "What you sent", transcript: "Full conversation", note: "Meeting / interview notes", auto_reply: "Automatic reply", bounce: "Bounce notice" };
export { KIND_LABEL };

async function conversationFor(c: Ctx, prospectId: string) {
  const [existing] = await c.db.select().from(conversations).where(and(eq(conversations.workspaceId, c.ws), eq(conversations.prospectId, prospectId)));
  if (existing) return existing;
  const [conv] = await c.db.insert(conversations).values({ workspaceId: c.ws, prospectId, channel: "other" }).onConflictDoNothing().returning();
  return conv ?? (await c.db.select().from(conversations).where(and(eq(conversations.workspaceId, c.ws), eq(conversations.prospectId, prospectId))))[0];
}

/** Stores the text EXACTLY as pasted (never edited). One conversation per prospect; each message keeps its own channel, kind and date. */
export async function addMessage(c: Ctx, i: { prospectId: string; channel: string; kind: string; body: string; occurredAt: Date }, ext0: { externalId?: string; externalThreadId?: string; responseClass?: string; classSource?: string } = {}) {
  let ext = ext0;
  if (!ext.externalId) rateLimit(`inbox:${c.ws}`, 60, 60_000);   // imported (Gmail) messages are de-duplicated by external id instead
  if (!(MSG_KINDS as readonly string[]).includes(i.kind) || !(CHANNELS as readonly string[]).includes(i.channel)) throw new DomainError("validation", "Invalid channel or type");
  if (!i.body.trim()) throw new DomainError("validation", "Paste the text first."); if (i.body.length > 50_000) throw new DomainError("validation", "That is too long (50,000 characters max).");
  if (Number.isNaN(i.occurredAt.getTime()) || i.occurredAt.getTime() > Date.now() + 5 * 60_000) throw new DomainError("validation", "The date cannot be in the future.");
  const [p] = await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, i.prospectId))); if (!p) throw new DomainError("not_found", "Contact not found");
  const conv = await conversationFor(c, p.id);
  const optOut = i.kind === "reply" && detectOptOut(i.body); if (optOut) { ext = { ...ext, responseClass: "opt_out", classSource: "rule" }; }
  const [m] = await c.db.insert(conversationMessages).values({ workspaceId: c.ws, conversationId: conv.id, direction: i.kind === "sent" ? "outbound" : i.kind === "note" ? "internal" : "inbound", kind: i.kind, channel: i.channel, body: i.body, sentAt: i.occurredAt, externalId: ext.externalId ?? null, externalThreadId: ext.externalThreadId ?? null, responseClass: ext.responseClass ?? null, classSource: ext.classSource ?? null }).onConflictDoNothing().returning();
  if (!m) return null as never;   // already imported (same external id)
  await c.db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, conv.id));
  if (m && optOut) await suppressProspect(c, p.id, { reason: "Opt-out detected in a recorded reply", source: ext.externalId ? "gmail_reply" : "manual_reply" });   // no further outreach
  if (i.kind === "reply" || i.kind === "transcript") await c.db.update(prospects).set({ engagementStatus: "replied", statusChangedAt: new Date(), statusSource: "manual", updatedAt: new Date() }).where(and(eq(prospects.id, p.id), inArray(prospects.engagementStatus, ["not_contacted", "outreach_drafted", "awaiting_approval", "contacted"])));
  await logEvent(c.db, c, { entityType: "prospect", entityId: p.id, companyId: p.companyId, type: "conversation.logged", summary: `${KIND_LABEL[i.kind as MsgKind]} recorded (${i.channel})`, meta: { messageId: m.id, kind: i.kind } });
  return m;
}
export async function deleteMessage(c: Ctx, id: string) { await c.db.delete(conversationMessages).where(and(eq(conversationMessages.workspaceId, c.ws), eq(conversationMessages.id, id))); }

export async function listThreads(c: Ctx) {
  return c.db.select({ id: conversations.id, prospectId: prospects.id, name: prospects.displayName, email: prospects.email, company: companies.name, n: sql<number>`(select count(*)::int from conversation_messages m where m.conversation_id = ${conversations.id})`, replies: sql<number>`(select count(*)::int from conversation_messages m where m.conversation_id = ${conversations.id} and m.kind in ('reply','transcript'))`, last: sql<Date>`(select max(m.sent_at) from conversation_messages m where m.conversation_id = ${conversations.id})`, cls: sql<string | null>`(select coalesce(m.response_class, case m.kind when 'auto_reply' then 'automatic_reply' when 'bounce' then 'bounce' end) from conversation_messages m where m.conversation_id = ${conversations.id} and m.kind in ('reply','transcript','auto_reply','bounce') order by m.sent_at desc limit 1)` })
    .from(conversations).innerJoin(prospects, eq(prospects.id, conversations.prospectId)).leftJoin(companies, eq(companies.id, prospects.companyId)).where(eq(conversations.workspaceId, c.ws)).orderBy(desc(conversations.updatedAt)).limit(200);
}
export async function getThread(c: Ctx, prospectId: string) {
  const [p] = await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, prospectId))); if (!p) throw new DomainError("not_found", "Contact not found");
  const [conv] = await c.db.select().from(conversations).where(and(eq(conversations.workspaceId, c.ws), eq(conversations.prospectId, prospectId)));
  if (!conv) return { prospect: p, conversation: null, messages: [], analysis: null, findings: [] };
  const messages = await c.db.select().from(conversationMessages).where(eq(conversationMessages.conversationId, conv.id)).orderBy(asc(conversationMessages.sentAt), asc(conversationMessages.createdAt));
  const [analysis] = await c.db.select().from(conversationAnalyses).where(eq(conversationAnalyses.conversationId, conv.id)).orderBy(desc(conversationAnalyses.createdAt)).limit(1);
  const findings = analysis ? await c.db.select().from(discoveryFindings).where(eq(discoveryFindings.analysisId, analysis.id)) : [];
  const hash = contentHash(messages); return { prospect: p, conversation: conv, messages, analysis: analysis ?? null, findings, stale: !!analysis && analysis.contentHash !== hash };
}
const contentHash = (ms: { id: string; kind: string; body: string }[]) => createHash("sha256").update(JSON.stringify(ms.filter((m) => HUMAN.includes(m.kind)).map((m) => [m.id, m.kind, m.body]))).digest("hex");

/**
 * One structured AI call. Quotes must appear VERBATIM in a customer message/note: verified quotes make a finding "explicit"; anything else is stored as an AI "interpretation"
 * (quote dropped). willingness_to_pay / pilot_interest without a verified quote are discarded. Unchanged content reuses the stored analysis (no AI call).
 */
export async function analyseConversation(c: Ctx, prospectId: string, o: { force?: boolean; provider?: AiProvider } = {}) {
  rateLimit(`analyse:${c.ws}`, 20, 60_000);
  const t = await getThread(c, prospectId); if (!t.conversation) throw new DomainError("validation", "Record a conversation first.");
  const ms = t.messages.filter((m) => HUMAN.includes(m.kind)); if (!ms.some((m) => m.kind === "reply" || m.kind === "transcript" || m.kind === "note")) throw new DomainError("validation", "Add their reply, a conversation or notes first.");
  let provider; try { provider = o.provider ?? (await getAiProvider(c)); } catch (e) { throw new DomainError("validation", e instanceof Error ? e.message : "AI provider unavailable"); }
  const hash = contentHash(t.messages); const eff = await resolveEffective(c, { companyId: t.prospect.companyId, prospectId, scopes: ["customer_discovery"] }); const questions = await configuredQuestions(c, eff.resolution.filledFields); const qKey = createHash("sha256").update(questions.join("\n")).digest("hex").slice(0, 16);
  if (t.analysis && t.analysis.contentHash === hash && (t.analysis.result as { qKey?: string } | null)?.qKey === qKey && t.analysis.simulated === provider.simulated && !o.force) return { reused: true, analysisId: t.analysis.id };
  const [co] = t.prospect.companyId ? await c.db.select({ n: companies.name }).from(companies).where(eq(companies.id, t.prospect.companyId)) : [];
  const input = { prospect: { role: t.prospect.designation, company: co?.n ?? null }, questions, messages: t.messages.filter((m) => HUMAN.includes(m.kind) || m.kind === "sent").map((m) => ({ id: m.id, kind: m.kind, direction: m.direction, at: m.sentAt.toISOString().slice(0, 10), text: m.body.slice(0, 20_000) })) };
  const p = analysePrompts({ instructionsText: eff.resolution.compiledText, input });
  const r = await runStructured({ agent: "discovery.analyse", ...p, schema: AnalysisSchema, maxOutputTokens: 10_000, timeoutMs: 120_000, forceRefresh: o.force, cacheSalt: hash + qKey }, provider, { store: dbAiStore(c) });
  // Attribution: replies are the customer's own words. In a pasted conversation only the customer's LABELLED turns count; unlabelled pastes and your own notes can't prove who spoke.
  const sender = await defaultSender(c); const cn = [t.prospect.displayName, t.prospect.firstName, t.prospect.lastName, t.prospect.email?.split("@")[0]].filter(Boolean) as string[];
  const sources = ms.map((m) => { if (m.kind === "reply") return { id: m.id, n: normalizeForMatch(m.body), attributed: true }; if (m.kind === "transcript") { const ct = customerText(splitTurns(m.body, { customerNames: cn, ourNames: [sender?.name ?? ""] })); return { id: m.id, n: normalizeForMatch(ct ?? m.body), attributed: ct !== null }; } return { id: m.id, n: normalizeForMatch(m.body), attributed: false }; });
  const ourOnly = t.messages.filter((m) => m.kind === "transcript").flatMap((m) => splitTurns(m.body, { customerNames: cn, ourNames: [sender?.name ?? ""] }).filter((x) => x.who === "us").map((x) => normalizeForMatch(x.text)));
  type Row = { type: string; statement: string; quote: string | null; kind: string; messageId: string | null };
  const rows = r.data.findings.flatMap((f): Row[] => {
    const q = f.quote?.trim() ?? ""; const nq = normalizeForMatch(q); const src = q.length >= 8 ? sources.find((m) => m.n.includes(nq)) : undefined; const ours = ourOnly.some((x) => x.includes(nq)) && !src?.attributed;
    if ((f.category === "willingness_to_pay" || f.category === "pilot_interest") && !src?.attributed) return [];   // only when the customer demonstrably said it
    if (f.category === "next_question") return [{ type: f.category, statement: f.statement, quote: null, kind: "interpretation", messageId: null }];
    if (ours) return [{ type: f.category, statement: f.statement, quote: null, kind: "interpretation", messageId: null }];   // the quote is the SENDER's own line – never attributed to the customer
    return [{ type: f.category, statement: f.statement, quote: src ? q : null, kind: !src ? "interpretation" : src.attributed ? "explicit" : "unattributed", messageId: src?.id ?? null }];
  });
  // Per-question answers count only with a verbatim customer quote; classes never overwrite a rule/user class.
  const qa = r.data.questionAnswers.filter((x) => questions.some((q) => normalizeForMatch(q) === normalizeForMatch(x.question))).map((x) => { const q = x.quote?.trim() ?? ""; const src = q.length >= 8 ? sources.find((m) => m.attributed && m.n.includes(normalizeForMatch(q))) : undefined; return { question: questions.find((k) => normalizeForMatch(k) === normalizeForMatch(x.question))!, status: x.status, summary: x.summary, quote: src ? q : null, messageId: src?.id ?? null, verified: x.status === "not_answered" || !!src }; });
  const vq = (q: string | null | undefined) => { const t = q?.trim() ?? ""; return t.length >= 8 && sources.some((m) => m.attributed && m.n.includes(normalizeForMatch(t))) ? t : null; };   // quotes are kept only when verbatim in a customer-attributed message
  const detail = { workflow: r.data.workflow.map((w) => ({ step: w.step, quote: vq(w.quote) })), painDetails: r.data.painDetails.map((p) => ({ ...p, quote: vq(p.quote) })), fit: r.data.fit ?? null, signals: r.data.signals ?? null, crm: r.data.crm ? { usesAny: r.data.crm.usesAny, tools: r.data.crm.tools.filter((x) => sources.some((m) => m.attributed && m.n.includes(normalizeForMatch(x)))), loves: r.data.crm.loves.map((x) => ({ point: x.point, quote: vq(x.quote) })), frictions: r.data.crm.frictions.map((x) => ({ point: x.point, quote: vq(x.quote) })) } : null, keyQuotes: r.data.keyQuotes.map(vq).filter((x): x is string => !!x) };
  const analysisId = await c.db.transaction(async (tx) => {
    for (const k of r.data.messageClasses) { const m = ms.find((x) => x.id === k.messageId && (x.kind === "reply" || x.kind === "transcript")); if (m && m.classSource !== "rule" && m.classSource !== "user") await tx.update(conversationMessages).set({ responseClass: k.class, classSource: provider.simulated ? "mock" : "ai", classConfidence: k.confidence }).where(eq(conversationMessages.id, m.id)); }
    await tx.delete(discoveryFindings).where(and(eq(discoveryFindings.workspaceId, c.ws), eq(discoveryFindings.conversationId, t.conversation!.id)));
    const [a] = await tx.insert(conversationAnalyses).values({ workspaceId: c.ws, conversationId: t.conversation!.id, contentHash: hash, summary: r.data.summary, result: { unknowns: r.data.unknowns, qKey, questionAnswers: qa, detail }, provider: provider.id, model: r.model, simulated: provider.simulated }).returning();
    for (const f of rows) await tx.insert(discoveryFindings).values({ workspaceId: c.ws, conversationMessageId: f.messageId, prospectId, conversationId: t.conversation!.id, analysisId: a.id, simulated: provider.simulated, type: f.type, statement: f.statement, evidenceQuote: f.quote, kind: f.kind });
    return a.id;
  });
  return { reused: false, analysisId, dropped: r.data.findings.length - rows.length };
}

/** Configured discovery questions: active rows in the questions table plus lines of the "discovery.questions" instruction field (deduplicated, max 10). */
export async function configuredQuestions(c: Ctx, filled: { key: string; value: string }[]): Promise<string[]> {
  const rows = await c.db.select({ t: discoveryQuestions.text }).from(discoveryQuestions).where(and(eq(discoveryQuestions.workspaceId, c.ws), eq(discoveryQuestions.active, true)));
  const lines = (filled.find((f) => f.key === "discovery.questions")?.value ?? "").split(/\n+/).map((s) => s.replace(/^[\s\-*\d.)]+/, "").trim());
  const seen = new Set<string>(); return [...rows.map((r) => r.t), ...lines].filter((q) => q.length >= 8 && !seen.has(normalizeForMatch(q)) && !!seen.add(normalizeForMatch(q))).slice(0, 10);
}

/** Situational guidance for the reply writer. Honest by construction: we are students doing research, not selling. */
function playbookHint(body: string): string {
  const b = body.toLowerCase(); const h: string[] = [];
  if (/who (are|is) (you|behind)|what is this|are you (selling|a vendor)|selling (anything|something)/.test(b)) h.push("They asked who we are or whether we sell. Answer plainly: we are students doing research and are not selling anything.");
  if (/send (me )?(the )?(questions|them)|in writing/.test(b)) h.push("They asked for the questions in writing. List 3 to 5 short questions drawn from the configured discovery questions, nothing else.");
  if (/\b(no time|too busy|zoom|call)\b/.test(b)) h.push("Offer the easiest way to answer: a two line email reply, no call needed.");
  return h.length ? "\n\nREPLY PLAYBOOK: " + h.join(" ") : "";
}

/** A personalised next reply from the conversation. Suppressed contacts and blocked instructions refuse. Nothing is stored or sent – copy only. */
export async function suggestReply(c: Ctx, prospectId: string, o: { provider?: AiProvider } = {}) {
  rateLimit(`reply:${c.ws}`, 20, 60_000);
  const t = await getThread(c, prospectId); if (!t.messages.length) throw new DomainError("validation", "Record their reply first.");
  const elig = await contactEligibility(c, prospectId); if (!elig.eligible) throw new DomainError("conflict", `Can't write to this contact: ${elig.reasons[0] ?? "not eligible"}`);
  const lastReply = [...t.messages].reverse().find((m) => m.direction === "inbound");
  if (lastReply && (lastReply.responseClass === "not_interested" || lastReply.responseClass === "opt_out")) return { reply: "Understood, thank you for letting me know. I won't contact you again.", rationale: "They declined. Send only a short courtesy, then mark them do-not-contact.", simulated: false, channel: (lastReply.channel === "linkedin" ? "linkedin" : "email") as "email" | "linkedin" };
  let provider; try { provider = o.provider ?? (await getAiProvider(c)); } catch (e) { throw new DomainError("validation", e instanceof Error ? e.message : "AI provider unavailable"); }
  const last = t.messages[t.messages.length - 1]; const channel = last.channel === "linkedin" ? "linkedin" : "email";
  const eff = await resolveEffective(c, { companyId: t.prospect.companyId, prospectId, scopes: [channel, "follow_up", "customer_discovery"] });
  if (eff.resolution.status === "blocked") throw new DomainError("conflict", `Instruction conflict: ${eff.resolution.blockingReasons[0] ?? "resolve it in AI Instructions"}`);
  const sender = await defaultSender(c); const [co] = t.prospect.companyId ? await c.db.select({ n: companies.name }).from(companies).where(eq(companies.id, t.prospect.companyId)) : [];
  const p = replyPrompts({ instructionsText: eff.resolution.compiledText, input: { recipient: { firstName: t.prospect.firstName ?? t.prospect.displayName?.split(/\s+/)[0] ?? null, role: t.prospect.designation, company: co?.n ?? null }, sender: sender ? { name: sender.name, designation: sender.designation, organisation: sender.organisation } : null, channel, messages: t.messages.slice(-12).map((m) => ({ direction: m.direction, kind: m.kind, at: m.sentAt.toISOString().slice(0, 10), text: m.body.slice(0, 6000) })), analysisSummary: t.analysis?.summary ?? null, businessContext: productText(eff.resolution).slice(0, 1500) + playbookHint(lastReply?.body ?? "") } });
  const r = await runStructured({ agent: "inbox.reply", ...p, schema: ReplySchema, maxOutputTokens: 2000, timeoutMs: 60_000, cacheSalt: contentHash(t.messages) }, provider, { store: dbAiStore(c) });
  return { reply: r.data.reply, rationale: r.data.rationale, simulated: provider.simulated, channel };
}
export type { Category };

/** Read-only account context for the inbox side drawer: who they are, what we sent, and whether outreach is allowed. */
export async function accountContext(c: Ctx, prospectId: string) {
  const [p] = await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, prospectId))); if (!p) return null;
  const [co] = p.companyId ? await c.db.select({ name: companies.name, industry: companies.industry, domain: companies.domain, id: companies.id }).from(companies).where(eq(companies.id, p.companyId)) : [];
  const sent = await c.db.select({ at: conversationMessages.sentAt }).from(conversationMessages).innerJoin(conversations, eq(conversations.id, conversationMessages.conversationId)).where(and(eq(conversations.workspaceId, c.ws), eq(conversations.prospectId, prospectId), eq(conversationMessages.kind, "sent"))).orderBy(desc(conversationMessages.sentAt));
  const elig = await contactEligibility(c, prospectId);
  return { role: p.designation, status: p.engagementStatus, company: co ?? null, sends: sent.length, lastSent: sent[0]?.at ?? null, eligible: elig.eligible, reasons: elig.reasons };
}
