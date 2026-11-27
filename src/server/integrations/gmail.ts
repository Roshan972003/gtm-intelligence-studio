import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { apiCache, conversationMessages, gmailSends, integrationCredentials, outreachDrafts, outreachEvents, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { logEvent } from "../services/activity";
import { contactEligibility, suppressProspect } from "../services/suppression";
import { addMessage } from "../conversations/service";
import { getDraft, getVersion, hashContent, revalidateApproval } from "../outreach/drafts";
import { decryptJson, encryptJson } from "./crypto";
import { getOutreachSettings } from "../outreach/settings";
import { htmlWithPixel, openTrackingState, pixelUrl } from "./tracking";
import { detectAutoReply, detectBounce } from "@/lib/discovery/classify";

/** Minimum scopes: send, and read (threads of messages WE sent, to import replies). No modify/compose/full-mail scope. */
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly"];
const API = "https://gmail.googleapis.com/gmail/v1/users/me"; type F = typeof fetch;
type Tokens = { access: string; refresh: string | null; expiresAt: number };
/** Real sending is OFF unless DRY_RUN=false is set explicitly on the server. */
export const isDryRun = (env: NodeJS.ProcessEnv = process.env) => (env.DRY_RUN ?? "true").toLowerCase() !== "false";
const creds = (env: NodeJS.ProcessEnv) => { if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new DomainError("validation", "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set on the server."); return { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET }; };
const redirectUri = (origin: string, env: NodeJS.ProcessEnv) => env.GOOGLE_REDIRECT_URI || `${origin}/api/integrations/gmail/callback`;

/* ---------------------------------------------------------------- connection ---------------------------------------------------------------- */
export async function gmailStatus(c: Ctx, env: NodeJS.ProcessEnv = process.env) {
  const [r] = await c.db.select().from(integrationCredentials).where(and(eq(integrationCredentials.workspaceId, c.ws), eq(integrationCredentials.provider, "gmail")));
  return { configured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), connected: r?.status === "connected", needsReconnect: r?.status === "needs_reconnect", account: r?.accountEmail ?? null, scopes: r?.scopes ?? "", dryRun: isDryRun(env) };
}
export async function startGmailAuth(c: Ctx, origin: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const { id } = creds(env); const state = randomBytes(24).toString("hex");
  await c.db.insert(apiCache).values({ key: `gmail_state:${state}`, workspaceId: c.ws, value: { ok: true }, expiresAt: new Date(Date.now() + 10 * 60_000) });
  const q = new URLSearchParams({ client_id: id, redirect_uri: redirectUri(origin, env), response_type: "code", scope: GMAIL_SCOPES.join(" "), access_type: "offline", prompt: "consent", state });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}
const post = async (f: F, url: string, form: Record<string, string>) => { const r = await f(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form), signal: AbortSignal.timeout(20_000) }); return { ok: r.ok, status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> }; };
export async function finishGmailAuth(c: Ctx, o: { code: string; state: string; origin: string }, env: NodeJS.ProcessEnv = process.env, f: F = fetch) {
  const key = `gmail_state:${o.state}`; const [st] = await c.db.select().from(apiCache).where(and(eq(apiCache.key, key), eq(apiCache.workspaceId, c.ws)));
  await c.db.delete(apiCache).where(eq(apiCache.key, key));   // single use
  if (!st || (st.expiresAt && st.expiresAt.getTime() < Date.now())) throw new DomainError("validation", "The sign-in link expired or was not started here. Start again from Settings.");
  const { id, secret } = creds(env); const t = await post(f, "https://oauth2.googleapis.com/token", { code: o.code, client_id: id, client_secret: secret, redirect_uri: redirectUri(o.origin, env), grant_type: "authorization_code" });
  if (!t.ok || typeof t.json.access_token !== "string") throw new DomainError("validation", "Google did not accept the sign-in. Check the client ID/secret and redirect URI.");
  const granted = String(t.json.scope ?? ""); const missing = GMAIL_SCOPES.filter((s) => !granted.split(" ").includes(s)); if (missing.length) throw new DomainError("validation", "Gmail sending and reading permissions were not both granted. Connect again and allow both.");
  const tokens: Tokens = { access: t.json.access_token, refresh: typeof t.json.refresh_token === "string" ? t.json.refresh_token : null, expiresAt: Date.now() + Number(t.json.expires_in ?? 3000) * 1000 };
  const pr = await f(`${API}/profile`, { headers: { authorization: `Bearer ${tokens.access}` } }); const prof = (await pr.json().catch(() => ({}))) as { emailAddress?: string };
  if (!pr.ok || !prof.emailAddress) throw new DomainError("validation", "Could not read the Gmail account address.");
  const row = { tokens: encryptJson(tokens, env), accountEmail: prof.emailAddress.toLowerCase(), scopes: granted, status: "connected", updatedAt: new Date() };
  await c.db.insert(integrationCredentials).values({ workspaceId: c.ws, provider: "gmail", ...row }).onConflictDoUpdate({ target: [integrationCredentials.workspaceId, integrationCredentials.provider], set: row });
  await logEvent(c.db, c, { entityType: "workspace", entityId: null, type: "integration.gmail_connected", summary: "Gmail connected", meta: {} });
  return { account: row.accountEmail };
}
export async function disconnectGmail(c: Ctx, env: NodeJS.ProcessEnv = process.env, f: F = fetch) {
  const [r] = await c.db.select().from(integrationCredentials).where(and(eq(integrationCredentials.workspaceId, c.ws), eq(integrationCredentials.provider, "gmail")));
  if (r) { try { const t = decryptJson<Tokens>(r.tokens, env); await post(f, "https://oauth2.googleapis.com/revoke", { token: t.refresh ?? t.access }); } catch { /* best effort; local copy is removed regardless */ } await c.db.delete(integrationCredentials).where(eq(integrationCredentials.id, r.id)); }
  await logEvent(c.db, c, { entityType: "workspace", entityId: null, type: "integration.gmail_disconnected", summary: "Gmail disconnected", meta: {} });
}
async function accessToken(c: Ctx, env: NodeJS.ProcessEnv, f: F): Promise<{ token: string; account: string }> {
  const [r] = await c.db.select().from(integrationCredentials).where(and(eq(integrationCredentials.workspaceId, c.ws), eq(integrationCredentials.provider, "gmail")));
  if (!r || r.status !== "connected") throw new DomainError("validation", "Gmail is not connected. Connect it in Settings → Integrations.");
  const t = decryptJson<Tokens>(r.tokens, env); if (t.expiresAt - 60_000 > Date.now()) return { token: t.access, account: r.accountEmail ?? "" };
  if (!t.refresh) { await c.db.update(integrationCredentials).set({ status: "needs_reconnect" }).where(eq(integrationCredentials.id, r.id)); throw new DomainError("validation", "Gmail needs to be reconnected."); }
  const { id, secret } = creds(env); const n = await post(f, "https://oauth2.googleapis.com/token", { client_id: id, client_secret: secret, refresh_token: t.refresh, grant_type: "refresh_token" });
  if (!n.ok || typeof n.json.access_token !== "string") { if (n.json.error === "invalid_grant") await c.db.update(integrationCredentials).set({ status: "needs_reconnect" }).where(eq(integrationCredentials.id, r.id)); throw new DomainError("validation", "Gmail needs to be reconnected."); }
  const next: Tokens = { access: n.json.access_token, refresh: t.refresh, expiresAt: Date.now() + Number(n.json.expires_in ?? 3000) * 1000 };
  await c.db.update(integrationCredentials).set({ tokens: encryptJson(next, env), updatedAt: new Date() }).where(eq(integrationCredentials.id, r.id));
  return { token: next.access, account: r.accountEmail ?? "" };
}

/* ---------------------------------------------------------------- sending ---------------------------------------------------------------- */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");
export function buildRaw(m: { from: string; to: string; subject: string; body: string; messageId: string; html?: string }): string {
  const enc = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
  const crlf = (t: string) => Buffer.from(t.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
  if (m.html) {   // optional open tracking only: multipart/alternative (plain text first, HTML with the pixel second)
    const bd = `gtm_${randomBytes(8).toString("hex")}`; const h = [`From: ${oneLine(m.from)}`, `To: ${oneLine(m.to)}`, `Subject: ${enc(oneLine(m.subject))}`, `Message-ID: ${m.messageId}`, "MIME-Version: 1.0", `Content-Type: multipart/alternative; boundary="${bd}"`].join("\r\n");
    const part = (type: string, t: string) => `--${bd}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${crlf(t)}\r\n`;
    return b64url(`${h}\r\n\r\n${part("text/plain", m.body)}${part("text/html", m.html)}--${bd}--`);
  }
  const head = [`From: ${oneLine(m.from)}`, `To: ${oneLine(m.to)}`, `Subject: ${enc(oneLine(m.subject))}`, `Message-ID: ${m.messageId}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64"].join("\r\n");
  return b64url(`${head}\r\n\r\n${Buffer.from(m.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n")}`);
}
export type SendResult = { status: "dry_run" | "sent"; gmailMessageId?: string; gmailThreadId?: string; checks: string[] };
export type SendInput = { draftId: string; confirmHash: string; confirmed: boolean };

/** Find a message we may already have sent (used to settle `uncertain` attempts before any retry). */
async function findSent(token: string, rfcId: string, f: F): Promise<{ id: string; threadId: string } | null> {
  const r = await f(`${API}/messages?${new URLSearchParams({ q: `rfc822msgid:${rfcId.replace(/^<|>$/g, "")}`, maxResults: "1" })}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new DomainError("conflict", "Could not check Gmail for the earlier attempt. Try again shortly.");
  const j = (await r.json()) as { messages?: { id: string; threadId: string }[] }; return j.messages?.[0] ?? null;
}
const markSent = async (c: Ctx, rowId: string, m: { id: string; threadId: string }) => { await c.db.update(gmailSends).set({ status: "sent", gmailMessageId: m.id, gmailThreadId: m.threadId, sentAt: new Date(), updatedAt: new Date(), error: null }).where(eq(gmailSends.id, rowId)); };

/** Settle every pending/uncertain attempt for a draft by asking Gmail. Returns what was found. */
export async function reconcileSends(c: Ctx, draftId: string, env: NodeJS.ProcessEnv = process.env, f: F = fetch) {
  const rows = await c.db.select().from(gmailSends).where(and(eq(gmailSends.workspaceId, c.ws), eq(gmailSends.draftId, draftId), inArray(gmailSends.status, ["pending", "uncertain"])));
  if (!rows.length) return { settled: 0 }; const { token } = await accessToken(c, env, f); let settled = 0;
  for (const r of rows) { const m = await findSent(token, r.rfcMessageId, f); if (m) { await markSent(c, r.id, m); await afterSent(c, r.id); } else await c.db.update(gmailSends).set({ status: "failed", error: "Not found in Gmail after an uncertain attempt", updatedAt: new Date() }).where(eq(gmailSends.id, r.id)); settled++; }
  return { settled };
}

async function afterSent(c: Ctx, sendId: string) {
  const [s] = await c.db.select().from(gmailSends).where(eq(gmailSends.id, sendId)); if (!s) return; const d = await getDraft(c, s.draftId); const v = await getVersion(c, s.versionId);
  const [dup] = await c.db.select({ id: outreachEvents.id }).from(outreachEvents).where(and(eq(outreachEvents.workspaceId, c.ws), eq(outreachEvents.draftId, d.id), eq(outreachEvents.type, "gmail_sent"), eq(outreachEvents.contentHash, s.contentHash))); if (dup) return;
  await c.db.transaction(async (tx) => {
    await tx.insert(outreachEvents).values({ workspaceId: c.ws, prospectId: d.prospectId, draftId: d.id, versionId: v.id, channel: "email", type: "gmail_sent", occurredAt: s.sentAt ?? new Date(), subject: v.subject, content: v.body, contentHash: s.contentHash, notes: `Gmail message ${s.gmailMessageId ?? "?"}`, actor: c.actor });
    await tx.update(outreachDrafts).set({ outreachState: "sent_gmail", updatedAt: new Date() }).where(eq(outreachDrafts.id, d.id));
    await tx.update(prospects).set({ engagementStatus: "contacted", statusChangedAt: new Date(), statusSource: "system", updatedAt: new Date() }).where(and(eq(prospects.id, d.prospectId), inArray(prospects.engagementStatus, ["not_contacted", "outreach_drafted", "awaiting_approval"])));
    await logEvent(tx, c, { entityType: "prospect", entityId: d.prospectId, companyId: d.companyId, type: "outreach.gmail_sent", summary: "Sent via Gmail after explicit confirmation", meta: { draftId: d.id } });
  });
  await addMessage(c, { prospectId: d.prospectId, channel: "email", kind: "sent", body: [v.subject ? `Subject: ${v.subject}` : "", v.body].filter(Boolean).join("\n\n"), occurredAt: s.sentAt ?? new Date() }, { externalId: s.gmailMessageId ? `gmail:${s.gmailMessageId}` : undefined, externalThreadId: s.gmailThreadId ?? undefined });
}

/** Contact policy: a person gets at most N emails in total, spaced out (counts Gmail sends and sends you logged manually). Applies to DRY_RUN checks too. */
async function assertContactPolicy(c: Ctx, prospectId: string) {
  const p = { id: prospectId }; const pol = await getOutreachSettings(c);
  const earlier = [...(await c.db.select({ at: gmailSends.sentAt }).from(gmailSends).where(and(eq(gmailSends.workspaceId, c.ws), eq(gmailSends.prospectId, p.id), eq(gmailSends.status, "sent")))).map((x) => x.at), ...(await c.db.select({ at: outreachEvents.occurredAt }).from(outreachEvents).where(and(eq(outreachEvents.workspaceId, c.ws), eq(outreachEvents.prospectId, p.id), eq(outreachEvents.type, "manually_sent")))).map((x) => x.at)].filter((x): x is Date => !!x).sort((a, b) => b.getTime() - a.getTime());
  if (earlier.length >= pol.maxSendsPerContact) throw new DomainError("conflict", `This person has already been emailed ${earlier.length} time(s). Your contact policy allows at most ${pol.maxSendsPerContact}.`);
  if (earlier[0] && Date.now() - earlier[0].getTime() < pol.minDaysBetweenSends * 86_400_000) throw new DomainError("conflict", `The last email to this person was sent on ${earlier[0].toISOString().slice(0, 10)}. Wait at least ${pol.minDaysBetweenSends} days before the next one.`);
}

/**
 * Send ONE approved email draft via Gmail. Order matters: explicit confirmation of the exact content hash → live re-validation of approval (content, recipient, suppression, archive, evidence)
 * → DRY_RUN → duplicate/uncertain-attempt guard → persisted `pending` row (unique index) → provider call → record. Nothing here is ever called for AI-generated replies.
 */
export async function sendViaGmail(c: Ctx, i: SendInput, env: NodeJS.ProcessEnv = process.env, f: F = fetch): Promise<SendResult> {
  if (i.confirmed !== true) throw new DomainError("validation", "Confirm the send first.");
  const d = await getDraft(c, i.draftId); if (d.channel !== "email") throw new DomainError("validation", "Only email drafts can be sent via Gmail.");
  const v = await getVersion(c, d.currentVersionId!); const hash = hashContent(v.subject, v.body);
  if (hash !== i.confirmHash) throw new DomainError("conflict", "The draft changed since you confirmed it. Review the current text and confirm again.");
  const ap = await revalidateApproval(c, d.id); if (ap.state !== "approved" || !ap.approval || ap.approval.contentHash !== hash || ap.approval.versionId !== v.id) throw new DomainError("conflict", `Not approved for sending${ap.reasons[0] ? `: ${ap.reasons[0]}` : "."}`);
  const [p] = await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, d.prospectId))); const to = p?.emailNormalized;
  if (!p || !to) throw new DomainError("validation", "This contact has no email address.");
  const el = await contactEligibility(c, p.id); if (!el.eligible) throw new DomainError("conflict", `Recipient is not eligible: ${el.reasons[0]}`);
  const [already] = await c.db.select({ id: gmailSends.id }).from(gmailSends).where(and(eq(gmailSends.workspaceId, c.ws), eq(gmailSends.draftId, d.id), eq(gmailSends.contentHash, hash), eq(gmailSends.status, "sent")));
  if (already) throw new DomainError("conflict", "This exact message was already sent via Gmail.");   // clearer than the spacing rule
  await assertContactPolicy(c, p.id);
  const checks = ["Explicit confirmation of this exact text", "Approval re-validated (content, recipient, evidence)", "Recipient not suppressed or archived", "Contact policy (max emails per person, spacing)"];
  if (isDryRun(env)) { await logEvent(c.db, c, { entityType: "prospect", entityId: p.id, companyId: p.companyId, type: "outreach.gmail_dry_run", summary: "DRY_RUN: all send checks passed; nothing was sent", meta: { draftId: d.id } }); return { status: "dry_run", checks }; }
  const { token, account } = await accessToken(c, env, f);
  const [prior] = await c.db.select().from(gmailSends).where(and(eq(gmailSends.workspaceId, c.ws), eq(gmailSends.draftId, d.id), eq(gmailSends.contentHash, hash), inArray(gmailSends.status, ["pending", "uncertain", "sent"])));
  if (prior?.status === "sent") throw new DomainError("conflict", "This exact message was already sent via Gmail.");
  if (prior) { const m = await findSent(token, prior.rfcMessageId, f); if (m) { await markSent(c, prior.id, m); await afterSent(c, prior.id); throw new DomainError("conflict", "An earlier attempt had in fact been delivered to Gmail – it is now recorded. Nothing was sent again."); } await c.db.update(gmailSends).set({ status: "failed", error: "Not found in Gmail on reconcile", updatedAt: new Date() }).where(eq(gmailSends.id, prior.id)); }
  const rfc = `<${randomBytes(12).toString("hex")}.gtm@${account.split("@")[1] || "localhost"}>`; const trk = await openTrackingState(c, env); const openToken = trk.active ? randomBytes(16).toString("hex") : null;
  let row: typeof gmailSends.$inferSelect;
  try { [row] = await c.db.insert(gmailSends).values({ workspaceId: c.ws, draftId: d.id, versionId: v.id, prospectId: p.id, contentHash: hash, recipient: to, rfcMessageId: rfc, status: "pending", openToken, tracked: !!openToken }).returning(); }
  catch { throw new DomainError("conflict", "A send for this draft is already in progress."); }
  let res: Response;
  try { res = await f(`${API}/messages/send`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ raw: buildRaw({ from: account, to, subject: v.subject ?? "", body: v.body, messageId: rfc, html: openToken ? htmlWithPixel(v.body, pixelUrl(openToken, env)) : undefined }) }), signal: AbortSignal.timeout(30_000) }); }
  catch { await c.db.update(gmailSends).set({ status: "uncertain", error: "No response from Gmail", updatedAt: new Date() }).where(eq(gmailSends.id, row.id)); throw new DomainError("conflict", "No response from Gmail – the message may or may not have been sent. Use “Check send status” before retrying."); }
  if (res.ok) { const j = (await res.json()) as { id: string; threadId: string }; await markSent(c, row.id, j); await afterSent(c, row.id); return { status: "sent", gmailMessageId: j.id, gmailThreadId: j.threadId, checks }; }
  if (res.status >= 500 || res.status === 408) { await c.db.update(gmailSends).set({ status: "uncertain", error: `Gmail ${res.status}`, updatedAt: new Date() }).where(eq(gmailSends.id, row.id)); throw new DomainError("conflict", "Gmail reported an error – the message may or may not have been sent. Use “Check send status” before retrying."); }
  await c.db.update(gmailSends).set({ status: "failed", error: `Gmail ${res.status}`, updatedAt: new Date() }).where(eq(gmailSends.id, row.id));
  throw new DomainError("validation", res.status === 401 || res.status === 403 ? "Gmail refused the request. Reconnect Gmail." : `Gmail rejected the message (${res.status}).`);
}
export const draftSendState = async (c: Ctx, draftId: string) => (await c.db.select().from(gmailSends).where(and(eq(gmailSends.workspaceId, c.ws), eq(gmailSends.draftId, draftId))).orderBy(desc(gmailSends.createdAt)))[0] ?? null;

/* ---------------------------------------------------------------- reply sync ---------------------------------------------------------------- */
type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[] }; type GMsg = { id: string; threadId: string; internalDate?: string; labelIds?: string[]; payload?: Part & { headers?: { name: string; value: string }[] } };
const hdr = (m: GMsg, n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? "";
const dec = (s?: string) => (s ? Buffer.from(s, "base64url").toString("utf8") : "");
function textOf(p?: Part): string { if (!p) return ""; if (p.mimeType === "text/plain" && p.body?.data) return dec(p.body.data); for (const x of p.parts ?? []) { const t = textOf(x); if (t) return t; } if (p.mimeType === "text/html" && p.body?.data) return dec(p.body.data).replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&"); return ""; }
const addrOf = (h: string) => (/<([^>]+)>/.exec(h)?.[1] ?? h).trim().toLowerCase();

/** Import replies ONLY from threads of messages this app sent, only from the recipient's own address, de-duplicated by Gmail message id. Auto-replies/bounces are skipped. Opt-outs suppress the contact. Never replies. */
export async function syncReplies(c: Ctx, env: NodeJS.ProcessEnv = process.env, f: F = fetch) {
  const { token, account } = await accessToken(c, env, f); const out = { threads: 0, imported: 0, duplicates: 0, skipped: 0, optOuts: 0, bounces: 0, autoReplies: 0 };
  const sends = await c.db.select().from(gmailSends).where(and(eq(gmailSends.workspaceId, c.ws), eq(gmailSends.status, "sent"))).orderBy(desc(gmailSends.sentAt)).limit(100);
  const byThread = new Map<string, typeof sends[number]>(); for (const s of sends) if (s.gmailThreadId && !byThread.has(s.gmailThreadId)) byThread.set(s.gmailThreadId, s);
  for (const [threadId, s] of byThread) {
    const r = await f(`${API}/threads/${encodeURIComponent(threadId)}?format=full`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) }); if (!r.ok) continue; out.threads++;
    const th = (await r.json()) as { messages?: GMsg[] };
    for (const m of th.messages ?? []) {
      const from = addrOf(hdr(m, "from")); if (from === account || m.labelIds?.includes("SENT")) continue;
      const ext = `gmail:${m.id}`; const [seen] = await c.db.select({ id: conversationMessages.id }).from(conversationMessages).where(and(eq(conversationMessages.workspaceId, c.ws), eq(conversationMessages.externalId, ext))); if (seen) { out.duplicates++; continue; }
      const subject = hdr(m, "subject"); const body = textOf(m.payload).trim(); const when = new Date(Math.min(Number(m.internalDate ?? Date.now()), Date.now())); const meta = { externalId: ext, externalThreadId: threadId };
      const bn = detectBounce(from, subject, body);
      if (bn.bounce) {   // delivery failure for OUR message in this thread: tracked, never a human response
        const msg = await addMessage(c, { prospectId: s.prospectId, channel: "email", kind: "bounce", body: body || subject || "Delivery failure notice", occurredAt: when }, { ...meta, responseClass: "bounce", classSource: "rule" }); if (!msg) { out.duplicates++; continue; }
        await c.db.update(gmailSends).set({ bouncedAt: when, bounceHard: bn.hard, updatedAt: new Date() }).where(eq(gmailSends.id, s.id)); out.bounces++;
        if (bn.hard) await suppressProspect(c, s.prospectId, { reason: "Email address bounced (permanent failure)", source: "gmail_bounce" }); continue;
      }
      if (from !== s.recipient) { out.skipped++; continue; }
      if (!body) { out.skipped++; continue; }
      if (detectAutoReply((n) => hdr(m, n), subject)) { const msg = await addMessage(c, { prospectId: s.prospectId, channel: "email", kind: "auto_reply", body, occurredAt: when }, { ...meta, responseClass: "automatic_reply", classSource: "rule" }); if (msg) out.autoReplies++; else out.duplicates++; continue; }
      const msg = await addMessage(c, { prospectId: s.prospectId, channel: "email", kind: "reply", body, occurredAt: when }, meta);   // an opt-out is detected and suppressed inside addMessage
      if (!msg) { out.duplicates++; continue; } out.imported++; if (msg.responseClass === "opt_out") out.optOuts++;
    }
  }
  return out;
}
