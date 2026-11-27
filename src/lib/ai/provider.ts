import { z } from "zod";

/** Provider-agnostic contract (ADR-0005, extended in ADR-0009). */
export type AiRequest<T extends z.ZodType> = {
  /** logical agent, e.g. "research.extract" – used for logging, cost attribution and mock behaviour */
  agent: string;
  promptVersion: string;
  system: string;
  user: string;
  schema: T;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  maxOutputTokens?: number;
  /** skip reading the cache (still writes) – used by explicit "refresh" */
  forceRefresh?: boolean;
  /** how long a cached result stays valid; default 30 days */
  cacheTtlMs?: number;
  /** extra material folded into the cache key (e.g. evidence hashes) */
  cacheSalt?: string;
};

export type AiUsage = { inputTokens: number; outputTokens: number; costUsd: number | null; latencyMs: number };
export type AiResult<T> = { data: T; usage: AiUsage; provider: string; model: string; cached: boolean; simulated: boolean; cacheKey: string };

export type AiErrorCode = "not_configured" | "auth" | "model_unavailable" | "timeout" | "rate_limited" | "invalid_output" | "provider_error" | "cancelled";
export class AiError extends Error {
  constructor(public code: AiErrorCode, message: string, public retryable = false, public retryAfterMs?: number) { super(message); this.name = "AiError"; }
}

export type ProviderHealth = { provider: string; configured: boolean; reachable?: boolean; model?: string | null; modelAvailable?: boolean; availableModels?: string[]; message: string; simulated: boolean };

export interface AiProvider {
  readonly id: string;
  readonly defaultModel: string;
  /** true for providers that fabricate deterministic output – everything derived from them must be labelled simulated */
  readonly simulated: boolean;
  /** raw text completion; the runner adds JSON parsing, validation, retries, caching and logging */
  complete(req: { system: string; user: string; model: string; timeoutMs: number; json: true; agent?: string; maxOutputTokens?: number; jsonSchema?: object; signal?: AbortSignal }): Promise<{ text: string; inputTokens: number; outputTokens: number }>;
  /** optional: Google-Search-grounded lookup. Returns only the page URLs the search found (never trusted text). */
  ground?(req: { query: string; model: string; timeoutMs: number; signal?: AbortSignal }): Promise<{ urls: { url: string; title: string }[]; inputTokens: number; outputTokens: number }>;
  /** per-million-token USD prices if configured, else null (cost then reported as unknown, never guessed) */
  pricing?(model: string): { in: number; out: number } | null;
}
