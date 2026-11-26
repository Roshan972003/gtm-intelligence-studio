import { getContext } from "@/server/db/context";
import { exportCampaignMembersCsv } from "@/server/services/export";
import { csvResponse, guarded } from "@/server/export-response";

export const dynamic = "force-dynamic";
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const c = await getContext();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  return guarded(c.ws, async () => { const r = await exportCampaignMembersCsv(c, id); return csvResponse(r.csv, `campaign-${r.name}`); });
}
