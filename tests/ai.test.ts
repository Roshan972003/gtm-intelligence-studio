import { describe, expect, it } from "vitest";
import { z } from "zod";
import { memoryStore, runStructured } from "@/lib/ai/run";
import { AiError, type AiProvider } from "@/lib/ai/provider";
import { MockProvider } from "@/lib/ai/mock";
import { GeminiProvider, redact } from "@/lib/ai/gemini";

const schema = z.object({ label: z.string(), influencedBy: z.array(z.string()) }).passthrough();
const req = (user: string) => ({ agent: "t", promptVersion: "t@1", system: "[MANDATORY][P3][Global][blk_abc123] X", user, schema });
const prov = (complete: AiProvider["complete"]): AiProvider => ({ id: "p", defaultModel: "m", simulated: false, complete });
const ok = (text = '{"label":"ok","influencedBy":[]}') => async () => ({ text, inputTokens: 10, outputTokens: 5 });

describe("AI runner", () => {
  it("validates mock output, flags it simulated and reports which blocks reached the prompt", async () => {
    const r = await runStructured(req("a"), new MockProvider());
    expect(r.data.influencedBy).toEqual(["blk_abc123"]); expect(r.simulated).toBe(true); expect(r.usage.costUsd).toBe(0);
  });
  it("caches identical requests; prompt version, model, salt and input change the key", async () => {
    const store = memoryStore(); let n = 0; const p = prov(async () => { n++; return { text: '{"label":"x","influencedBy":[]}', inputTokens: 1, outputTokens: 1 }; });
    await runStructured(req("same"), p, { store }); const hit = await runStructured(req("same"), p, { store });
    expect(hit.cached).toBe(true); expect(n).toBe(1); expect(store.logs.at(-1)?.cached).toBe(true);
    await runStructured({ ...req("same"), promptVersion: "t@2" }, p, { store }); await runStructured({ ...req("same"), cacheSalt: "evidence-2" }, p, { store }); await runStructured({ ...req("same"), model: "other" }, p, { store }); await runStructured(req("different"), p, { store });
    expect(n).toBe(5);
    await runStructured({ ...req("same"), forceRefresh: true }, p, { store }); expect(n).toBe(6);
  });
  it("sends the structure (not the size limits) to the provider and accepts a bare array for a single-array schema", async () => {
    const claims = z.object({ claims: z.array(z.object({ text: z.string().max(5) })).max(3) }); let sent: unknown;
    const p = prov(async (r) => { sent = r.jsonSchema; return { text: '[{"text":"a"}]', inputTokens: 1, outputTokens: 1 }; });
    const r = await runStructured({ ...req("arr"), schema: claims }, p); expect(r.data.claims).toHaveLength(1);
    expect(JSON.stringify(sent)).toContain('"claims"'); expect(JSON.stringify(sent)).not.toMatch(/maxLength|maxItems/);
    await expect(runStructured({ ...req("arr2"), schema: claims }, prov(ok('[{"text":"far too long"}]')))).rejects.toThrow();   // still validated by zod
  });
  it("ignores a cached value that no longer matches the schema", async () => {
    const store = memoryStore(); let n = 0; const p = prov(async () => { n++; return { text: '{"label":"x","influencedBy":[]}', inputTokens: 1, outputTokens: 1 }; });
    const first = await runStructured(req("s"), p, { store }); store.cache.set(first.cacheKey, { wrong: true });
    await runStructured(req("s"), p, { store }); expect(n).toBe(2);
  });
  it("retries retryable failures (honouring retry-after) then succeeds", async () => {
    let n = 0; const r = await runStructured({ ...req("flaky"), maxRetries: 2 }, prov(async () => { if (++n < 2) throw new AiError("rate_limited", "slow", true, 5); return ok()(); }));
    expect(r.data.label).toBe("ok"); expect(n).toBe(2);
  });
  it("fails with invalid_output on schema mismatch and non-JSON; strips code fences", async () => {
    await expect(runStructured({ ...req("bad"), maxRetries: 0 }, prov(ok('{"wrong":1}')))).rejects.toMatchObject({ code: "invalid_output" });
    await expect(runStructured({ ...req("nj"), maxRetries: 0 }, prov(ok("hello")))).rejects.toMatchObject({ code: "invalid_output" });
    expect((await runStructured(req("fence"), prov(ok('```json\n{"label":"f","influencedBy":[]}\n```')))).data.label).toBe("f");
  });
  it("times out slow providers, does not retry non-retryable errors, honours cancellation", async () => {
    await expect(runStructured({ ...req("slow"), timeoutMs: 20, maxRetries: 0 }, prov(() => new Promise(() => {})))).rejects.toMatchObject({ code: "timeout" });
    let n = 0; await expect(runStructured({ ...req("nr"), maxRetries: 3 }, prov(async () => { n++; throw new AiError("auth", "no"); }))).rejects.toMatchObject({ code: "auth" }); expect(n).toBe(1);
    const ac = new AbortController(); ac.abort(); await expect(runStructured(req("c"), prov(ok()), { signal: ac.signal })).rejects.toMatchObject({ code: "cancelled" });
  });
  it("reports unknown cost (null) for live providers without configured pricing; known cost when configured", async () => {
    const live = await runStructured(req("cost1"), prov(ok())); expect(live.usage.costUsd).toBeNull();
    const priced = await runStructured(req("cost2"), { ...prov(ok()), pricing: () => ({ in: 1, out: 2 }) }); expect(priced.usage.costUsd).toBeCloseTo((10 * 1 + 5 * 2) / 1e6);
  });
});

describe("Gemini provider contract (mocked HTTP – no network)", () => {
  const body = (o: object, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers });
  const good = { candidates: [{ content: { parts: [{ text: '{"label":"g","influencedBy":[]}' }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30 } };
  const make = (f: typeof fetch, extra = {}) => new GeminiProvider({ apiKey: "AIzaSyFAKEKEYFAKEKEYFAKEKEYFAKEKEY123", model: "test-model", fetchImpl: f, ...extra });
  const call = (p: GeminiProvider, o: object = {}) => p.complete({ system: "sys", user: "usr", model: "test-model", timeoutMs: 500, json: true, ...o } as never);

  it("sends the key in a header (never the URL), JSON mode, system instruction and token limit; parses text and usage", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const p = make(async (u, init) => { seen = { url: String(u), init: init! }; return body(good); });
    const r = await call(p, { maxOutputTokens: 777 });
    expect(r).toEqual({ text: '{"label":"g","influencedBy":[]}', inputTokens: 120, outputTokens: 30 });
    expect(seen!.url).toContain("/models/test-model:generateContent"); expect(seen!.url).not.toContain("AIza");
    expect((seen!.init.headers as Record<string, string>)["x-goog-api-key"]).toContain("AIza");
    const sent = JSON.parse(String(seen!.init.body)); expect(sent.generationConfig).toMatchObject({ responseMimeType: "application/json", maxOutputTokens: 777 }); expect(sent.systemInstruction.parts[0].text).toBe("sys"); expect(sent.contents[0].parts[0].text).toBe("usr");
  });
  it("classifies errors: 429 retryable with Retry-After, 5xx retryable, 401/403 auth, 404 model, 400 not retryable", async () => {
    const e = async (status: number, headers = {}) => call(make(async () => body({ error: { message: "boom AIzaSyFAKEKEYFAKEKEYFAKEKEYFAKEKEY123" } }, status, headers))).catch((x) => x as AiError);
    expect(await e(429, { "retry-after": "3" })).toMatchObject({ code: "rate_limited", retryable: true, retryAfterMs: 3000 });
    expect(await e(503)).toMatchObject({ code: "provider_error", retryable: true });
    expect(await e(401)).toMatchObject({ code: "auth", retryable: false }); expect(await e(403)).toMatchObject({ code: "auth" });
    expect(await e(404)).toMatchObject({ code: "model_unavailable", retryable: false });
    const bad = await e(400); expect(bad).toMatchObject({ code: "provider_error", retryable: false }); expect(String((bad as AiError).message)).not.toContain("AIza");
  });
  it("handles truncation, safety blocks, empty answers, non-JSON bodies and missing candidates", async () => {
    const run = (o: object) => call(make(async () => body(o))).catch((x) => x as AiError);
    expect(await run({ candidates: [{ content: { parts: [{ text: "{" }] }, finishReason: "MAX_TOKENS" }] })).toMatchObject({ code: "invalid_output", retryable: false });
    expect(await run({ candidates: [{ finishReason: "SAFETY" }] })).toMatchObject({ code: "provider_error" });
    expect(await run({ candidates: [{ content: { parts: [{ text: "  " }] }, finishReason: "STOP" }] })).toMatchObject({ code: "invalid_output" });
    expect(await run({ promptFeedback: { blockReason: "OTHER" } })).toMatchObject({ code: "provider_error" });
    expect(await call(make(async () => new Response("<html>", { status: 200 }))).catch((x) => x)).toMatchObject({ code: "invalid_output" });
  });
  it("times out, maps network errors, and supports cancellation", async () => {
    const hang = make((_u, init) => new Promise((_, rej) => init!.signal!.addEventListener("abort", () => rej(new Error("aborted")))));
    expect(await call(hang, { timeoutMs: 30 }).catch((x) => x)).toMatchObject({ code: "timeout", retryable: true });
    expect(await call(make(async () => { throw new Error("ECONNRESET"); })).catch((x) => x)).toMatchObject({ code: "provider_error", retryable: true });
    const ac = new AbortController(); const p = call(hang, { timeoutMs: 5000, signal: ac.signal }); ac.abort(); expect(await p.catch((x) => x)).toMatchObject({ code: "cancelled" });
  });
  it("lists only generateContent models, verifies the configured model and never exposes the key", async () => {
    const f: typeof fetch = async () => body({ models: [{ name: "models/alpha", supportedGenerationMethods: ["generateContent"] }, { name: "models/embed", supportedGenerationMethods: ["embedContent"] }, { name: "models/test-model", supportedGenerationMethods: ["generateContent", "countTokens"] }] });
    const h = await make(f).health(); expect(h).toMatchObject({ reachable: true, modelAvailable: true, availableModels: ["alpha", "test-model"] }); expect(JSON.stringify(h)).not.toContain("AIza");
    expect(await make(f, { model: "nope" }).health()).toMatchObject({ reachable: true, modelAvailable: false });
    expect(await make(async () => body({}, 403)).health()).toMatchObject({ reachable: false, message: expect.stringMatching(/rejected the API key/) });
  });
  it("redacts key-shaped strings", () => { expect(redact("x AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ0123456 y key=abc123 z")).not.toMatch(/AIza|abc123/); });
  it("pricing is null unless both prices are configured", () => { expect(make(async () => body(good)).pricing()).toBeNull(); expect(make(async () => body(good), { priceInPerM: 1, priceOutPerM: 2 }).pricing()).toEqual({ in: 1, out: 2 }); });
});
