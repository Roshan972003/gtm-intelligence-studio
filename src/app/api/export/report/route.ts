import { getContext } from "@/server/db/context";
import { guarded } from "@/server/export-response";
import { researchReport } from "@/server/conversations/report";

export const dynamic = "force-dynamic";
export async function GET() {
  const c = await getContext();
  return guarded(c.ws, async () => new Response(await researchReport(c), { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": 'attachment; filename="discovery-report.md"' } }));
}
