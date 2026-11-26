import { describe, expect, it } from "vitest";
import { duplicateBlock, exportJson, exportMarkdown, moveBlock, parseExportJson, parsePlainText, sanitiseImportedBlocks } from "@/lib/instructions/io";
import { InstructionBlockSchema, InstructionSnapshotSchema } from "@/lib/instructions/types";
import { sampleBlocks } from "@/lib/instructions/samples";
import { blk, snap } from "./helpers";

describe("plain-text import", () => {
  it("parses headings, bullets and key:value lines", () => {
    const out = parsePlainText("# Email length\nKeep it under 100 words.\n\n- Never use exclamation marks\n- Be warm\n\nTone: friendly and direct");
    expect(out.map((b) => b.title)).toEqual(["Email length", "Never use exclamation marks", "Be warm", "Tone"]);
    expect(out[1].classification).toBe("mandatory");
    expect(out[2].classification).toBe("preferred");
    expect(out.every((b) => InstructionBlockSchema.safeParse(b).success)).toBe(true);
  });
  it("infers scope from the title and imports as enabled drafts", () => {
    const [b] = parsePlainText("# LinkedIn notes\nKeep under 300 characters.");
    expect(b.scope).toBe("linkedin");
    expect(b.enabled).toBe(true);
  });
  it("returns nothing for blank input", () => expect(parsePlainText("  \n\n ")).toEqual([]));
});

describe("export / import round trip", () => {
  it("JSON export re-imports losslessly", () => {
    const s = snap([blk({ title: "X", classification: "mandatory" })], { "business.productDescription": "hello" });
    const r = parseExportJson(exportJson(s));
    expect(r.ok && r.snapshot).toEqual(s);
  });
  it("rejects malformed or foreign JSON", () => {
    expect(parseExportJson("{nope").ok).toBe(false);
    expect(parseExportJson(JSON.stringify({ format: "other" })).ok).toBe(false);
  });
  it("markdown contains filled fields and block metadata but not empty fields", () => {
    const md = exportMarkdown(snap([blk({ title: "X", enabled: false })], { "business.productDescription": "hello" }));
    expect(md).toContain("hello"); expect(md).toContain("DISABLED"); expect(md).not.toContain("Problem statement");
  });
  it("imported blocks get fresh ids", () => {
    const b = blk(); expect(sanitiseImportedBlocks([b])[0].id).not.toBe(b.id);
  });
});

describe("block helpers", () => {
  it("duplicate creates a new id and drops the sample flag", () => {
    const d = duplicateBlock(blk({ title: "A", sample: true }));
    expect(d.title).toBe("A (copy)"); expect(d.sample).toBeUndefined();
  });
  it("moveBlock reorders and ignores out-of-range moves", () => {
    expect(moveBlock([1, 2, 3], 0, 2)).toEqual([2, 3, 1]);
    expect(moveBlock([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });
  it("sample blocks are valid, synthetic and disabled", () => {
    const s = sampleBlocks();
    expect(InstructionSnapshotSchema.safeParse({ fields: {}, blocks: s }).success).toBe(true);
    expect(s.every((b) => b.sample && !b.enabled)).toBe(true);
  });
});
