import { z } from "zod";

/** Provider-agnostic contract (ADR-0005). Gemini/Claude/OpenAI adapters implement this later. */
export type AiRequest<T extends z.ZodType> = {
  /** logical agent, e.g. "copywriting" – used for logging/cost attribution */
  agent: string;
  promptVersion: string;
  system: string;
  user: string;
  schema: T;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
};

export type AiUsage = { inputTokens: number; outputTokens: number; costUsd: number; latencyMs: number };

export type AiResult<T> = { data: T; usage: AiUsage; provider: string; model: string; cached: boolean };

export type AiErrorCode = "not_configured" | "timeout" | "rate_limited" | "invalid_output" | "provider_error";
export class AiError extends Error {
  constructor(public code: AiErrorCode, message: string, public retryable = false) { super(message); this.name = "AiError"; }
}

export interface AiProvider {
  readonly id: string;
  readonly defaultModel: string;
  /** raw text completion; the runner adds JSON parsing, validation, retries and logging */
  complete(req: { system: string; user: string; model: string; timeoutMs: number; json: true }): Promise<{ text: string; inputTokens: number; outputTokens: number }>;
}
