import { NextResponse } from "next/server";
import { getContext } from "@/server/db/context";
import { finishGmailAuth } from "@/server/integrations/gmail";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const u = new URL(req.url); const code = u.searchParams.get("code"); const state = u.searchParams.get("state");
  if (u.searchParams.get("error") || !code || !state) return NextResponse.redirect(`${u.origin}/settings?gmail=denied`);
  try { await finishGmailAuth(await getContext(), { code, state, origin: u.origin }); return NextResponse.redirect(`${u.origin}/settings?gmail=connected`); }
  catch (e) { return NextResponse.redirect(`${u.origin}/settings?gmail=error&msg=${encodeURIComponent(e instanceof Error ? e.message.slice(0, 160) : "failed")}`); }
}
