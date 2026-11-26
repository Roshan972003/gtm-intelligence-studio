import path from "node:path";
import { DEFAULT_FETCH_LIMITS, Fetcher, fixtureDeps } from "@/server/research/safe-fetch";
import { MockProvider } from "@/lib/ai/mock";
import "@/lib/research/mock-behaviours";
import { dbAiStore } from "@/server/ai/provider";
import type { JobDeps } from "@/server/research/jobs";
import type { AiProvider } from "@/lib/ai/provider";
import type { Ctx } from "@/server/db/context";

export const FIXTURES = path.resolve(__dirname, "fixtures/sites");
/** Fetcher over on-disk fixture sites (all URL/robots/size policy still applies); counts every top-level fetch call. */
export function fixtureFetcher(limits: Partial<typeof DEFAULT_FETCH_LIMITS> = {}) {
  const f = new Fetcher({ userAgent: "TestBot/1.0", limits: { ...DEFAULT_FETCH_LIMITS, perDomainMinIntervalMs: 0, ...limits }, respectRobots: true, deps: fixtureDeps(FIXTURES) });
  const calls: string[] = []; let onFetch: ((n: number) => Promise<void> | void) | undefined;
  const wrapped = { fetch: async (u: string, o?: { signal?: AbortSignal }) => { calls.push(u); await onFetch?.(calls.length); return f.fetch(u, o); } };
  return { fetcher: wrapped, calls, onFetch: (fn: typeof onFetch) => { onFetch = fn; } };
}
export const mockDeps = (c: Ctx, fx = fixtureFetcher(), provider: AiProvider = new MockProvider()): JobDeps & { calls: string[]; fx: ReturnType<typeof fixtureFetcher> } => ({ fetcher: fx.fetcher, provider, store: dbAiStore(c), calls: fx.calls, fx });

/** Provider that returns scripted JSON per agent and counts calls (for verification-guard and failure tests). */
export function scripted(handlers: Record<string, (req: { system: string; user: string }, n: number) => unknown>): AiProvider & { calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  return { id: "scripted", defaultModel: "scripted-1", simulated: false, calls, complete: async (r) => { const a = r.agent ?? ""; calls[a] = (calls[a] ?? 0) + 1; const h = handlers[a]; if (!h) throw new Error(`no handler for ${a}`); const out = h({ system: r.system, user: r.user }, calls[a]); const text = typeof out === "string" ? out : JSON.stringify(out); return { text, inputTokens: 100, outputTokens: 50 }; } };
}
