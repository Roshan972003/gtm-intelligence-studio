import type { AiProvider } from "./provider";

const approxTokens = (s: string) => Math.ceil(s.length / 4);

/** Hook so the research module can register deterministic, clearly-simulated behaviours per agent without this file knowing about research. */
export type MockBehaviour = (req: { system: string; user: string }) => unknown;
const behaviours = new Map<string, MockBehaviour>();
export const registerMockBehaviour = (agent: string, b: MockBehaviour) => { behaviours.set(agent, b); };

/**
 * Deterministic offline provider. Never calls the network. Everything derived from it is `simulated` and must never be blended into real
 * company intelligence or analytics. Unregistered agents get the Phase 1 playground echo.
 */
export class MockProvider implements AiProvider {
  readonly id = "mock"; readonly defaultModel = "mock-1"; readonly simulated = true;
  pricing() { return { in: 0, out: 0 }; }
  async complete({ system, user, agent }: { system: string; user: string; model: string; timeoutMs: number; json: true; agent?: string }) {
    const b = agent ? behaviours.get(agent) : undefined;
    let out: unknown;
    if (b) out = b({ system, user });
    else {
      const blockIds = [...system.matchAll(/\[(blk_[a-z0-9]+)\]/g)].map((m) => m[1]);
      const mandatory = (system.match(/\[MANDATORY\]/g) ?? []).length;
      out = { label: "MOCK_OUTPUT", summary: `Synthetic response. ${blockIds.length} custom instruction(s) (${mandatory} mandatory) were in the prompt. No real model was called.`, influencedBy: blockIds, echoedTask: user.slice(0, 300) };
    }
    const text = JSON.stringify(out);
    return { text, inputTokens: approxTokens(system + user), outputTokens: approxTokens(text) };
  }
}
