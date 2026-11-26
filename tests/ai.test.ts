import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runStructured, aiLog, getProvider } from "@/lib/ai/run";
import { AiError, type AiProvider } from "@/lib/ai/provider";
import { MockProvider } from "@/lib/ai/mock";

const schema = z.object({ label: z.string(), influencedBy: z.array(z.string()) }).passthrough();
const req = (user: string) => ({ agent: "t", promptVersion: "t@1", system: "[MANDATORY][P3][Global][blk_abc123] X", user, schema });

describe("AI runner", () => {
  it("validates mock output and reports which blocks reached the prompt", async () => {
    const r = await runStructured(req("a"), new MockProvider());
    expect(r.data.influencedBy).toEqual(["blk_abc123"]);
    expect(r.usage.costUsd).toBe(0);
  });
  it("caches identical requests", async () => {
    await runStructured(req("cache-me"), new MockProvider());
    const r = await runStructured(req("cache-me"), new MockProvider());
    expect(r.cached).toBe(true);
    expect(aiLog.at(-1)?.cached).toBe(true);
  });
  it("retries retryable failures then succeeds", async () => {
    let n = 0;
    const flaky: AiProvider = { id: "f", defaultModel: "m", complete: async () => { if (++n < 2) throw new AiError("rate_limited", "slow down", true); return { text: '{"label":"ok","influencedBy":[]}', inputTokens: 1, outputTokens: 1 }; } };
    const r = await runStructured({ ...req("flaky"), maxRetries: 2 }, flaky);
    expect(r.data.label).toBe("ok"); expect(n).toBe(2);
  });
  it("fails with invalid_output on schema mismatch and non-JSON", async () => {
    const bad: AiProvider = { id: "b", defaultModel: "m", complete: async () => ({ text: '{"wrong":1}', inputTokens: 1, outputTokens: 1 }) };
    await expect(runStructured({ ...req("bad"), maxRetries: 0 }, bad)).rejects.toMatchObject({ code: "invalid_output" });
    const nonJson: AiProvider = { id: "n", defaultModel: "m", complete: async () => ({ text: "hello", inputTokens: 1, outputTokens: 1 }) };
    await expect(runStructured({ ...req("nj"), maxRetries: 0 }, nonJson)).rejects.toMatchObject({ code: "invalid_output" });
  });
  it("times out slow providers", async () => {
    const slow: AiProvider = { id: "s", defaultModel: "m", complete: () => new Promise(() => {}) };
    await expect(runStructured({ ...req("slow"), timeoutMs: 20, maxRetries: 0 }, slow)).rejects.toMatchObject({ code: "timeout" });
  });
  it("does not retry non-retryable errors", async () => {
    let n = 0;
    const p: AiProvider = { id: "p", defaultModel: "m", complete: async () => { n++; throw new AiError("provider_error", "boom"); } };
    await expect(runStructured({ ...req("nr"), maxRetries: 3 }, p)).rejects.toMatchObject({ code: "provider_error" });
    expect(n).toBe(1);
  });
  it("unimplemented providers fail clearly without needing keys", () => {
    expect(() => getProvider("gemini")).toThrow(/not implemented/);
  });
});
