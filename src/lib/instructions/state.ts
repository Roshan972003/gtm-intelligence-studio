import { newId } from "./io";
import { withoutTimes } from "./hash";
import { snapshotHash } from "./resolve";
import type { InstructionBlock, InstructionSnapshot, InstructionState, InstructionVersion } from "./types";

export const emptySnapshot = (): InstructionSnapshot => ({ fields: {}, blocks: [] });

export function emptyState(now = new Date().toISOString()): InstructionState {
  return { revision: 0, draft: emptySnapshot(), draftUpdatedAt: now, versions: [], audit: [] };
}

export const latestVersion = (s: InstructionState): InstructionVersion | undefined => s.versions[s.versions.length - 1];

export function isDirty(s: InstructionState): boolean {
  const v = latestVersion(s);
  return v ? v.contentHash !== snapshotHash(s.draft) : snapshotHash(s.draft) !== snapshotHash(emptySnapshot());
}

const audit = (s: InstructionState, action: string, detail: string, now: string) =>
  [...s.audit, { at: now, action, detail }].slice(-200);

/** Stamp updatedAt only on blocks whose content actually changed; keep createdAt stable. */
export function stampBlocks(prev: InstructionBlock[], next: InstructionBlock[], now: string): InstructionBlock[] {
  const byId = new Map(prev.map((b) => [b.id, b]));
  return next.map((b) => {
    const old = byId.get(b.id);
    if (!old) return { ...b, createdAt: b.createdAt || now, updatedAt: now };
    return JSON.stringify({ ...old, updatedAt: 0 }) === JSON.stringify({ ...b, updatedAt: 0 }) ? old : { ...b, createdAt: old.createdAt, updatedAt: now };
  });
}

export type SaveResult = { ok: true; state: InstructionState } | { ok: false; reason: "stale"; state: InstructionState };

/** Optimistic concurrency: a save made against an older revision is rejected rather than clobbering. */
export function saveDraft(s: InstructionState, incoming: InstructionSnapshot, baseRevision: number, now = new Date().toISOString()): SaveResult {
  if (baseRevision !== s.revision) return { ok: false, reason: "stale", state: s };
  return { ok: true, state: { ...s, revision: s.revision + 1, draft: { fields: incoming.fields, blocks: stampBlocks(s.draft.blocks, incoming.blocks, now) }, draftUpdatedAt: now } };
}

export function publish(s: InstructionState, note: string, now = new Date().toISOString()): { state: InstructionState; version: InstructionVersion } | { error: string } {
  if (!isDirty(s)) return { error: "Nothing to publish – the draft matches the latest published version." };
  const number = (latestVersion(s)?.number ?? 0) + 1;
  const version: InstructionVersion = {
    id: newId("ver"), number, publishedAt: now, note: note.trim().slice(0, 500),
    contentHash: snapshotHash(s.draft), snapshot: structuredClone(s.draft),
  };
  return { version, state: { ...s, versions: [...s.versions, version], audit: audit(s, "publish", `Published v${number}${note ? `: ${note}` : ""}`, now) } };
}

/** Restoring copies a version into the DRAFT only. Nothing is deleted; history is append-only. */
export function restoreVersion(s: InstructionState, versionId: string, now = new Date().toISOString()): InstructionState | { error: string } {
  const v = s.versions.find((x) => x.id === versionId);
  if (!v) return { error: "Version not found" };
  return { ...s, revision: s.revision + 1, draft: structuredClone(v.snapshot), draftUpdatedAt: now, audit: audit(s, "restore", `Restored v${v.number} into draft`, now) };
}

export function withAudit(s: InstructionState, action: string, detail: string, now = new Date().toISOString()): InstructionState {
  return { ...s, audit: audit(s, action, detail, now) };
}

/** Line-level diff summary between two snapshots, for the version history UI. */
export function diffSnapshots(a: InstructionSnapshot, b: InstructionSnapshot) {
  const fieldsChanged = [...new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])].filter((k) => (a.fields[k] ?? "") !== (b.fields[k] ?? ""));
  const am = new Map(a.blocks.map((x) => [x.id, x])); const bm = new Map(b.blocks.map((x) => [x.id, x]));
  const added = b.blocks.filter((x) => !am.has(x.id));
  const removed = a.blocks.filter((x) => !bm.has(x.id));
  const modified = b.blocks.filter((x) => {
    const o = am.get(x.id); if (!o) return false;
    return JSON.stringify(withoutTimes(o)) !== JSON.stringify(withoutTimes(x));
  });
  return { fieldsChanged, added, removed, modified };
}
