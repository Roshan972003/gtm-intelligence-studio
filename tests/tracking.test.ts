import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { aiChatMessages, conversationAnalyses, conversationMessages, discoveryQuestions, gmailSends, integrationCredentials, outreachEvents, prospects } from "@/db/schema";
import { addMessage, analyseConversation } from "@/server/conversations/service";
import { drillResponses, outreachMetrics } from "@/server/conversations/metrics";
import { exportCsv } from "@/server/conversations/exports";
import { ask } from "@/server/conversations/chat";
import { sendViaGmail } from "@/server/integrations/gmail";
import { openTrackingState, recordOpen, setOpenTracking } from "@/server/integrations/tracking";
import { encryptJson } from "@/server/integrations/crypto";
import { GET as pixel } from "@/app/api/t/[token]/route";
import { detectAutoReply, detectBounce } from "@/lib/discovery/classify";
import { generatePackage } from "@/server/outreach/generate";
import { approveDraft, getDraft, getVersion, hashContent } from "@/server/outreach/drafts";
import { createCompany } from "@/server/services/companies";
import { createProspect } from "@/server/services/prospects";
import { contactEligibility } from "@/server/services/suppression";
import { dbAiStore } from "@/server/ai/provider";
import { ctxOf } from "./crm-helpers";
import { liveWriter, seed } from "./outreach-helpers";
import { scripted } from "./research-helpers";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const H = 3600_000; const t0 = new Date("2026-03-02T09:00:00Z");   // a Monday
async function person(n: string, o: { industry?: string; designation?: string } = {}) { const co = await createCompany(c, { name: `${n} Co`, industry: o.industry ?? "Retail" }); return createProspect(c, { firstName: n, displayName: n, email: `${n.toLowerCase()}@${n.toLowerCase()}-co.test`, designation: o.designation ?? "Head of Marketing", companyId: co.id }); }
const sent = async (id: string, at = t0, channel = "email") => { await db.insert(outreachEvents).values({ workspaceId: c.ws, prospectId: id, channel, type: "manually_sent", occurredAt: at, content: "x" }); };
const reply = (id: string, body: string, at: Date, ext: { responseClass?: string; classSource?: string } = {}, kind = "reply") => addMessage(c, { prospectId: id, channel: "email", kind, body, occurredAt: at }, ext.responseClass ? ext : { externalId: undefined } as never);

describe("outreach metrics", () => {
  it("uses unique contacted prospects as denominators, keeps message-level counts separate, and excludes automatic replies, bounces and unlinked responders from human response rates", async () => {
    const [a, b, d, e] = [await person("Ana"), await person("Ben"), await person("Cleo"), await person("Dan")]; for (const p of [a, b, d]) await sent(p.id); await sent(a.id, new Date(t0.getTime() + 24 * H));   // Ana was sent twice
    await reply(a.id, "We plan campaigns in spreadsheets and it takes days to get approval.", new Date(t0.getTime() + 5 * H), { responseClass: "answered_discovery", classSource: "ai" });
    await reply(a.id, "One more thought about approvals.", new Date(t0.getTime() + 30 * H), { responseClass: "partial_answer", classSource: "ai" });   // second human reply, same person
    await reply(b.id, "Out of office until Monday.", new Date(t0.getTime() + 1 * H), { responseClass: "automatic_reply", classSource: "rule" }, "auto_reply");
    await reply(d.id, "Delivery failed: address not found", new Date(t0.getTime() + 1 * H), { responseClass: "bounce", classSource: "rule" }, "bounce");
    await reply(e.id, "Hi, who is this? (never contacted by us)", new Date(t0.getTime() + 2 * H), { responseClass: "answered_discovery", classSource: "ai" });
    const m = await outreachMetrics(c);
    expect(m.n).toMatchObject({ contacted: 3, sentMessages: 4, humanRespondents: 1, unlinkedRespondents: 1 });
    expect(m.rates.humanReply).toMatchObject({ n: 1, pct: 33 }); expect(m.rates.discoveryAnswer).toMatchObject({ n: 1, pct: 33 }); expect(m.rates.actionable.n).toBe(1); expect(m.rates.bounce).toMatchObject({ n: 1 }); expect(m.rates.autoReply).toMatchObject({ n: 1 });
    expect(m.message).toMatchObject({ sent: 4, humanReplies: 3, autoReplies: 1 });   // message-level: two Ana replies + Dan's; the unique-prospect rate is separate
    expect(m.funnel.map((s) => [s.key, s.n])).toEqual([["contacted", 3], ["accepted", 0], ["replied", 1], ["answered", 1], ["actionable", 1], ["pilot", 0]]);
    expect(m.responseTime).toMatchObject({ n: 1, avgHours: 5 }); expect(m.rates.estOpen).toMatchObject({ available: false, pct: null });
    expect(m.missing.openTracking).toMatch(/Unavailable/); expect(m.notes.join(" ")).toMatch(/observational/i);
  });
  it("ignores simulated (mock) classes in real metrics, applies filters, and drills down to the verbatim responses", async () => {
    const a = await person("Ana", { industry: "Retail" }); const b = await person("Ben", { industry: "Fintech", designation: "CMO" }); await sent(a.id); await sent(b.id, t0, "linkedin");
    await reply(a.id, "Yes we use HubSpot and spreadsheets.", new Date(t0.getTime() + 2 * H), { responseClass: "answered_discovery", classSource: "mock" }); await reply(b.id, "Happy to trial something.", new Date(t0.getTime() + 3 * H), { responseClass: "pilot_interest", classSource: "ai" });
    expect((await outreachMetrics(c)).rates.discoveryAnswer.n).toBe(0); expect((await outreachMetrics(c, { sim: true })).rates.discoveryAnswer.n).toBe(1); expect((await outreachMetrics(c)).missing.unclassifiedReplies).toBe(1);
    const fin = await outreachMetrics(c, { industry: "Fintech" }); expect(fin.n.contacted).toBe(1); expect(fin.funnel.find((s) => s.key === "pilot")!.n).toBe(1);
    expect((await outreachMetrics(c, { channel: "linkedin" })).n.contacted).toBe(1); expect((await outreachMetrics(c, { from: "2026-04-01" })).n.contacted).toBe(0);
    const rows = await drillResponses(c, {}, "pilot_interest"); expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ who: "Ben", text: "Happy to trial something." });   // original wording
    expect((await drillResponses(c, {}, "unclassified")).map((r) => r.who)).toEqual(["Ana"]);
    expect((await outreachMetrics(c)).byIndustry.find((g) => g.label === "Fintech")).toMatchObject({ contacted: 1, replied: 1, lowSample: true });
  });
  it("records opt-outs as a class, suppresses the contact, and never counts them as actionable", async () => {
    const a = await person("Ana"); await sent(a.id); const msg = await reply(a.id, "Please remove me from your list.", new Date(t0.getTime() + H));
    expect(msg).toMatchObject({ responseClass: "opt_out", classSource: "rule" }); expect((await contactEligibility(c, a.id)).eligible).toBe(false);
    const m = await outreachMetrics(c); expect(m.rates.optOut.n).toBe(1); expect(m.rates.actionable.n).toBe(0); expect(m.rates.humanReply.n).toBe(1);
  });
  it("classifies bounces and automatic replies deterministically (permanent vs temporary failure)", () => {
    expect(detectBounce("Mail Delivery Subsystem <mailer-daemon@googlemail.com>", "Delivery Status Notification (Failure)", "550 5.1.1 The email account does not exist")).toEqual({ bounce: true, hard: true });
    expect(detectBounce("mailer-daemon@x.com", "Delivery Status Notification (Delay)", "Mailbox full, try again later 4.2.2")).toEqual({ bounce: true, hard: false }); expect(detectBounce("ana@x.com", "Re: hello", "550 is a number")).toEqual({ bounce: false, hard: false });
    expect(detectAutoReply((n) => (n === "auto-submitted" ? "auto-replied" : ""), "Re: hi")).toBe(true); expect(detectAutoReply(() => "", "Automatic reply: Out of office")).toBe(true); expect(detectAutoReply((n) => (n === "auto-submitted" ? "no" : ""), "Re: hi")).toBe(false);
  });
});

describe("question mapping and classification via the analysis call", () => {
  const T = "We plan campaigns in spreadsheets and approvals through Slack take days.";
  it("maps answers to configured questions only with verbatim customer quotes, classifies replies, reuses the cache and never overwrites rule classes", async () => {
    const a = await person("Ana"); await sent(a.id); await db.insert(discoveryQuestions).values([{ workspaceId: c.ws, text: "How does your team plan campaigns today?" }, { workspaceId: c.ws, text: "Which tools do you rely on for reporting?" }]);
    const r1 = await reply(a.id, T, new Date(t0.getTime() + H)); const opt = await reply(a.id, "Also, unsubscribe me later please", new Date(t0.getTime() + 2 * H));
    const p = scripted({ "discovery.analyse": ({ user }) => { const i = JSON.parse(user) as { questions: string[]; messages: { id: string; kind: string }[] }; return { summary: "s", findings: [], unknowns: [], messageClasses: i.messages.filter((m) => m.kind === "reply").map((m) => ({ messageId: m.id, class: "answered_discovery", confidence: "high" })), questionAnswers: [{ question: i.questions[0], status: "answered", summary: "spreadsheets + Slack", quote: "approvals through Slack take days" }, { question: i.questions[1], status: "answered", summary: "invented", quote: "we love Looker dashboards" }, { question: "Not a configured question?", status: "answered", summary: "x", quote: null }] }; } });
    await analyseConversation(c, a.id, { provider: p }); const [an] = await db.select().from(conversationAnalyses); const qa = (an.result as { questionAnswers: { question: string; verified: boolean; quote: string | null; status: string }[] }).questionAnswers;
    expect(qa).toHaveLength(2); expect(qa[0]).toMatchObject({ verified: true, quote: "approvals through Slack take days" }); expect(qa[1]).toMatchObject({ verified: false, quote: null });   // fabricated quote → unverified; unknown question dropped
    const rows = await db.select().from(conversationMessages); expect(rows.find((m) => m.id === r1!.id)).toMatchObject({ responseClass: "answered_discovery", classSource: "ai" }); expect(rows.find((m) => m.id === opt!.id)).toMatchObject({ responseClass: "opt_out", classSource: "rule" });
    const q = (await outreachMetrics(c)).questions; expect(q.find((x) => x.question.startsWith("How does"))).toMatchObject({ analysed: 1, answered: 1 }); expect(q.find((x) => x.question.startsWith("Which tools"))).toMatchObject({ unverified: 1, answered: 0 });
    expect((await analyseConversation(c, a.id, { provider: p })).reused).toBe(true); expect(p.calls["discovery.analyse"]).toBe(1);   // cached
    await db.insert(discoveryQuestions).values({ workspaceId: c.ws, text: "What would stop you adopting AI?" }); expect((await analyseConversation(c, a.id, { provider: p })).reused).toBe(false);   // a new configured question re-runs it
  });
});

/* ------------------------------------------------------------------ open tracking ------------------------------------------------------------------ */
const ENV = { INTEGRATION_ENCRYPTION_KEY: "k", DRY_RUN: "false", GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b" } as unknown as NodeJS.ProcessEnv;
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
async function approvedDraft() {
  await db.insert(integrationCredentials).values({ workspaceId: c.ws, provider: "gmail", accountEmail: "me@signal.test", scopes: "x", tokens: encryptJson({ access: "t", refresh: "r", expiresAt: Date.now() + 3600_000 }, ENV) });
  const s = await seed(c, { publishBusiness: true, evidence: false }); const GOOD = "Hi Priya,\n\nI'm researching how marketing teams plan and coordinate campaign work across channels, and I'm trying to understand what that looks like day to day. How does your team plan and coordinate campaign work today?\n\nThanks,";
  const r = await generatePackage(c, { prospectId: s.pr.id, kinds: ["email"], variations: 1, refine: false }, { provider: liveWriter({ gen: () => ({ candidates: [{ body: GOOD }] }) }), store: dbAiStore(c) }); if (!r.ok) throw new Error("blocked"); await approveDraft(c, r.draftIds[0]);
  const d = await getDraft(c, r.draftIds[0]); const v = await getVersion(c, d.currentVersionId!); return { s, id: d.id, hash: hashContent(v.subject, v.body) };
}
const gm = () => { const bodies: string[] = []; const f = (async (u: string | URL, init?: RequestInit) => { if (String(u).endsWith("/messages/send")) { bodies.push(Buffer.from(JSON.parse(String(init!.body)).raw, "base64url").toString()); return json({ id: "m1", threadId: "t1" }); } return json({}); }) as typeof fetch; return { f, bodies }; };
describe("optional open tracking", () => {
  it("is off by default and unavailable without a public HTTPS address; no pixel is ever added then", async () => {
    expect(await openTrackingState(c, ENV)).toEqual({ enabled: false, available: false, active: false }); await expect(setOpenTracking(c, true, ENV)).rejects.toThrow(/unavailable/); await expect(setOpenTracking(c, true, { OPEN_TRACKING_BASE_URL: "http://insecure.test" } as never)).rejects.toThrow();
    const a = await approvedDraft(); const g = gm(); await sendViaGmail(c, { draftId: a.id, confirmHash: a.hash, confirmed: true }, ENV, g.f); expect(g.bodies[0]).not.toMatch(/text\/html|<img/); const [row] = await db.select().from(gmailSends); expect(row).toMatchObject({ tracked: false, openToken: null });
  });
  it("when enabled adds an opaque-token pixel, records only timestamps and a counter, ignores instant prefetches, and labels results as estimates", async () => {
    const env = { ...ENV, OPEN_TRACKING_BASE_URL: "https://track.example.test/" } as unknown as NodeJS.ProcessEnv; await setOpenTracking(c, true, env); expect(await openTrackingState(c, env)).toMatchObject({ active: true });
    const a = await approvedDraft(); const g = gm(); await sendViaGmail(c, { draftId: a.id, confirmHash: a.hash, confirmed: true }, env, g.f);
    const [row] = await db.select().from(gmailSends); expect(row.tracked).toBe(true); expect(row.openToken).toMatch(/^[a-f0-9]{32}$/); const mime = g.bodies[0]; expect(mime).toMatch(/multipart\/alternative/); const html = Buffer.from(mime.split("text/html")[1].split("\r\n\r\n")[1].split("\r\n--")[0].replace(/\r\n/g, ""), "base64").toString(); expect(html).toContain(`https://track.example.test/api/t/${row.openToken}`); expect(html).not.toContain(a.s.pr.id); expect(html).not.toContain("priya@");   // opaque: no ids or addresses in the URL
    expect(await recordOpen(db, row.openToken!, new Date(row.sentAt!.getTime() + 3000))).toBe(false);   // scanner prefetch right after delivery
    expect(await recordOpen(db, "not-a-token")).toBe(false); expect(await recordOpen(db, row.openToken!, new Date(row.sentAt!.getTime() + 60_000))).toBe(true); expect(await recordOpen(db, row.openToken!, new Date(row.sentAt!.getTime() + 120_000))).toBe(true);
    expect((await db.select().from(gmailSends))[0]).toMatchObject({ openCount: 2 }); const m = await outreachMetrics(c, {}, env); expect(m.rates.estOpen).toMatchObject({ available: true, enabled: true, n: 1, of: 1, pct: 100 }); expect(m.funnel.some((s) => s.key === "opened")).toBe(true);
    const res = await pixel(new Request("http://x"), { params: Promise.resolve({ token: row.openToken! }) }); expect(res.headers.get("content-type")).toBe("image/gif"); expect((await pixel(new Request("http://x"), { params: Promise.resolve({ token: "0".repeat(32) }) })).status).toBe(200);   // same answer for unknown tokens
  });
});

/* ------------------------------------------------------------------ chat + exports ------------------------------------------------------------------ */
describe("AI chat with outreach data and CSV exports", () => {
  async function dataset() { const a = await person("Ana"); const b = await person("Ben"); await sent(a.id); await sent(b.id); await reply(a.id, "Scheduling posts across channels is time-consuming for our team.", new Date(t0.getTime() + 4 * H), { responseClass: "answered_discovery", classSource: "ai" }); return { a, b }; }
  it("gives the model outreach stats and verbatim responses to cite, and draws charts only from stored data by series name", async () => {
    await dataset(); let seen: { stats: Record<string, string>; sources: { kind: string; text: string }[]; chartSeries: string[] } | null = null;
    const p = scripted({ "chat.answer": ({ user }) => { seen = JSON.parse(user); return { answer: "1 of 2 contacted prospects replied [S1]. Small sample.", citations: ["S1"], chart: { series: "funnel" } }; } });
    const r = await ask(c, { question: "Show the funnel and what customers said about scheduling" }, { provider: p }); const [msg] = await db.select().from(aiChatMessages).where(eq(aiChatMessages.id, r.messageId));
    expect(seen!.stats).toMatchObject({ humanReplyRate: "50% (1/2)", funnel: expect.stringContaining("Contacted 2") }); expect(seen!.chartSeries).toContain("funnel"); expect(seen!.sources.some((s) => /customer response, verbatim/.test(s.kind) && s.text.includes("time-consuming"))).toBe(true);
    const ch = (msg.citations as { chart: { title: string; data: { label: string; value: number }[] } }).chart; expect(ch.data).toEqual([{ label: "Contacted", value: 2 }, { label: "Accepted by Gmail", value: 0 }, { label: "Human reply", value: 1 }, { label: "Answered discovery", value: 1 }, { label: "Actionable", value: 1 }, { label: "Pilot interest", value: 0 }]);   // exactly the stored funnel
    const bad = scripted({ "chat.answer": () => ({ answer: "x", citations: [], chart: { series: "made_up_numbers" } }) }); const r2 = await ask(c, { question: "chart please" }, { provider: bad }); expect(((await db.select().from(aiChatMessages).where(eq(aiChatMessages.id, r2.messageId)))[0].citations as { chart: unknown }).chart).toBeNull();
  });
  it("exports metrics, question-level answers and insights as CSV with sample sizes and formula-safe cells", async () => {
    const { a } = await dataset(); await db.update(prospects).set({ designation: "=SUM(A1)" }).where(eq(prospects.id, a.id));
    const csv = await exportCsv(c, "metrics", {}); expect(csv.replace(/^\ufeff/, "").split(/\r?\n/)[0]).toBe("section,label,n,of,rate_pct,note"); expect(csv).toContain("Unique human reply rate,1,2,50"); expect(csv).toContain("response time"); expect(csv).not.toMatch(/(^|,)=SUM/m); expect(csv).toContain("'=SUM(A1)");
    expect((await exportCsv(c, "questions", {})).split("\n")[0]).toMatch(/note|question/); expect((await exportCsv(c, "insights", {})).split("\n")[0]).toMatch(/note|category/);
  });
});
