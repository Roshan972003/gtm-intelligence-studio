import { getDb } from "@/server/db/client";
import { recordOpen } from "@/server/integrations/tracking";

export const dynamic = "force-dynamic";
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
/** Public 1×1 image. Always answers identically (no information about whether a token exists); stores nothing but a timestamp + counter. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params; try { await recordOpen(await getDb(), token.replace(/\.gif$/i, "")); } catch { /* never fail an image request */ }
  return new Response(GIF, { headers: { "content-type": "image/gif", "cache-control": "no-store, max-age=0", "referrer-policy": "no-referrer" } });
}
