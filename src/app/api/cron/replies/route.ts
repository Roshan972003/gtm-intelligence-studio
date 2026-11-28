import { getDb } from "@/server/db/client";
import { ensureWorkspace } from "@/server/db/context";
import { syncReplies } from "@/server/integrations/gmail";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const safeEq = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; };

/** Scheduled reply import (read-only Gmail; never sends). Public to the basic-auth proxy but protected by its own bearer secret. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("CRON_SECRET is not configured", { status: 503 });
  if (!safeEq(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) return new Response("Unauthorized", { status: 401 });
  try { const db = await getDb(); const c = { db, ws: await ensureWorkspace(db), actor: "cron" }; return Response.json({ ok: true, ...(await syncReplies(c)) }); }
  catch (e) { return Response.json({ ok: false, message: e instanceof Error ? e.message.slice(0, 200) : "failed" }); }
}
