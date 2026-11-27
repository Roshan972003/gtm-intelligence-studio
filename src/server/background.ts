import { after } from "next/server";

/**
 * Run work after the response without losing it on serverless hosts: the promise starts immediately and `after()` tells the platform (Vercel) to keep the
 * function alive until it settles (bounded by the route's maxDuration). Outside a request (tests, scripts) `after` throws and the promise simply runs.
 * Progress is persisted by the jobs themselves, so a hard stop is visible as a stale job, never as silent success.
 */
export function background(work: () => Promise<void>): void {
  const p = work().catch(() => undefined);
  try { after(() => p); } catch { /* not in a request scope */ }
}
