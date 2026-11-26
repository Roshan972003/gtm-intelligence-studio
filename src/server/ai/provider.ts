import { and, eq, gt, isNull, or } from "drizzle-orm";
import { aiRequestLogs, apiCache, workspaceSettings } from "@/db/schema";
import { AiError, type AiProvider, type ProviderHealth } from "@/lib/ai/provider";
import { GeminiProvider } from "@/lib/ai/gemini";
import { MockProvider } from "@/lib/ai/mock";
import "@/lib/research/mock-behaviours"; // registers the (simulated) research agents on the mock provider
import type { AiStore } from "@/lib/ai/run";
import type { Ctx } from "../db/context";

const num = (v: string | undefined) => (v && Number.isFinite(Number(v)) ? Number(v) : null);

export type ProviderChoice = { provider: "mock" | "gemini"; model: string | null };
export async function getProviderChoice(c: Ctx, env: NodeJS.ProcessEnv = process.env): Promise<ProviderChoice> {
  const [s] = await c.db.select({ p: workspaceSettings.aiProvider, m: workspaceSettings.aiModel }).from(workspaceSettings).where(eq(workspaceSettings.workspaceId, c.ws));
  // the workspace row defaults to "mock"; an explicit env AI_PROVIDER=gemini applies until the user saves a choice that differs
  const provider: "mock" | "gemini" = s?.p === "gemini" ? "gemini" : env.AI_PROVIDER === "gemini" && (!s || s.p === "mock") && !s?.m ? "gemini" : "mock";
  return { provider, model: s?.m || env.GEMINI_MODEL || null };
}

/** Build the provider for this workspace. Secrets come ONLY from the environment; the model is never hardcoded. */
export async function getAiProvider(c: Ctx, env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): Promise<AiProvider> {
  const ch = await getProviderChoice(c, env);
  if (ch.provider === "mock") return new MockProvider();
  if (!env.GEMINI_API_KEY) throw new AiError("not_configured", "Gemini is selected but GEMINI_API_KEY is not set on the server. Set it in your environment and restart, or switch to the mock provider in Settings.");
  if (!ch.model) throw new AiError("not_configured", "No Gemini model is configured. Set GEMINI_MODEL (or pick one in Settings after testing the connection).");
  return new GeminiProvider({ apiKey: env.GEMINI_API_KEY, model: ch.model, fetchImpl, priceInPerM: num(env.GEMINI_PRICE_INPUT_PER_M), priceOutPerM: num(env.GEMINI_PRICE_OUTPUT_PER_M) });
}

/** Status for the UI. Never includes the key – only whether one is present. */
export async function getProviderStatus(c: Ctx, env: NodeJS.ProcessEnv = process.env) {
  const ch = await getProviderChoice(c, env);
  return { selected: ch.provider, model: ch.model, geminiKeyConfigured: Boolean(env.GEMINI_API_KEY), envModel: env.GEMINI_MODEL ?? null, pricingConfigured: num(env.GEMINI_PRICE_INPUT_PER_M) !== null && num(env.GEMINI_PRICE_OUTPUT_PER_M) !== null, simulated: ch.provider === "mock" };
}

export async function testProviderConnection(c: Ctx, env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): Promise<ProviderHealth> {
  const ch = await getProviderChoice(c, env);
  if (ch.provider === "mock") return { provider: "mock", configured: true, reachable: true, simulated: true, message: "Mock provider: offline, deterministic, outputs are labelled simulated." };
  if (!env.GEMINI_API_KEY) return { provider: "gemini", configured: false, simulated: false, message: "GEMINI_API_KEY is not set on the server." };
  const p = new GeminiProvider({ apiKey: env.GEMINI_API_KEY, model: ch.model ?? "", fetchImpl });
  if (!ch.model) {
    try { const models = await p.listModels(); return { provider: "gemini", configured: true, reachable: true, model: null, availableModels: models.slice(0, 50), simulated: false, message: "Connected. No model chosen yet – pick one of the available models." }; }
    catch (e) { return { provider: "gemini", configured: true, reachable: false, simulated: false, message: e instanceof AiError ? e.message : "Could not reach Gemini" }; }
  }
  return p.health();
}
export async function saveProviderChoice(c: Ctx, o: { provider: "mock" | "gemini"; model?: string | null }) {
  await c.db.update(workspaceSettings).set({ aiProvider: o.provider, aiModel: o.model?.trim().slice(0, 120) || null, updatedAt: new Date() }).where(eq(workspaceSettings.workspaceId, c.ws));
}

/** Postgres-backed cache + request log. Cache keys are workspace-prefixed so tenants never share cached AI output. */
export function dbAiStore(c: Ctx): AiStore {
  const k = (key: string) => `ai:${c.ws}:${key}`;
  return {
    async getCache(key) {
      const [r] = await c.db.select({ v: apiCache.value }).from(apiCache).where(and(eq(apiCache.key, k(key)), eq(apiCache.workspaceId, c.ws), or(isNull(apiCache.expiresAt), gt(apiCache.expiresAt, new Date()))));
      return r?.v;
    },
    async setCache(key, value, ttlMs) {
      const expiresAt = new Date(Date.now() + ttlMs);
      await c.db.insert(apiCache).values({ key: k(key), workspaceId: c.ws, value, expiresAt }).onConflictDoUpdate({ target: apiCache.key, set: { value, expiresAt } });
    },
    async log(e) {
      await c.db.insert(aiRequestLogs).values({ workspaceId: c.ws, agent: e.agent, provider: e.provider, model: e.model, promptVersion: e.promptVersion, inputTokens: e.inputTokens, outputTokens: e.outputTokens, costUsd: String(e.costUsd ?? 0), latencyMs: e.latencyMs, ok: e.ok, cached: e.cached, error: e.error ? e.error.slice(0, 300) : null });
    },
  };
}
