import type { AiProvider } from "./provider";

const approxTokens = (s: string) => Math.ceil(s.length / 4);

/**
 * Deterministic offline provider. Never calls the network and clearly labels its output as synthetic.
 * It echoes which instructions are in the compiled prompt, which makes the playground useful without keys.
 */
export class MockProvider implements AiProvider {
  readonly id = "mock";
  readonly defaultModel = "mock-1";
  async complete({ system, user }: { system: string; user: string; model: string; timeoutMs: number; json: true }) {
    const blockIds = [...system.matchAll(/\[(blk_[a-z0-9]+)\]/g)].map((m) => m[1]);
    const mandatory = (system.match(/\[MANDATORY\]/g) ?? []).length;
    const out = {
      label: "MOCK_OUTPUT",
      summary: `Synthetic response. ${blockIds.length} custom instruction(s) (${mandatory} mandatory) were in the prompt. No real model was called.`,
      influencedBy: blockIds,
      echoedTask: user.slice(0, 300),
    };
    const text = JSON.stringify(out);
    return { text, inputTokens: approxTokens(system + user), outputTokens: approxTokens(text) };
  }
}
