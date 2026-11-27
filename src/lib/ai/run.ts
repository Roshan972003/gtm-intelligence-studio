import { z } from "zod";
import { fingerprint } from "@/lib/instructions/hash";
import { AiError, type AiProvider, type AiRequest, type AiResult, type AiUsage } from "./provider";

export type AiLogEntry = { at: string; agent: string; promptVersion: string; provider: string; model: string; ok: boolean; cached: boolean; inputTokens: number; outputTokens: number; costUsd: number | null; latencyMs: number; error?: string; errorCode?: string };

/** Persistence hooks. Phase 3 plugs in a Postgres-backed store (api_cache + ai_request_logs); tests and mock mode can use the in-memory one. */
export interface AiStore {
  getCache(key: string): Promise<unknown | undefined>;
  setCache(key: string, value: unknown, ttlMs: number): Promise<void>;
  log(entry: AiLogEntry): Promise<void>;
}
export const memoryStore = (): AiStore & { logs: AiLogEntry[]; cache: Map<string, unknown> } => {
  const cache = new Map<string, unknown>(); const logs: AiLogEntry[] = [];
  return { cache, logs, getCache: async (k) => cache.get(k), setCache: async (k, v) => { cache.set(k, v); }, log: async (e) => { logs.push(e); } };
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const DEFAULT_CACHE_TTL_MS = 30 * 24 * 3600 * 1000;

/** Stable cache key: provider + model + prompt version + exact system/user text + caller salt. A changed prompt version, model or evidence input is a different key. */
/** JSON Schema for providers that can constrain output to it (Gemini); undefined if the schema cannot be expressed. */
const LIMITS = new Set(["maxLength", "minLength", "maxItems", "minItems", "maximum", "minimum", "exclusiveMaximum", "exclusiveMinimum", "pattern", "format", "multipleOf"]);
/** Gemini rejects heavily-constrained schemas; keep structure (types, enums, required) and let zod enforce the limits after parsing. */
const strip = (v: unknown): unknown => Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !LIMITS.has(k)).map(([k, x]) => [k, strip(x)])) : v;
function schemaOf(schema: unknown): object | undefined { try { const j = z.toJSONSchema(schema as z.ZodType, { target: "draft-7", io: "input" }) as Record<string, unknown>; delete j.$schema; return strip(j) as object; } catch { return undefined; } }

export function cacheKeyFor(provider: string, model: string, req: { promptVersion: string; system: string; user: string; cacheSalt?: string; maxOutputTokens?: number }) {
  return fingerprint([provider, model, req.promptVersion, req.system, req.user, req.cacheSalt ?? "", String(req.maxOutputTokens ?? "")].join("\u0000")) + fingerprint(req.user + req.system);
}

/** Validated, retried, timed, cancellable, cached, logged structured call. `simulated` is propagated from the provider so downstream code can never confuse mock output with real output. */
export async function runStructured<T extends z.ZodType>(req: AiRequest<T>, provider: AiProvider, o: { store?: AiStore; signal?: AbortSignal } = {}): Promise<AiResult<z.infer<T>>> {
  const model = req.model ?? provider.defaultModel;
  const key = cacheKeyFor(provider.id, model, req);
  const store = o.store ?? memoryStore();
  const log = (e: Partial<AiLogEntry>) => store.log({ at: new Date().toISOString(), agent: req.agent, promptVersion: req.promptVersion, provider: provider.id, model, ok: true, cached: false, inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0, ...e }).catch(() => undefined);
  if (!req.forceRefresh) {
    const hit = await store.getCache(key);
    if (hit !== undefined) {
      const parsed = req.schema.safeParse(hit);
      if (parsed.success) { await log({ cached: true }); return { data: parsed.data, usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0 }, provider: provider.id, model, cached: true, simulated: provider.simulated, cacheKey: key }; }
    }
  }
  const retries = req.maxRetries ?? 2; const timeoutMs = req.timeoutMs ?? 30_000;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (o.signal?.aborted) throw new AiError("cancelled", "Cancelled");
    const t0 = Date.now();
    try {
      const raw = await Promise.race([
        provider.complete({ system: req.system, user: req.user, model, timeoutMs, json: true, agent: req.agent, maxOutputTokens: req.maxOutputTokens, jsonSchema: schemaOf(req.schema), signal: o.signal }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new AiError("timeout", `Timed out after ${timeoutMs}ms`, true)), timeoutMs + 1000)),
      ]);
      let json: unknown;
      try { json = JSON.parse(raw.text.replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { throw new AiError("invalid_output", "Provider did not return JSON", true); }
      let parsed = req.schema.safeParse(json);
      if (!parsed.success && Array.isArray(json)) {   // some models return the bare array / a one-element array instead of the object; accept only unambiguous shapes
        const keys = Object.keys((req.schema as unknown as { shape?: object }).shape ?? {});
        const alt = keys.length === 1 ? req.schema.safeParse({ [keys[0]]: json }) : json.length === 1 ? req.schema.safeParse(json[0]) : parsed;
        if (alt.success) parsed = alt;
      }
      if (!parsed.success) throw new AiError("invalid_output", `Output failed schema validation: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`, true);
      const p = provider.pricing?.(model) ?? null;
      const usage: AiUsage = { inputTokens: raw.inputTokens, outputTokens: raw.outputTokens, costUsd: p ? (raw.inputTokens * p.in + raw.outputTokens * p.out) / 1e6 : provider.simulated ? 0 : null, latencyMs: Date.now() - t0 };
      await store.setCache(key, parsed.data, req.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
      await log({ ...usage });
      return { data: parsed.data, usage, provider: provider.id, model, cached: false, simulated: provider.simulated, cacheKey: key };
    } catch (e) {
      lastErr = e;
      const ae = e instanceof AiError ? e : null;
      await log({ ok: false, latencyMs: Date.now() - t0, error: ae?.message ?? "unexpected error", errorCode: ae?.code ?? "provider_error" });
      if (!ae?.retryable || attempt === retries || o.signal?.aborted) break;
      await sleep(Math.min(ae.retryAfterMs ?? 200 * 2 ** attempt, 15_000));
    }
  }
  throw lastErr instanceof AiError ? lastErr : new AiError("provider_error", "Unknown provider error");
}

export const PlaygroundOutputSchema = z.object({ label: z.string(), summary: z.string(), influencedBy: z.array(z.string()), echoedTask: z.string() });
