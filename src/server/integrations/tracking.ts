import { and, eq, sql } from "drizzle-orm";
import { gmailSends, workspaceSettings } from "@/db/schema";
import type { Db } from "../db/client";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";

/**
 * OPTIONAL open tracking (default OFF). A 1×1 image whose URL holds only an opaque random token. The endpoint stores a timestamp and a counter – no IP, user agent, location or device.
 * Opens are ESTIMATES: mail apps may pre-fetch images (over-count) and many clients block them (under-count). Needs a PUBLIC HTTPS base URL (OPEN_TRACKING_BASE_URL); without it tracking is unavailable.
 */
export const trackingBase = (env: NodeJS.ProcessEnv = process.env) => { const b = (env.OPEN_TRACKING_BASE_URL ?? "").trim().replace(/\/+$/, ""); return /^https:\/\/[^\s/]+/i.test(b) ? b : null; };
export async function openTrackingState(c: Ctx, env: NodeJS.ProcessEnv = process.env) {
  const [r] = await c.db.select({ x: workspaceSettings.extra }).from(workspaceSettings).where(eq(workspaceSettings.workspaceId, c.ws)); const enabled = (r?.x as { tracking?: { opens?: boolean } } | null)?.tracking?.opens === true; const available = trackingBase(env) !== null;
  return { enabled, available, active: enabled && available };
}
export async function setOpenTracking(c: Ctx, enabled: boolean, env: NodeJS.ProcessEnv = process.env) {
  if (enabled && !trackingBase(env)) throw new DomainError("validation", "Open tracking is unavailable: set OPEN_TRACKING_BASE_URL to a public HTTPS address that reaches this app.");
  const [r] = await c.db.select({ x: workspaceSettings.extra }).from(workspaceSettings).where(eq(workspaceSettings.workspaceId, c.ws));
  await c.db.update(workspaceSettings).set({ extra: { ...((r?.x as object) ?? {}), tracking: { opens: enabled } }, updatedAt: new Date() }).where(eq(workspaceSettings.workspaceId, c.ws));
}
export const pixelUrl = (token: string, env: NodeJS.ProcessEnv = process.env) => `${trackingBase(env)}/api/t/${token}`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const htmlWithPixel = (body: string, url: string) => `<div style="font-family:sans-serif;font-size:14px;white-space:pre-wrap">${esc(body)}</div><img src="${url}" width="1" height="1" alt="" style="display:none">`;
/** Opens within 10 s of sending are ignored (mail servers scan on delivery). Returns whether it counted. */
export async function recordOpen(db: Db, token: string, now = new Date()): Promise<boolean> {
  if (!/^[a-f0-9]{32}$/.test(token)) return false;
  const [s] = await db.select({ id: gmailSends.id, at: gmailSends.sentAt }).from(gmailSends).where(and(eq(gmailSends.openToken, token), eq(gmailSends.tracked, true))); if (!s?.at || now.getTime() - s.at.getTime() < 10_000) return false;
  await db.update(gmailSends).set({ firstOpenAt: sql`coalesce(${gmailSends.firstOpenAt}, ${now.toISOString()}::timestamptz)`, lastOpenAt: now, openCount: sql`${gmailSends.openCount} + 1` }).where(eq(gmailSends.id, s.id)); return true;
}
