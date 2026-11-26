import { getContext } from "@/server/db/context";
import { exportProspectsCsv } from "@/server/services/export";
import { parseProspectQuery } from "@/lib/crm/list-query";
import { csvResponse, guarded } from "@/server/export-response";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const c = await getContext();
  return guarded(c.ws, async () => csvResponse((await exportProspectsCsv(c, parseProspectQuery(Object.fromEntries(new URL(req.url).searchParams)))).csv, "prospects"));
}
