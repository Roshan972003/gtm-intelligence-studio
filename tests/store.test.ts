import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readState, mutate } from "@/server/store";
import { publishAction, restoreAction, saveDraftAction, loadSamplesAction, runPlaygroundAction } from "@/app/instructions/actions";
import { blk, snap } from "./helpers";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "gtm-")); process.env.GTM_DATA_DIR = dir; });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); delete process.env.GTM_DATA_DIR; });

describe("file store (integration)", () => {
  it("starts empty and persists across reads", async () => {
    expect((await readState()).revision).toBe(0);
    const r = await saveDraftAction(snap([blk({ title: "persist me" })], { "business.productDescription": "p" }), 0);
    expect(r.ok).toBe(true);
    const s = await readState();
    expect(s.draft.blocks[0].title).toBe("persist me"); expect(s.revision).toBe(1);
  });
  it("serialises concurrent writes without losing updates", async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => mutate((s) => ({ state: { ...s, revision: s.revision + 1, audit: [...s.audit, { at: String(i), action: "t", detail: String(i) }] }, result: null }))));
    const s = await readState();
    expect(s.revision).toBe(10); expect(s.audit).toHaveLength(10);
  });
  it("rejects invalid drafts and stale revisions", async () => {
    expect((await saveDraftAction({ fields: {}, blocks: [{ id: "x" }] }, 0)).ok).toBe(false);
    await saveDraftAction(snap([blk()]), 0);
    const stale = await saveDraftAction(snap([]), 0);
    expect(stale).toMatchObject({ ok: false, reason: "stale" });
    expect((await readState()).draft.blocks).toHaveLength(1);
  });
  it("publish → edit → restore flow", async () => {
    await saveDraftAction(snap([blk({ title: "v1 block" })]), 0);
    const p = await publishAction("first"); expect(p.ok).toBe(true);
    expect((await publishAction("again")).ok).toBe(false);
    await saveDraftAction(snap([blk({ title: "edited" })]), 1);
    const id = (await readState()).versions[0].id;
    const r = await restoreAction(id);
    expect(r.ok && r.state.draft.blocks[0].title).toBe("v1 block");
    expect((await readState()).versions).toHaveLength(1);
    expect((await restoreAction("missing")).ok).toBe(false);
  });
  it("keeps an unreadable file aside instead of deleting user data", async () => {
    await writeFile(path.join(dir, "instructions.json"), "{ corrupt");
    expect((await readState()).revision).toBe(0);
    expect((await readdir(dir)).some((f) => f.includes("corrupt-"))).toBe(true);
  });
  it("loads samples disabled", async () => {
    const r = await loadSamplesAction();
    expect(r.ok && r.state.draft.blocks.every((b) => b.sample && !b.enabled)).toBe(true);
  });
  it("playground compiles server-side from stored state with the mock provider", async () => {
    await saveDraftAction(snap([blk({ title: "Rule", scope: "email", classification: "mandatory" })]), 0);
    const r = await runPlaygroundAction({ source: "draft", scopes: ["email"], task: "draft an email" });
    expect(r.ok && r.output.influencedBy).toHaveLength(1);
    expect(r.ok && r.provider).toBe("mock");
    const none = await runPlaygroundAction({ source: "draft", scopes: ["linkedin"], task: "x" });
    expect(none.ok && none.output.influencedBy).toHaveLength(0);
    expect((await runPlaygroundAction({ source: "published", scopes: [], task: "x" })).ok).toBe(false);
    expect((await runPlaygroundAction({ source: "draft", scopes: [], task: "" })).ok).toBe(false);
  });
});
