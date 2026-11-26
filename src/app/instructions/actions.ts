"use server";
import { z } from "zod";
import { mutate, readState } from "@/server/repos/instructions";
import { getContext } from "@/server/db/context";
import { InstructionSnapshotSchema, SCOPES, type InstructionState } from "@/lib/instructions/types";
import { publish, restoreVersion, saveDraft, withAudit, latestVersion } from "@/lib/instructions/state";
import { resolveInstructions } from "@/lib/instructions/resolve";
import { sampleBlocks } from "@/lib/instructions/samples";
import { runStructured, PlaygroundOutputSchema } from "@/lib/ai/run";
import { dbAiStore, getAiProvider } from "@/server/ai/provider";
import { AiError } from "@/lib/ai/provider";

export type SaveResponse = { ok: true; revision: number; draftUpdatedAt: string; stamps: Record<string, { createdAt: string; updatedAt: string }> } | { ok: false; reason: "stale" | "invalid"; message: string };

export async function saveDraftAction(snapshot: unknown, baseRevision: number): Promise<SaveResponse> {
  const parsed = InstructionSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) return { ok: false, reason: "invalid", message: parsed.error.issues[0]?.message ?? "Invalid draft" };
  return mutate(await getContext(), (s) => {
    const r = saveDraft(s, parsed.data, baseRevision);
    if (!r.ok) return { state: s, result: { ok: false, reason: "stale", message: "The draft was changed in another tab. Reload to continue." } as SaveResponse };
    const stamps = Object.fromEntries(r.state.draft.blocks.map((b) => [b.id, { createdAt: b.createdAt, updatedAt: b.updatedAt }]));
    return { state: r.state, result: { ok: true, revision: r.state.revision, draftUpdatedAt: r.state.draftUpdatedAt, stamps } as SaveResponse };
  });
}

export type StateResponse = { ok: true; state: InstructionState } | { ok: false; message: string };

export async function publishAction(note: string): Promise<StateResponse> {
  return mutate(await getContext(), (s) => {
    const r = publish(s, String(note ?? ""));
    return "error" in r ? { state: s, result: { ok: false, message: r.error } as StateResponse } : { state: r.state, result: { ok: true, state: r.state } as StateResponse };
  });
}

export async function restoreAction(versionId: string): Promise<StateResponse> {
  return mutate(await getContext(), (s) => {
    const r = restoreVersion(s, String(versionId));
    return "error" in r ? { state: s, result: { ok: false, message: r.error } as StateResponse } : { state: r, result: { ok: true, state: r } as StateResponse };
  });
}

export async function recordAuditAction(action: string, detail: string): Promise<void> {
  await mutate(await getContext(), (s) => ({ state: withAudit(s, String(action).slice(0, 40), String(detail).slice(0, 300)), result: undefined }));
}

export async function loadSamplesAction(): Promise<StateResponse> {
  return mutate(await getContext(), (s) => {
    const next = saveDraft(s, { fields: s.draft.fields, blocks: [...s.draft.blocks, ...sampleBlocks()] }, s.revision);
    if (!next.ok) return { state: s, result: { ok: false, message: "Draft changed; reload." } as StateResponse };
    const st = withAudit(next.state, "samples", "Loaded synthetic sample blocks (disabled)");
    return { state: st, result: { ok: true, state: st } as StateResponse };
  });
}

const PlaygroundInput = z.object({
  source: z.enum(["draft", "published"]),
  scopes: z.array(z.enum(SCOPES)).max(11),
  campaignId: z.string().max(200).optional(),
  prospectId: z.string().max(200).optional(),
  task: z.string().min(1).max(2000),
});
export type PlaygroundResponse =
  | { ok: true; source: string; versionNumber: number | null; contentHash: string; included: number; blocking: boolean; output: z.infer<typeof PlaygroundOutputSchema>; usage: { inputTokens: number; outputTokens: number; costUsd: number | null }; simulated: boolean; provider: string }
  | { ok: false; message: string };

/** Compiles on the server from stored state (never trusts client-sent instructions) and calls the AI provider (mock in Phase 1). */
export async function runPlaygroundAction(input: unknown): Promise<PlaygroundResponse> {
  const p = PlaygroundInput.safeParse(input);
  if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? "Invalid input" };
  const state = await readState(await getContext());
  const v = latestVersion(state);
  if (p.data.source === "published" && !v) return { ok: false, message: "No published version yet. Publish first, or test the draft." };
  const snap = p.data.source === "published" ? v!.snapshot : state.draft;
  const res = resolveInstructions(snap, { scopes: p.data.scopes, campaignId: p.data.campaignId || undefined, prospectId: p.data.prospectId || undefined });
  try {
    const ctx = await getContext(); const r = await runStructured({ agent: "playground", promptVersion: "playground@1", system: res.compiledText, user: p.data.task, schema: PlaygroundOutputSchema, maxOutputTokens: 1500 }, await getAiProvider(ctx), { store: dbAiStore(ctx) });
    return { ok: true, source: p.data.source, versionNumber: p.data.source === "published" ? v!.number : null, contentHash: res.contentHash, included: res.included.length, blocking: res.hasBlockingConflicts, output: r.data, usage: r.usage, provider: r.provider, simulated: r.simulated };
  } catch (e) {
    return { ok: false, message: e instanceof AiError ? e.message : "Unexpected error" };
  }
}
