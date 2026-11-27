import { NextResponse } from "next/server";
import { getContext } from "@/server/db/context";
import { startGmailAuth } from "@/server/integrations/gmail";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  try { return NextResponse.redirect(await startGmailAuth(await getContext(), origin)); }
  catch (e) { return NextResponse.redirect(`${origin}/settings?gmail=error&msg=${encodeURIComponent(e instanceof Error ? e.message.slice(0, 160) : "failed")}`); }
}
