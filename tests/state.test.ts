import { describe, expect, it } from "vitest";
import { diffSnapshots, emptyState, isDirty, latestVersion, publish, restoreVersion, saveDraft } from "@/lib/instructions/state";
import { buildInstructionRef, resolveInstructions } from "@/lib/instructions/resolve";
import { blk, snap } from "./helpers";

const t = (n: number) => `2026-01-0${n}T00:00:00.000Z`;

describe("draft autosave", () => {
  it("bumps revision and stamps only changed blocks", () => {
    const a = blk({ title: "A" }); const b = blk({ title: "B" });
    const s1 = saveDraft(emptyState(), snap([a, b]), 0, t(1));
    if (!s1.ok) throw new Error();
    const s2 = saveDraft(s1.state, snap([a, { ...b, title: "B2" }]), 1, t(2));
    if (!s2.ok) throw new Error();
    expect(s2.state.revision).toBe(2);
    expect(s2.state.draft.blocks[0].updatedAt).toBe(t(1));
    expect(s2.state.draft.blocks[1].updatedAt).toBe(t(2));
    expect(s2.state.draft.blocks[1].createdAt).toBe(s1.state.draft.blocks[1].createdAt);
  });
  it("rejects stale saves instead of clobbering", () => {
    const s1 = saveDraft(emptyState(), snap([blk()]), 0);
    if (!s1.ok) throw new Error();
    const stale = saveDraft(s1.state, snap([]), 0);
    expect(stale.ok).toBe(false);
    expect(s1.state.draft.blocks).toHaveLength(1);
  });
});

describe("publish & restore", () => {
  const draftWith = (title: string) => { const r = saveDraft(emptyState(), snap([blk({ title })], { "business.productDescription": "x" }), 0, t(1)); if (!r.ok) throw new Error(); return r.state; };
  it("refuses to publish an empty/unchanged draft", () => {
    expect("error" in publish(emptyState(), "")).toBe(true);
  });
  it("creates numbered immutable versions", () => {
    const p1 = publish(draftWith("one"), "first", t(2)); if ("error" in p1) throw new Error();
    expect(p1.version.number).toBe(1);
    expect(isDirty(p1.state)).toBe(false);
    expect("error" in publish(p1.state, "")).toBe(true);
    const r = saveDraft(p1.state, snap([blk({ title: "two" })]), p1.state.revision, t(3)); if (!r.ok) throw new Error();
    expect(isDirty(r.state)).toBe(true);
    const p2 = publish(r.state, "", t(4)); if ("error" in p2) throw new Error();
    expect(p2.state.versions.map((v) => v.number)).toEqual([1, 2]);
    expect(p2.state.versions[0].snapshot.blocks[0].title).toBe("one"); // v1 untouched
  });
  it("published snapshots are deep copies", () => {
    const s = draftWith("one"); const p = publish(s, "", t(2)); if ("error" in p) throw new Error();
    p.state.draft.blocks[0].title = "mutated";
    expect(latestVersion(p.state)!.snapshot.blocks[0].title).toBe("one");
  });
  it("restore copies a version into the draft and keeps history", () => {
    const p1 = publish(draftWith("one"), "", t(2)); if ("error" in p1) throw new Error();
    const r = saveDraft(p1.state, snap([blk({ title: "two" })]), p1.state.revision, t(3)); if (!r.ok) throw new Error();
    const restored = restoreVersion(r.state, p1.version.id, t(4)); if ("error" in restored) throw new Error();
    expect(restored.draft.blocks[0].title).toBe("one");
    expect(restored.versions).toHaveLength(1);
    expect(restored.revision).toBe(r.state.revision + 1);
    expect(isDirty(restored)).toBe(false);
    expect("error" in restoreVersion(r.state, "nope")).toBe(true);
  });
  it("records the exact instruction version used by a message", () => {
    const b = blk({ title: "Short" });
    const p = publish((() => { const r = saveDraft(emptyState(), snap([b]), 0); if (!r.ok) throw new Error(); return r.state; })(), ""); if ("error" in p) throw new Error();
    const res = resolveInstructions(p.version.snapshot, { scopes: [] });
    const ref = buildInstructionRef(p.version, res);
    expect(ref).toEqual({ versionId: p.version.id, versionNumber: 1, contentHash: p.version.contentHash, blockIds: [b.id] });
  });
});

describe("diff", () => {
  it("detects added, removed, modified blocks and changed fields", () => {
    const a = blk({ title: "A" }); const b = blk({ title: "B" }); const c = blk({ title: "C" });
    const d = diffSnapshots(snap([a, b], { f: "1" }), snap([{ ...a, title: "A2" }, c], { f: "2" }));
    expect(d.added.map((x) => x.title)).toEqual(["C"]);
    expect(d.removed.map((x) => x.title)).toEqual(["B"]);
    expect(d.modified.map((x) => x.title)).toEqual(["A2"]);
    expect(d.fieldsChanged).toEqual(["f"]);
  });
});
