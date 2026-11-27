import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { conversationMessages, discoveryFindings, aiChatMessages } from "@/db/schema";
import { addMessage, analyseConversation, getThread, suggestReply } from "@/server/conversations/service";
import { insights } from "@/server/conversations/insights";
import { ask } from "@/server/conversations/chat";
import { suppressProspect } from "@/server/services/suppression";
import { createProspect } from "@/server/services/prospects";
import { createCompany } from "@/server/services/companies";
import { MockProvider } from "@/lib/ai/mock";
import { ctxOf } from "./crm-helpers";
import { scripted } from "./research-helpers";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const REPLY = "We use HubSpot and a lot of spreadsheets. Scheduling posts across channels is very time-consuming for us.\nHonestly I would not trust AI to write in our brand voice.";
async function person(name = "Jane Doe", industry = "Retail") { const co = await createCompany(c, { name: `${name} Co`, industry }); return createProspect(c, { displayName: name, firstName: name.split(" ")[0], designation: "Head of Marketing", companyId: co.id, email: `${name.split(" ")[0].toLowerCase()}@${name.split(" ")[0].toLowerCase()}-co.test` }); }
const analyser = (findings: object[]) => { const p = scripted({ "discovery.analyse": () => ({ summary: "S", findings, unknowns: ["budget"] }), "inbox.reply": () => ({ reply: "Thanks Jane.", rationale: "r" }) }); return p; };
const at = new Date("2026-01-05T10:00:00Z");

describe("permanent deletion", () => {
  it("a prospect with analysed conversations can be permanently deleted (its findings go with it)", async () => {
    const p = await person(); await addMessage(c, { prospectId: p.id, channel: "email", kind: "reply", body: REPLY, occurredAt: at }); await analyseConversation(c, p.id, { provider: analyser([{ category: "tool", statement: "Uses HubSpot", quote: "We use HubSpot and a lot of spreadsheets." }]) });
    expect(await db.select().from(discoveryFindings)).not.toHaveLength(0);
    const { setProspectsArchived, deleteProspectPermanently } = await import("@/server/services/prospects"); await setProspectsArchived(c, [p.id], true); await deleteProspectPermanently(c, p.id, p.displayName ?? "");
    expect(await db.select().from(discoveryFindings)).toHaveLength(0); expect(await db.select().from(conversationMessages)).toHaveLength(0);
  });
});

describe("inbox", () => {
  it("stores customer text verbatim, supports several entries/channels, rejects future dates, and marks the contact as replied", async () => {
    const p = await person(); const raw = "  Hi,\r\nline two  \n\n  "; const m = await addMessage(c, { prospectId: p.id, channel: "email", kind: "reply", body: raw, occurredAt: at });
    expect(m.body).toBe(raw); await addMessage(c, { prospectId: p.id, channel: "linkedin", kind: "note", body: "call notes", occurredAt: at });
    const t = await getThread(c, p.id); expect(t.messages.map((x) => [x.kind, x.channel])).toEqual([["reply", "email"], ["note", "linkedin"]]); expect(t.prospect.engagementStatus).toBe("replied");
    await expect(addMessage(c, { prospectId: p.id, channel: "email", kind: "reply", body: "x", occurredAt: new Date(Date.now() + 86_400_000) })).rejects.toThrow(/future/); await expect(addMessage(c, { prospectId: p.id, channel: "email", kind: "bad", body: "x", occurredAt: at })).rejects.toThrow();
  });
  it("suggested replies refuse suppressed contacts and never store or send anything", async () => {
    const p = await person(); await addMessage(c, { prospectId: p.id, channel: "email", kind: "reply", body: REPLY, occurredAt: at });
    const w = analyser([]); const r = await suggestReply(c, p.id, { provider: w }); expect(r.reply).toBe("Thanks Jane."); expect(await db.select().from(conversationMessages)).toHaveLength(1);
    await suppressProspect(c, p.id, { reason: "asked to stop" }); await expect(suggestReply(c, p.id, { provider: w })).rejects.toThrow(/Can't write/);
  });
});

describe("analysis", () => {
  it("verified quotes are 'explicit'; invented quotes become AI interpretations; unevidenced willingness-to-pay/pilot interest is discarded; unchanged content is reused", async () => {
    const p = await person(); await addMessage(c, { prospectId: p.id, channel: "email", kind: "reply", body: REPLY, occurredAt: at });
    const w = analyser([{ category: "tool", statement: "Uses HubSpot", quote: "We use HubSpot and a lot of spreadsheets." }, { category: "pain_point", statement: "Posting is slow", quote: "Customers say posting takes forever and costs us $5000" }, { category: "willingness_to_pay", statement: "Would pay", quote: "I would happily pay $500 a month" }, { category: "pilot_interest", statement: "Wants a pilot", quote: null }, { category: "next_question", statement: "How do you plan posts?" }]);
    const r = await analyseConversation(c, p.id, { provider: w }); expect(r).toMatchObject({ reused: false, dropped: 2 });
    const f = await db.select().from(discoveryFindings); const by = Object.fromEntries(f.map((x) => [x.type, x])); expect(by.tool).toMatchObject({ kind: "explicit", evidenceQuote: "We use HubSpot and a lot of spreadsheets." }); expect(by.tool.conversationMessageId).toBeTruthy();
    expect(by.pain_point).toMatchObject({ kind: "interpretation", evidenceQuote: null }); expect(by.willingness_to_pay).toBeUndefined(); expect(by.pilot_interest).toBeUndefined(); expect(by.next_question.kind).toBe("interpretation");
    expect(await analyseConversation(c, p.id, { provider: w })).toMatchObject({ reused: true }); expect(w.calls["discovery.analyse"]).toBe(1);
    await addMessage(c, { prospectId: p.id, channel: "email", kind: "reply", body: "One more thing.", occurredAt: at }); expect((await getThread(c, p.id)).stale).toBe(true); expect(await analyseConversation(c, p.id, { provider: w })).toMatchObject({ reused: false }); expect(w.calls["discovery.analyse"]).toBe(2);
  });
});

describe("speaker attribution in pasted conversations", () => {
  it("only the customer's labelled turns become 'customer said'; the sender's own lines and unlabelled pastes never do", async () => {
    const p = await person("Jane Doe"); const talk = "Sam Rivera: Do you struggle with scheduling posts manually every week?\nJane Doe: We use HubSpot and spreadsheets for everything right now.\nSam Rivera: I think budget is the real blocker for most teams.";
    await addMessage(c, { prospectId: p.id, channel: "linkedin", kind: "transcript", body: talk, occurredAt: at });
    const w = analyser([{ category: "tool", statement: "Uses HubSpot", quote: "We use HubSpot and spreadsheets for everything right now." }, { category: "pain_point", statement: "Scheduling is manual", quote: "Do you struggle with scheduling posts manually every week?" }, { category: "objection", statement: "Budget blocks teams", quote: "budget is the real blocker for most teams" }]);
    await (await import("@/server/outreach/senders")).saveSender(c, { label: "Main", name: "Sam Rivera" }); await analyseConversation(c, p.id, { provider: w });
    const by = Object.fromEntries((await db.select().from(discoveryFindings)).map((x) => [x.type, x])); expect(by.tool.kind).toBe("explicit"); expect(by.pain_point).toMatchObject({ kind: "interpretation", evidenceQuote: null }); expect(by.objection).toMatchObject({ kind: "interpretation", evidenceQuote: null });
    const q = await person("Kim Lo"); await addMessage(c, { prospectId: q.id, channel: "email", kind: "transcript", body: "Honestly spreadsheets are what we rely on.", occurredAt: at }); await analyseConversation(c, q.id, { provider: analyser([{ category: "tool", statement: "Spreadsheets", quote: "spreadsheets are what we rely on" }]) });
    expect((await db.select().from(discoveryFindings).where(eq(discoveryFindings.prospectId, q.id)))[0].kind).toBe("unattributed");
  });
});

describe("insights and chat", () => {
  async function seed() {
    const a = await person("Ann Lee", "Retail"); const b = await person("Bob Ray", "SaaS"); const d = await person("Cy Dow", "SaaS");
    for (const [p, quote] of [[a, "We use HubSpot and a lot of spreadsheets."], [b, "We use HubSpot and a lot of spreadsheets."]] as const) { await addMessage(c, { prospectId: p.id, channel: "email", kind: "sent", body: "hello", occurredAt: at }); await addMessage(c, { prospectId: p.id, channel: "email", kind: "reply", body: `${quote} also we use HubSpot daily`, occurredAt: at }); await analyseConversation(c, p.id, { provider: analyser([{ category: "tool", statement: "Uses HubSpot", quote }, { category: "tool", statement: "uses hubspot", quote: "also we use HubSpot daily" }]) }); }
    await addMessage(c, { prospectId: d.id, channel: "email", kind: "sent", body: "hello", occurredAt: at }); return { a, b, d };
  }
  it("counts DISTINCT respondents, defines reply rate honestly, filters, and hides simulated findings by default", async () => {
    await seed(); const i = await insights(c); expect(i.counts).toMatchObject({ prospectsContacted: 3, respondents: 2, meaningful: 2 }); expect(i.replyRate).toMatchObject({ respondents: 2, contacted: 3, unlinked: 0, pct: 67 });
    expect(i.tools).toEqual([{ label: "uses hubspot", count: 2 }]);   // 2 people, 4 findings → counted once per person
    expect((await insights(c, { industry: "SaaS" })).counts).toMatchObject({ prospectsContacted: 2, respondents: 1 }); expect((await insights(c, { category: "tool" })).drill).toHaveLength(4);
  });
  it("reply rate uses unique CONTACTED people only; replies from never-contacted people are reported separately", async () => {
    await seed(); const e = await person("Eve Fox", "SaaS"); await addMessage(c, { prospectId: e.id, channel: "email", kind: "reply", body: "Unsolicited reply from someone never contacted.", occurredAt: at });
    const i = await insights(c); expect(i.counts).toMatchObject({ prospectsContacted: 3, respondents: 3 }); expect(i.replyRate).toMatchObject({ respondents: 2, contacted: 3, unlinked: 1, pct: 67 });
  });
  it("chat answers only from retrieved sources: invented citations are dropped, the sample size is passed, history persists, and empty data says so", async () => {
    expect((await ask(c, { question: "What are the most common pain points?" }, { provider: new MockProvider() })).sessionId).toBeTruthy(); let m = (await db.select().from(aiChatMessages)).find((x) => x.role === "assistant")!; expect(m.content).toMatch(/no stored evidence/i);
    await seed(); let seen = ""; const w = scripted({ "chat.answer": ({ user }) => { seen = user; return { answer: "Tools: HubSpot [S1]. Also [S99].", citations: ["S1", "S99"] }; } });
    const r = await ask(c, { question: "What tools are customers currently using?" }, { provider: w }); const j = JSON.parse(seen) as { sources: { ref: string; text: string }[]; stats: { sampleSize: number } };
    expect(j.sources.length).toBeLessThanOrEqual(30); expect(j.stats.sampleSize).toBe(2); expect(j.sources[0].text).toMatch(/HubSpot/);
    m = (await db.select().from(aiChatMessages).where(eq(aiChatMessages.id, r.messageId)))[0]; expect((m.citations as { sources: { ref: string }[] }).sources.map((s) => s.ref)).toEqual(["S1"]);
    await ask(c, { sessionId: r.sessionId, question: "And what else?" }, { provider: w }); expect(await db.select().from(aiChatMessages).where(eq(aiChatMessages.sessionId, r.sessionId))).toHaveLength(4);
  });
});
