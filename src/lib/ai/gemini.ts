import { AiError, type AiProvider, type ProviderHealth } from "./provider";

export type GeminiConfig = {
  apiKey: string; model: string; baseUrl?: string; fetchImpl?: typeof fetch;
  priceInPerM?: number | null; priceOutPerM?: number | null; temperature?: number;
};
const BASE = "https://generativelanguage.googleapis.com/v1beta";

/** Remove anything key-shaped from text that might be logged or shown. */
export const redact = (s: string, key?: string) => { let t = s.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]").replace(/key=[^&\s"]+/gi, "key=[redacted]"); if (key) t = t.split(key).join("[redacted]"); return t.slice(0, 400); };

export class GeminiProvider implements AiProvider {
  readonly id = "gemini"; readonly simulated = false;
  get defaultModel() { return this.cfg.model; }
  private f: typeof fetch; private base: string;
  constructor(private cfg: GeminiConfig) { this.f = cfg.fetchImpl ?? fetch; this.base = (cfg.baseUrl ?? BASE).replace(/\/$/, ""); }

  pricing() { return this.cfg.priceInPerM != null && this.cfg.priceOutPerM != null ? { in: this.cfg.priceInPerM, out: this.cfg.priceOutPerM } : null; }

  private async call(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(new Error("timeout")), timeoutMs);
    const onAbort = () => ac.abort(new Error("cancelled")); signal?.addEventListener("abort", onAbort);
    try { return await this.f(url, { ...init, signal: ac.signal, headers: { "x-goog-api-key": this.cfg.apiKey, "content-type": "application/json", ...(init.headers as Record<string, string>) } }); }
    catch (e) {
      if (signal?.aborted) throw new AiError("cancelled", "Request cancelled");
      if (ac.signal.aborted) throw new AiError("timeout", `Gemini request timed out after ${timeoutMs}ms`, true);
      throw new AiError("provider_error", `Network error calling Gemini: ${redact(String((e as Error)?.message ?? e), this.cfg.apiKey)}`, true);
    } finally { clearTimeout(t); signal?.removeEventListener("abort", onAbort); }
  }

  private classify(status: number, body: string, headers: Headers): AiError {
    const msg = redact(body, this.cfg.apiKey);
    const ra = Number(headers.get("retry-after")); const retryAfterMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 60_000) : undefined;
    if (status === 429) return new AiError("rate_limited", "Gemini rate limit or quota reached", true, retryAfterMs);
    if (status === 401 || status === 403) return new AiError("auth", "Gemini rejected the API key (check GEMINI_API_KEY and API access)", false);
    if (status === 404) return new AiError("model_unavailable", "The configured Gemini model was not found or is not available to this key", false);
    if (status >= 500) return new AiError("provider_error", `Gemini service error (${status})`, true, retryAfterMs);
    return new AiError("provider_error", `Gemini rejected the request (${status}): ${msg}`, false);
  }

  async complete(r: Parameters<AiProvider["complete"]>[0]) {
    const body = {
      systemInstruction: { parts: [{ text: r.system }] },
      contents: [{ role: "user", parts: [{ text: r.user }] }],
      generationConfig: { responseMimeType: "application/json", temperature: this.cfg.temperature ?? 0.2, ...(r.maxOutputTokens ? { maxOutputTokens: r.maxOutputTokens } : {}), ...(r.jsonSchema ? { responseJsonSchema: r.jsonSchema } : {}), ...(/^gemini-3/.test(r.model) ? { thinkingConfig: { thinkingLevel: "low" } } : {}) },   // Gemini 3 thinking tokens otherwise consume the output budget
    };
    const res = await this.call(`${this.base}/models/${encodeURIComponent(r.model)}:generateContent`, { method: "POST", body: JSON.stringify(body) }, r.timeoutMs, r.signal);
    const text = await res.text();
    if (!res.ok) throw this.classify(res.status, text, res.headers);
    let j: { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }; promptFeedback?: { blockReason?: string } };
    try { j = JSON.parse(text); } catch { throw new AiError("invalid_output", "Gemini returned a non-JSON HTTP body", true); }
    const c = j.candidates?.[0];
    if (!c) throw new AiError("provider_error", `Gemini returned no candidate${j.promptFeedback?.blockReason ? ` (blocked: ${j.promptFeedback.blockReason})` : ""}`, false);
    if (c.finishReason === "MAX_TOKENS") throw new AiError("invalid_output", "Gemini output was cut off by the token limit; raise the output token limit or reduce the input", false);
    if (c.finishReason === "SAFETY" || c.finishReason === "PROHIBITED_CONTENT") throw new AiError("provider_error", "Gemini declined to answer for safety reasons", false);
    const out = (c.content?.parts ?? []).map((p) => p.text ?? "").join("");
    if (!out.trim()) throw new AiError("invalid_output", "Gemini returned an empty answer", true);
    return { text: out, inputTokens: j.usageMetadata?.promptTokenCount ?? 0, outputTokens: (j.usageMetadata?.candidatesTokenCount ?? 0) + (j.usageMetadata?.thoughtsTokenCount ?? 0) };
  }

  /** Grounded lookup: Gemini runs Google Search; we keep ONLY the cited page URLs (they are fetched and verified downstream). Not JSON mode (tools + JSON mode is not universally supported). */
  async ground(r: { query: string; model: string; timeoutMs: number; signal?: AbortSignal }) {
    const body = { contents: [{ role: "user", parts: [{ text: r.query }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0.1, maxOutputTokens: 1500, ...(/^gemini-3/.test(r.model) ? { thinkingConfig: { thinkingLevel: "low" } } : {}) } };
    const res = await this.call(`${this.base}/models/${encodeURIComponent(r.model)}:generateContent`, { method: "POST", body: JSON.stringify(body) }, r.timeoutMs, r.signal);
    const text = await res.text(); if (!res.ok) throw this.classify(res.status, text, res.headers);
    const j = JSON.parse(text) as { candidates?: { groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } };
    const urls = (j.candidates?.[0]?.groundingMetadata?.groundingChunks ?? []).flatMap((c) => (c.web?.uri ? [{ url: c.web.uri, title: String(c.web.title ?? "").slice(0, 200) }] : []));
    return { urls, inputTokens: j.usageMetadata?.promptTokenCount ?? 0, outputTokens: j.usageMetadata?.candidatesTokenCount ?? 0 };
  }

  /** Models this key can call generateContent on (names without the "models/" prefix). */
  async listModels(timeoutMs = 10_000): Promise<string[]> {
    const names: string[] = []; let token = "";
    for (let page = 0; page < 5; page++) {
      const res = await this.call(`${this.base}/models?pageSize=100${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`, { method: "GET" }, timeoutMs);
      const text = await res.text(); if (!res.ok) throw this.classify(res.status, text, res.headers);
      const j = JSON.parse(text) as { models?: { name: string; supportedGenerationMethods?: string[] }[]; nextPageToken?: string };
      for (const m of j.models ?? []) if (m.supportedGenerationMethods?.includes("generateContent")) names.push(m.name.replace(/^models\//, ""));
      if (!j.nextPageToken) break; token = j.nextPageToken;
    }
    return names;
  }

  /** User-initiated connection test (one metadata call, no generation, no tokens spent). */
  async health(): Promise<ProviderHealth> {
    try {
      const models = await this.listModels();
      const ok = models.includes(this.cfg.model);
      return { provider: "gemini", configured: true, reachable: true, model: this.cfg.model, modelAvailable: ok, availableModels: models.slice(0, 50), simulated: false, message: ok ? "Connected. The configured model is available." : `Connected, but model "${this.cfg.model}" is not available to this key. Pick one of the listed models.` };
    } catch (e) {
      return { provider: "gemini", configured: true, reachable: false, model: this.cfg.model, simulated: false, message: e instanceof AiError ? e.message : "Could not reach Gemini" };
    }
  }
}
