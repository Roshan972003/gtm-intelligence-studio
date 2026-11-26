import { getContext } from "@/server/db/context";
import { exportCompaniesCsv } from "@/server/services/export";
import { parseCompanyQuery } from "@/lib/crm/list-query";
import { csvResponse, guarded } from "@/server/export-response";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const c = await getContext();
  return guarded(c.ws, async () => csvResponse((await exportCompaniesCsv(c, parseCompanyQuery(Object.fromEntries(new URL(req.url).searchParams)))).csv, "companies"));
}
