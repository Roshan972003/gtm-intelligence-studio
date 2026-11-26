import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { instructionVersions } from "@/db/schema";
import { mutate, readState } from "@/server/repos/instructions";
import { importLegacyInstructions } from "@/server/legacy-import";
import { publishAction, restoreAction, saveDraftAction, loadSamplesAction, runPlaygroundAction } from "@/app/instructions/actions";
import { emptyState, publish, saveDraft } from "@/lib/instructions/state";

import { blk, snap } from "./helpers";
import { otherWorkspace, resetDb, testDb } from "./db";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let ctx: Ctx;
beforeAll(async () => { db = await testDb(); });
beforeEach(async () => { ctx = await resetDb(db); });

describe("instruction repository (PGlite / Postgres semantics)", () => {
  it("starts empty and persists draft saves", async () => {
    expect((await readState(ctx)).revision).toBe(0);
    expect((await saveDraftAction(snap([blk({ title: "persist me" })], { "business.productDescription": "p" }), 0)).ok).toBe(true);
    const s = await readState(ctx);
    expect(s.draft.blocks[0].title).toBe("persist me"); expect(s.revision).toBe(1);
  });
  it("serialises concurrent saves (row lock) – exactly one wins per revision", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => saveDraftAction(snap([blk({ title: `w${i}` })]), 0)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await readState(ctx)).revision).toBe(1);
  });
  it("rejects invalid drafts and stale revisions without changing data", async () => {
    expect((await saveDraftAction({ fields: {}, blocks: [{ id: "x" }] }, 0)).ok).toBe(false);
    await saveDraftAction(snap([blk()]), 0);
    expect(await saveDraftAction(snap([]), 0)).toMatchObject({ ok: false, reason: "stale" });
    expect((await readState(ctx)).draft.blocks).toHaveLength(1);
  });
  it("publish → edit → restore flow keeps append-only history", async () => {
    await saveDraftAction(snap([blk({ title: "v1 block" })]), 0);
    expect((await publishAction("first")).ok).toBe(true);
    expect((await publishAction("again")).ok).toBe(false);
    await saveDraftAction(snap([blk({ title: "edited" })]), 1);
    const id = (await readState(ctx)).versions[0].id;
    const r = await restoreAction(id);
    expect(r.ok && r.state.draft.blocks[0].title).toBe("v1 block");
    expect((await readState(ctx)).versions).toHaveLength(1);
    expect((await restoreAction("missing")).ok).toBe(false);
    expect((await readState(ctx)).audit.map((a) => a.action)).toEqual(expect.arrayContaining(["publish", "restore"]));
  });
  it("is workspace-isolated", async () => {
    await saveDraftAction(snap([blk({ title: "mine" })]), 0);
    const other = await otherWorkspace(db);
    expect((await readState(other)).draft.blocks).toHaveLength(0);
    await mutate(other, (s) => { const r = saveDraft(s, snap([blk({ title: "theirs" })]), s.revision); if (!r.ok) throw new Error(); return { state: r.state, result: 0 }; });
    expect((await readState(ctx)).draft.blocks[0].title).toBe("mine");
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
    expect((await runPlaygroundAction({ source: "published", scopes: [], task: "x" })).ok).toBe(false);
    expect((await runPlaygroundAction({ source: "draft", scopes: [], task: "" })).ok).toBe(false);
  });
});

describe("Phase 1 JSON → database migration", () => {
  let dir: string; let file: string;
  const phase1 = () => {
    const r = saveDraft(emptyState("2026-01-01T00:00:00.000Z"), snap([blk({ title: "legacy", classification: "mandatory" })], { "business.productDescription": "legacy product" }), 0, "2026-01-02T00:00:00.000Z");
    if (!r.ok) throw new Error();
    const p = publish(r.state, "v1 note", "2026-01-03T00:00:00.000Z"); if ("error" in p) throw new Error();
    return p.state;
  };
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "gtm-legacy-")); file = path.join(dir, "instructions.json"); });

  it("imports draft, versions and audit; leaves the JSON file untouched", async () => {
    const legacy = phase1(); await writeFile(file, JSON.stringify(legacy));
    const before = await readFile(file, "utf8");
    const res = await importLegacyInstructions(ctx, file);
    expect(res).toMatchObject({ status: "imported", versions: 1, blocks: 1 });
    const s = await readState(ctx);
    expect(s.draft).toEqual(legacy.draft); expect(s.versions[0]).toEqual(legacy.versions[0]); expect(s.revision).toBe(legacy.revision);
    expect(s.audit.map((a) => a.detail)).toContain("Published v1: v1 note");
    expect(await readFile(file, "utf8")).toBe(before);
    await rm(dir, { recursive: true });
  });
  it("is idempotent and repeatable", async () => {
    await writeFile(file, JSON.stringify(phase1()));
    await importLegacyInstructions(ctx, file);
    expect((await importLegacyInstructions(ctx, file)).status).toBe("already_imported");
    expect((await readState(ctx)).versions).toHaveLength(1);
  });
  it("never overwrites existing database data", async () => {
    await saveDraftAction(snap([blk({ title: "db wins" })]), 0);
    await writeFile(file, JSON.stringify(phase1()));
    expect((await importLegacyInstructions(ctx, file)).status).toBe("skipped_existing_data");
    const s = await readState(ctx);
    expect(s.draft.blocks[0].title).toBe("db wins"); expect(s.versions).toHaveLength(0);
  });
  it("keeps corrupt files untouched and reports them; missing file is a no-op", async () => {
    await writeFile(file, "{ corrupt");
    expect((await importLegacyInstructions(ctx, file)).status).toBe("corrupt");
    expect(await readFile(file, "utf8")).toBe("{ corrupt");
    expect((await importLegacyInstructions(ctx, path.join(dir, "nope.json"))).status).toBe("missing");
    expect((await db.select().from(instructionVersions).where(eq(instructionVersions.workspaceId, ctx.ws)))).toHaveLength(0);
  });
});
