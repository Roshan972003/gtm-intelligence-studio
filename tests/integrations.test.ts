import { reviewQueue } from "@/server/outreach/queue";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { outreachDrafts } from "@/db/schema";
import { apolloPeople, conversationMessages, gmailSends, integrationCredentials, outreachEvents, prospects } from "@/db/schema";
import { estimateReveal, revealSelected, searchPeople } from "@/server/integrations/apollo";
import { finishGmailAuth, reconcileSends, sendViaGmail, startGmailAuth, syncReplies } from "@/server/integrations/gmail";
import { decryptJson, encryptJson } from "@/server/integrations/crypto";
import { detectOptOut, newReplyText } from "@/lib/discovery/optout";
import { generatePackage } from "@/server/outreach/generate";
import { approveDraft, editDraft, getDraft, getVersion, hashContent } from "@/server/outreach/drafts";
import { contactEligibility, suppressEmailValue, suppressProspect } from "@/server/services/suppression";
import { createCompany } from "@/server/services/companies";
import { dbAiStore } from "@/server/ai/provider";
import { ctxOf } from "./crm-helpers";
import { liveWriter, seed } from "./outreach-helpers";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const ENV = { INTEGRATION_ENCRYPTION_KEY: "test-key", APOLLO_API_KEY: "apollo-test", GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec", DRY_RUN: "false" } as unknown as NodeJS.ProcessEnv;
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
const mockFetch = (route: (u: URL, c: Call) => Response | Promise<Response>) => { const calls: Call[] = []; const f = (async (url: string | URL, init?: RequestInit) => { const u = new URL(String(url)); const call = { url: String(url), method: init?.method ?? "GET", headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)), body: init?.body ? String(init.body) : undefined }; calls.push(call); return route(u, call); }) as typeof fetch; return { f, calls }; };

/* ------------------------------------------------------------------ Apollo ------------------------------------------------------------------ */
describe("Apollo", () => {
  const person = { id: "ap1", first_name: "Ana", last_name_obfuscated: "Pe***", title: "VP Marketing", has_email: true, organization: { name: "Linear" } };
  const apollo = (extra: Partial<{ email: string | null; status: string }> = {}) => mockFetch((u) => u.pathname.endsWith("/mixed_people/api_search") ? json({ total_entries: 2, people: [person, { ...person, id: "ap2", first_name: "Bo" }] }) : u.pathname.endsWith("/people/match") ? json({ person: { id: u.searchParams.get("id"), first_name: "Ana", last_name: "Pereira", title: "VP Marketing", email: "email" in extra ? extra.email : "ana@linear-fixture.test", email_status: extra.status ?? "verified", departments: ["marketing"], seniority: "vp" } }) : json({}, 404));
  it("searches with the documented contract (x-api-key, array params, no emails) and caches people", async () => {
    const co = await createCompany(c, { name: "Linear Fixture", website: "https://linear-fixture.test" }); const { f, calls } = apollo();
    const r = await searchPeople(c, { companyId: co.id, titles: ["VP Marketing"], seniorities: ["vp"], department: "marketing" }, ENV, f);
    const u = new URL(calls[0].url); expect(calls[0].headers["x-api-key"]).toBe("apollo-test"); expect(u.pathname).toBe("/api/v1/mixed_people/api_search");
    expect(u.searchParams.getAll("q_organization_domains_list[]")).toEqual(["linear-fixture.test"]); expect(u.searchParams.getAll("person_titles[]")).toEqual(["VP Marketing"]); expect(u.searchParams.getAll("person_seniorities[]")).toEqual(["vp"]);
    expect(r.hits).toHaveLength(2); expect(JSON.stringify(r)).not.toContain("@"); expect(await db.select().from(apolloPeople)).toHaveLength(2);
    await expect(searchPeople(c, { titles: [] }, ENV, f)).rejects.toThrow(/domain/);
  });
  it("reveals only after explicit credit confirmation, never asks for phone/waterfall, creates one contact and never pays twice", async () => {
    const co = await createCompany(c, { name: "Linear Fixture", website: "https://linear-fixture.test" }); const { f, calls } = apollo(); await searchPeople(c, { companyId: co.id }, ENV, f); calls.length = 0;
    expect(await estimateReveal(c, ["ap1", "ap2"])).toMatchObject({ maxCredits: 2 });
    await expect(revealSelected(c, { apolloIds: ["ap1", "ap2"], companyId: co.id, confirmMaxCredits: 0 }, ENV, f)).rejects.toThrow(/Confirm the credit/); expect(calls).toHaveLength(0);
    const r = await revealSelected(c, { apolloIds: ["ap1"], companyId: co.id, confirmMaxCredits: 1 }, ENV, f); expect(r.outcomes[0].result).toBe("created");
    const q = new URL(calls[0].url).searchParams; expect(q.get("reveal_phone_number")).toBe("false"); expect(q.get("run_waterfall_email")).toBe("false"); expect(q.get("run_waterfall_phone")).toBe("false"); expect(q.get("reveal_personal_emails")).toBe("false"); expect(q.get("id")).toBe("ap1");
    const [p] = await db.select().from(prospects); expect(p).toMatchObject({ emailNormalized: "ana@linear-fixture.test", companyId: co.id }); const [row] = await db.select().from(apolloPeople).where(eq(apolloPeople.apolloId, "ap1")); expect(row).toMatchObject({ prospectId: p.id, emailStatus: "verified" });
    const again = await revealSelected(c, { apolloIds: ["ap1"], companyId: co.id, confirmMaxCredits: 0 }, ENV, f); expect(again.outcomes[0].result).toBe("existing"); expect(calls).toHaveLength(1);   // cached: no second Apollo call
    expect(await db.select().from(prospects)).toHaveLength(1);
  });
  it("respects suppression and does not create contacts without a business email", async () => {
    const co = await createCompany(c, { name: "Linear Fixture", website: "https://linear-fixture.test" }); let a = apollo(); await searchPeople(c, { companyId: co.id }, ENV, a.f);
    await suppressEmailValue(c, "ana@linear-fixture.test", { reason: "asked to stop" }); expect((await revealSelected(c, { apolloIds: ["ap1"], companyId: co.id, confirmMaxCredits: 1 }, ENV, a.f)).outcomes[0].result).toBe("suppressed"); expect(await db.select().from(prospects)).toHaveLength(0);
    a = apollo({ email: null }); expect((await revealSelected(c, { apolloIds: ["ap2"], companyId: co.id, confirmMaxCredits: 1 }, ENV, a.f)).outcomes[0].result).toBe("no_email"); expect(await db.select().from(prospects)).toHaveLength(0);
    await expect(revealSelected(c, { apolloIds: ["ap1"], confirmMaxCredits: 1 }, {} as NodeJS.ProcessEnv, a.f)).rejects.toThrow(/APOLLO_API_KEY/);
  });
});

/* ------------------------------------------------------------------ Gmail ------------------------------------------------------------------ */
const GOOD = "Hi Priya,\n\nI'm researching how marketing teams plan and coordinate campaign work across channels, and I'm trying to understand what that looks like day to day. How does your team plan and coordinate campaign work today?\n\nThanks,";
async function connect(account = "me@signal.test", expiresIn = 3600_000) { await db.insert(integrationCredentials).values({ workspaceId: c.ws, provider: "gmail", accountEmail: account, scopes: "x", tokens: encryptJson({ access: "tok", refresh: "ref", expiresAt: Date.now() + expiresIn }, ENV) }); }
async function approved() {
  const s = await seed(c, { publishBusiness: true, evidence: false }); const r = await generatePackage(c, { prospectId: s.pr.id, kinds: ["email"], variations: 1, refine: false }, { provider: liveWriter({ gen: () => ({ candidates: [{ body: GOOD }] }) }), store: dbAiStore(c) }); if (!r.ok) throw new Error("blocked");
  await approveDraft(c, r.draftIds[0]); const d = await getDraft(c, r.draftIds[0]); const v = await getVersion(c, d.currentVersionId!); return { ...s, draftId: d.id, hash: hashContent(v.subject, v.body) };
}
const gmail = (o: { sendFails?: "network" | "500" | "400"; found?: boolean; thread?: unknown } = {}) => mockFetch((u, call) => {
  if (u.pathname.endsWith("/messages/send")) { if (o.sendFails === "network") throw new Error("network down"); if (o.sendFails === "500") return json({}, 500); if (o.sendFails === "400") return json({}, 400); return json({ id: "m1", threadId: "t1" }); }
  if (u.pathname.endsWith("/messages") && call.method === "GET") return json(o.found ? { messages: [{ id: "m1", threadId: "t1" }] } : {});
  if (u.pathname.includes("/threads/")) return json(o.thread ?? { messages: [] });
  return json({}, 404);
});
const sends = () => db.select().from(gmailSends);

describe("Gmail send guards", () => {
  it("needs explicit confirmation of the exact hash, a live approval and an eligible recipient – and DRY_RUN sends nothing", async () => {
    await connect(); const a = await approved(); const { f, calls } = gmail();
    await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: false }, ENV, f)).rejects.toThrow(/Confirm/);
    await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: "0".repeat(64), confirmed: true }, ENV, f)).rejects.toThrow(/changed since you confirmed/);
    const dry = await sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, { ...ENV, DRY_RUN: "true" } as NodeJS.ProcessEnv, f); expect(dry.status).toBe("dry_run"); expect(calls).toHaveLength(0); expect(await sends()).toHaveLength(0);
    expect((await sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, { ...ENV, DRY_RUN: undefined } as NodeJS.ProcessEnv, f)).status).toBe("dry_run");   // DRY_RUN defaults to ON
  });
  it("refuses when the content changed after approval, or the recipient was suppressed after approval", async () => {
    await connect(); const a = await approved(); const { f, calls } = gmail(); const d = await getDraft(c, a.draftId); const v = await getVersion(c, d.currentVersionId!);
    await suppressProspect(c, a.pr.id, { reason: "asked to stop" }); await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, f)).rejects.toThrow(/Not approved|not eligible|suppress/i);
    const body = v.body.replace("day to day", "week to week"); await editDraft(c, a.draftId, { subject: v.subject, body });   // approval is invalidated by the edit
    await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: hashContent(v.subject, body), confirmed: true }, ENV, f)).rejects.toThrow(/Not approved/);   // the user "confirmed" the NEW text, but it was never approved
    expect(calls.filter((x) => x.url.includes("/messages/send"))).toHaveLength(0);
  });
  it("after a send, the person's other draft variations leave the review queue", async () => {
    await connect(); const a = await approved(); const { f } = gmail(); const [d] = await db.select().from(outreachDrafts).where(eq(outreachDrafts.id, a.draftId));
    const { id: _id, ...rest } = d; await db.insert(outreachDrafts).values({ ...rest, status: "requires_review", isRecommended: false, preferred: false } as never);
    expect(await reviewQueue(c)).toEqual([]);   // an approved draft already hides the person's other variations
    await sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, f); expect(await reviewQueue(c)).toEqual([]);
  });
  it("sends once: stores Gmail ids, logs the event + conversation, and refuses a duplicate", async () => {
    await connect(); const a = await approved(); const { f, calls } = gmail();
    const r = await sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, f); expect(r).toMatchObject({ status: "sent", gmailMessageId: "m1", gmailThreadId: "t1" });
    const raw = Buffer.from(JSON.parse(calls.find((x) => x.url.endsWith("/messages/send"))!.body!).raw, "base64url").toString(); expect(raw).toMatch(/^To: priya@acme-fixture\.test/m); expect(raw).toMatch(/^Message-ID: </m);
    expect((await sends())[0]).toMatchObject({ status: "sent", gmailMessageId: "m1", gmailThreadId: "t1" }); expect((await db.select().from(outreachEvents)).map((e) => e.type)).toEqual(["gmail_sent"]);
    expect((await db.select().from(conversationMessages)).map((m) => [m.kind, m.externalId])).toEqual([["sent", "gmail:m1"]]);
    await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, f)).rejects.toThrow(/already sent/); expect(calls.filter((x) => x.url.endsWith("/messages/send"))).toHaveLength(1);
  });
  it("an uncertain outcome blocks blind retries: Gmail is checked first – a delivered message is recorded, not re-sent", async () => {
    await connect(); const a = await approved(); const down = gmail({ sendFails: "network" });
    await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, down.f)).rejects.toThrow(/may or may not/); expect((await sends())[0].status).toBe("uncertain");
    const found = gmail({ found: true }); await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, found.f)).rejects.toThrow(/already been delivered|had in fact/);
    expect(found.calls.some((x) => x.url.endsWith("/messages/send"))).toBe(false); expect((await sends())[0]).toMatchObject({ status: "sent", gmailMessageId: "m1" });
  });
  it("when Gmail has no trace of an uncertain attempt it is closed as failed and a retry may proceed", async () => {
    await connect(); const a = await approved(); await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, gmail({ sendFails: "500" }).f)).rejects.toThrow(/may or may not/);
    const none = gmail({ found: false }); expect((await sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, none.f)).status).toBe("sent");
    expect((await sends()).map((s) => s.status).sort()).toEqual(["failed", "sent"]);
    const r = await reconcileSends(c, a.draftId, ENV, none.f); expect(r.settled).toBe(0);
  });
  it("contact policy: at most two emails per person and at least five days apart (also enforced during DRY_RUN checks)", async () => {
    await connect(); const a = await approved(); const { f } = gmail(); const dry = { ...ENV, DRY_RUN: "true" } as unknown as NodeJS.ProcessEnv;
    await sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, f);
    const next = async (tag: string) => { const d = await getDraft(c, a.draftId); const v = await getVersion(c, d.currentVersionId!); const body = v.body.replace(/\n\nThanks,[\s\S]*$/, "") + ` (${tag})\n\nThanks,`; await editDraft(c, a.draftId, { subject: v.subject, body }); await approveDraft(c, a.draftId, { acknowledge: true, reason: "test follow-up" }); const d2 = await getDraft(c, a.draftId); const v2 = await getVersion(c, d2.currentVersionId!); return hashContent(v2.subject, v2.body); };
    const h2 = await next("one"); await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: h2, confirmed: true }, dry, f)).rejects.toThrow(/Wait at least 5 days/); await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: h2, confirmed: true }, ENV, f)).rejects.toThrow(/Wait at least 5 days/);
    await db.update(gmailSends).set({ sentAt: new Date(Date.now() - 6 * 86_400_000) });   // the first email is now six days old
    expect((await sendViaGmail(c, { draftId: a.draftId, confirmHash: h2, confirmed: true }, ENV, f)).status).toBe("sent");
    await db.update(gmailSends).set({ sentAt: new Date(Date.now() - 6 * 86_400_000) }); const h3 = await next("two");
    await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: h3, confirmed: true }, ENV, f)).rejects.toThrow(/already been emailed 2 time/); expect((await sends()).filter((x) => x.status === "sent")).toHaveLength(2);
  });
  it("a definite rejection (4xx) is a failure, not an uncertain state", async () => {
    await connect(); const a = await approved(); await expect(sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, gmail({ sendFails: "400" }).f)).rejects.toThrow(/rejected/); expect((await sends())[0].status).toBe("failed");
  });
});

describe("Gmail reply sync", () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  const msg = (id: string, from: string, text: string, extra: Record<string, string> = {}, labels: string[] = []) => ({ id, threadId: "t1", labelIds: labels, internalDate: String(Date.now() - 3600_000), payload: { mimeType: "text/plain", headers: [{ name: "From", value: from }, ...Object.entries(extra).map(([name, value]) => ({ name, value }))], body: { data: b64(text) } } });
  async function sentAndThread(messages: unknown[]) { await connect(); const a = await approved(); const first = gmail(); await sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, first.f); return { a, ...gmail({ thread: { messages } }) }; }
  it("imports only the recipient's replies from our outreach threads, de-duplicates across syncs, and records auto-replies and bounces separately", async () => {
    const t = await sentAndThread([msg("m1", "Me <me@signal.test>", "Hi", {}, ["SENT"]), msg("r1", "Priya Rao <priya@acme-fixture.test>", "We use Notion and sheets.\n\nOn Mon, Me wrote:\n> Hi"), msg("r2", "someone.else@acme-fixture.test", "Hello"), msg("r3", "Mail Delivery <mailer-daemon@googlemail.com>", "bounce"), msg("r4", "priya@acme-fixture.test", "Out of office", { "Auto-Submitted": "auto-replied" })]);
    expect(await syncReplies(c, ENV, t.f)).toMatchObject({ threads: 1, imported: 1, skipped: 1, optOuts: 0, bounces: 1, autoReplies: 1 });
    expect(await syncReplies(c, ENV, t.f)).toMatchObject({ imported: 0, duplicates: 3, bounces: 0, autoReplies: 0 });
    expect((await db.select().from(conversationMessages)).map((m) => m.kind).sort()).toEqual(["auto_reply", "bounce", "reply", "sent"]);
    const replies = (await db.select().from(conversationMessages)).filter((m) => m.kind === "reply"); expect(replies).toHaveLength(1); expect(replies[0]).toMatchObject({ externalId: "gmail:r1", externalThreadId: "t1", channel: "email" });
    expect((await db.select().from(prospects).where(eq(prospects.id, t.a.pr.id)))[0].engagementStatus).toBe("replied");
  });
  it("detects an opt-out in the new text and suppresses the contact so no further outreach is possible", async () => {
    const t = await sentAndThread([msg("r1", "priya@acme-fixture.test", "Please remove me from your list and stop emailing me.")]);
    expect(await syncReplies(c, ENV, t.f)).toMatchObject({ imported: 1, optOuts: 1 }); expect((await contactEligibility(c, t.a.pr.id)).eligible).toBe(false);
    await expect(sendViaGmail(c, { draftId: t.a.draftId, confirmHash: t.a.hash, confirmed: true }, ENV, gmail().f)).rejects.toThrow();
  });
  it("a permanent bounce suppresses the address and marks the send; a temporary failure only records it", async () => {
    const t = await sentAndThread([msg("b1", "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", "550 5.1.1 The email account that you tried to reach does not exist", { Subject: "Delivery Status Notification (Failure)" })]);
    expect(await syncReplies(c, ENV, t.f)).toMatchObject({ bounces: 1, imported: 0 }); expect((await contactEligibility(c, t.a.pr.id)).eligible).toBe(false); expect((await sends())[0]).toMatchObject({ bounceHard: true }); expect((await sends())[0].bouncedAt).not.toBeNull();
  });
  it("a temporary delivery delay is recorded but does not suppress", async () => {
    const t = await sentAndThread([msg("b2", "mailer-daemon@googlemail.com", "Mailbox full. We will try again later (4.2.2)", { Subject: "Delivery Status Notification (Delay)" })]);
    expect(await syncReplies(c, ENV, t.f)).toMatchObject({ bounces: 1 }); expect((await contactEligibility(c, t.a.pr.id)).eligible).toBe(true); expect((await sends())[0]).toMatchObject({ bounceHard: false });
  });
  it("opt-out detection ignores quoted history and ordinary text", () => {
    expect(detectOptOut("Sounds interesting, tell me more.\n\n> if you want to unsubscribe click here")).toBe(false); expect(detectOptOut("Unsubscribe me please")).toBe(true); expect(newReplyText("Thanks!\nOn Tue, A wrote:\n> old")).toBe("Thanks!");
  });
});

describe("Gmail connection and token storage", () => {
  it("encrypts tokens at rest (tamper-evident) and requires both scopes plus a single-use state", async () => {
    const enc = encryptJson({ access: "SECRET-TOKEN" }, ENV); expect(enc).not.toContain("SECRET-TOKEN"); expect(decryptJson<{ access: string }>(enc, ENV).access).toBe("SECRET-TOKEN"); expect(() => decryptJson(enc.slice(0, -4) + "AAAA", ENV)).toThrow();
    const url = new URL(await startGmailAuth(c, "http://localhost:3217", ENV)); const state = url.searchParams.get("state")!; expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly"); expect(url.searchParams.get("access_type")).toBe("offline");
    const ok = mockFetch((u) => u.pathname.endsWith("/token") ? json({ access_token: "a", refresh_token: "r", expires_in: 3600, scope: url.searchParams.get("scope") }) : json({ emailAddress: "Me@Signal.test" }));
    await finishGmailAuth(c, { code: "x", state, origin: "http://localhost:3217" }, ENV, ok.f); const [row] = await db.select().from(integrationCredentials); expect(row.accountEmail).toBe("me@signal.test"); expect(row.tokens).not.toContain("\"a\"");
    await expect(finishGmailAuth(c, { code: "x", state, origin: "http://localhost:3217" }, ENV, ok.f)).rejects.toThrow(/expired|not started/);   // state is single use
    const s2 = new URL(await startGmailAuth(c, "http://localhost:3217", ENV)).searchParams.get("state")!; const partial = mockFetch(() => json({ access_token: "a", scope: "https://www.googleapis.com/auth/gmail.send", expires_in: 1 }));
    await expect(finishGmailAuth(c, { code: "x", state: s2, origin: "http://localhost:3217" }, ENV, partial.f)).rejects.toThrow(/both granted/);
  });
  it("refreshes an expired access token and marks the connection for reconnect when the refresh is revoked", async () => {
    await connect("me@signal.test", -1000); const a = await approved(); const f1 = mockFetch((u) => u.pathname.endsWith("/token") ? json({ access_token: "fresh", expires_in: 3600 }) : u.pathname.endsWith("/messages/send") ? json({ id: "m9", threadId: "t9" }) : json({}));
    await sendViaGmail(c, { draftId: a.draftId, confirmHash: a.hash, confirmed: true }, ENV, f1.f); expect(f1.calls.find((x) => x.url.endsWith("/messages/send"))!.headers.authorization).toBe("Bearer fresh");
    await db.update(integrationCredentials).set({ tokens: encryptJson({ access: "old", refresh: "ref", expiresAt: 0 }, ENV) }); const bad = mockFetch(() => json({ error: "invalid_grant" }, 400));
    await expect(syncReplies(c, ENV, bad.f)).rejects.toThrow(/reconnected/); expect((await db.select().from(integrationCredentials))[0].status).toBe("needs_reconnect");
  });
});
