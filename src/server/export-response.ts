import { isDomainError } from "./services/errors";
import { rateLimit } from "./services/rate-limit";

const stamp = () => new Date().toISOString().slice(0, 10);
export function csvResponse(csv: string, name: string) {
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 60)}-${stamp()}.csv"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
export function jsonResponse(json: string, name: string) {
  return new Response(json, { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="${name}-${stamp()}.json"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
export async function guarded(ws: string, fn: () => Promise<Response>): Promise<Response> {
  try { rateLimit(`export:${ws}`, 30, 60_000); return await fn(); }
  catch (e) {
    if (isDomainError(e)) return new Response(e.message, { status: e.code === "not_found" ? 404 : e.code === "rate_limited" ? 429 : 400 });
    console.error("[export]", e instanceof Error ? e.message : "unknown"); return new Response("Export failed", { status: 500 });
  }
}
