import { z } from "zod";
import { fingerprint } from "@/lib/instructions/hash";
import { AiError, type AiProvider, type AiRequest, type AiResult } from "./provider";
import { MockProvider } from "./mock";

/** Per-1M-token USD prices; mock is free. Extend when real adapters land. */
const PRICES: Record<string, { in: number; out: number }> = { "mock-1": { in: 0, out: 0 } };

export type AiLogEntry = { at: string; agent: string; promptVersion: string; provider: string; model: string; ok: boolean; cached: boolean; inputTokens: number; outputTokens: number; costUsd: number; latencyMs: number; error?: string };
const memCache = new Map<string, unknown>();
export const aiLog: AiLogEntry[] = [];

export function getProvider(id = process.env.AI_PROVIDER ?? "mock"): AiProvider {
  if (id === "mock") return new MockProvider();
  throw new AiError("not_configured", `AI provider "${id}" is not implemented yet. Phase 1 supports only the mock provider.`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Validated, retried, timed, cached, logged call. Persistent cache/logging move to the DB in Phase 4. */
export async function runStructured<T extends z.ZodType>(req: AiRequest<T>, provider: AiProvider = getProvider()): Promise<AiResult<z.infer<T>>> {
  const model = req.model ?? provider.defaultModel;
  const key = fingerprint([provider.id, model, req.promptVersion, req.system, req.user].join("\u0000"));
  const log = (e: Partial<AiLogEntry>) => aiLog.push({ at: new Date().toISOString(), agent: req.agent, promptVersion: req.promptVersion, provider: provider.id, model, ok: true, cached: false, inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0, ...e });
  if (memCache.has(key)) {
    log({ cached: true });
    return { data: memCache.get(key) as z.infer<T>, usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0 }, provider: provider.id, model, cached: true };
  }
  const retries = req.maxRetries ?? 2; const timeoutMs = req.timeoutMs ?? 30_000;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const t0 = Date.now();
    try {
      const raw = await Promise.race([
        provider.complete({ system: req.system, user: req.user, model, timeoutMs, json: true }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new AiError("timeout", `Timed out after ${timeoutMs}ms`, true)), timeoutMs)),
      ]);
      let json: unknown;
      try { json = JSON.parse(raw.text); } catch { throw new AiError("invalid_output", "Provider did not return JSON", true); }
      const parsed = req.schema.safeParse(json);
      if (!parsed.success) throw new AiError("invalid_output", `Output failed schema validation: ${parsed.error.issues[0]?.message}`, true);
      const p = PRICES[model] ?? { in: 0, out: 0 };
      const usage = { inputTokens: raw.inputTokens, outputTokens: raw.outputTokens, costUsd: (raw.inputTokens * p.in + raw.outputTokens * p.out) / 1e6, latencyMs: Date.now() - t0 };
      memCache.set(key, parsed.data); log(usage);
      return { data: parsed.data, usage, provider: provider.id, model, cached: false };
    } catch (e) {
      lastErr = e;
      const retryable = e instanceof AiError ? e.retryable : false;
      log({ ok: false, latencyMs: Date.now() - t0, error: e instanceof Error ? e.message : String(e) });
      if (!retryable || attempt === retries) break;
      await sleep(Math.min(2000, 200 * 2 ** attempt));
    }
  }
  throw lastErr instanceof AiError ? lastErr : new AiError("provider_error", lastErr instanceof Error ? lastErr.message : "Unknown provider error");
}

export const PlaygroundOutputSchema = z.object({
  label: z.string(), summary: z.string(), influencedBy: z.array(z.string()), echoedTask: z.string(),
});
