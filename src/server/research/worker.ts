import { timingSafeEqual } from "node:crypto";
import type { Ctx } from "../db/context";
import { defaultJobDeps, recoverStaleJobs, runNextQueued, type JobDeps } from "./jobs";

const eq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/**
 * Production-compatible job runner entry point. Invoke it from a scheduler (Vercel Cron, a queue consumer, any HTTP cron) with
 * `Authorization: Bearer $RESEARCH_WORKER_TOKEN`. Each call recovers stalled jobs, then runs queued jobs in time-boxed slices that RESUME from persisted state,
 * so a short serverless time limit never loses work. Without a configured token the endpoint refuses to run.
 */
export async function handleWorker(req: Request, c: Ctx, o: { env?: NodeJS.ProcessEnv; deps?: (c: Ctx) => Promise<JobDeps> } = {}): Promise<Response> {
  const env = o.env ?? process.env; const token = env.RESEARCH_WORKER_TOKEN;
  if (!token) return Response.json({ error: "RESEARCH_WORKER_TOKEN is not configured; the worker endpoint is disabled." }, { status: 503 });
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ") || !eq(auth.slice(7), token)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const budgetMs = Math.min(Math.max(Number(new URL(req.url).searchParams.get("budgetMs")) || 45_000, 5_000), 240_000);
  const t0 = Date.now(); const recovered = await recoverStaleJobs(c); const processed: { jobId: string; status?: string }[] = [];
  while (Date.now() - t0 < budgetMs) {
    const r = await runNextQueued(c, o.deps ?? ((cx) => defaultJobDeps(cx)), { budgetMs: Math.max(5_000, budgetMs - (Date.now() - t0)) });
    if (!r.jobId) break; processed.push({ jobId: r.jobId, status: r.status });
  }
  return Response.json({ recovered, processed, elapsedMs: Date.now() - t0 });
}
