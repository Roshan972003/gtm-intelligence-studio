import { getContext } from "@/server/db/context";
import { exportProfileJson } from "@/server/services/export";
import { guarded, jsonResponse } from "@/server/export-response";

export const dynamic = "force-dynamic";
export async function GET(_: Request, { params }: { params: Promise<{ type: string; id: string }> }) {
  const { type, id } = await params; const c = await getContext();
  if ((type !== "company" && type !== "prospect") || !/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  return guarded(c.ws, async () => jsonResponse(await exportProfileJson(c, type, id), `${type}-profile`));
}
