import { getContext } from "@/server/db/context";
import { exportDraftsCsv } from "@/server/outreach/queries";
import { csvResponse, guarded } from "@/server/export-response";

export const dynamic = "force-dynamic";
/** CSV of selected drafts (ids in the query string). Workspace-scoped, formula-injection-safe, logged. Exporting is not sending. */
export async function GET(req: Request) {
  const c = await getContext(); const ids = (new URL(req.url).searchParams.get("ids") ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 200);
  return guarded(c.ws, async () => csvResponse(await exportDraftsCsv(c, ids), "outreach-drafts"));
}
