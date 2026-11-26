import { z } from "zod";
import { CATEGORIES, CATEGORY_LABELS, SCOPES, SCOPE_LABELS, InstructionBlockSchema, InstructionSnapshotSchema, type InstructionBlock, type InstructionSnapshot, type Scope, type Category } from "./types";
import { FIELD_BY_KEY, SECTIONS } from "./fields";

export function newId(prefix = "blk"): string {
  const r = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "").slice(0, 10) : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${r}`;
}

export function newBlock(partial: Partial<InstructionBlock> = {}, now = new Date().toISOString()): InstructionBlock {
  return {
    id: newId(), title: "", description: "", category: "other", scope: "global", priority: 3,
    enabled: true, classification: "preferred", createdAt: now, updatedAt: now, ...partial,
  };
}

export function duplicateBlock(b: InstructionBlock, now = new Date().toISOString()): InstructionBlock {
  return { ...b, id: newId(), title: `${b.title || "Untitled"} (copy)`, createdAt: now, updatedAt: now, sample: undefined };
}

export function moveBlock<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = list.slice();
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}

/* ---------- plain-text import ---------- */

const SCOPE_WORDS: [RegExp, Scope][] = [
  [/\blinkedin\b/i, "linkedin"], [/\bfollow[\s-]?up\b/i, "follow_up"], [/\bemail\b/i, "email"],
  [/\bresearch\b/i, "research"], [/\banalytics?\b/i, "analytics"],
];

/**
 * Parse plain text into blocks. Supported shapes (any mix):
 *   - "# Title" / "## Title" headings followed by body lines
 *   - "Title: body" single lines
 *   - bullets ("-", "*", "1.") each becoming one block
 *   - blank-line separated paragraphs
 * A blank line ends the current block (use headings to name it). "MUST/ALWAYS/NEVER/MANDATORY" mark a block mandatory. Imported blocks are NEVER auto-published.
 */
export function parsePlainText(text: string, now = new Date().toISOString()): InstructionBlock[] {
  const out: InstructionBlock[] = [];
  const push = (title: string, body: string) => {
    const t = title.trim(); const d = body.trim();
    if (!t && !d) return;
    const full = `${t} ${d}`;
    const scope = SCOPE_WORDS.find(([re]) => re.test(t))?.[1] ?? "global";
    out.push(newBlock({
      title: (t || d.split(/[.\n]/)[0]).slice(0, 120), description: d || t,
      scope, classification: /\b(must|always|never|mandatory|required)\b/i.test(full) ? "mandatory" : "preferred",
    }, now));
  };
  const lines = text.replace(/\r/g, "").split("\n");
  let title = ""; let body: string[] = [];
  const flush = () => { if (title || body.join("").trim()) push(title, body.join("\n")); title = ""; body = []; };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const h = line.match(/^#{1,4}\s+(.*)$/);
    const bullet = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    const kv = line.match(/^([A-Z][^:]{2,60}):\s+(.+)$/);
    if (h) { flush(); title = h[1]; }
    else if (!line.trim()) { if (!title || body.some((l) => l.trim())) flush(); }
    else if (bullet && !title) { flush(); push("", bullet[1]); }
    else if (kv && !title) { flush(); push(kv[1], kv[2]); }
    else if (bullet) body.push(bullet[1]); else body.push(line);
  }
  flush();
  return out;
}

/* ---------- export / JSON import ---------- */

export const ExportFileSchema = z.object({
  format: z.literal("gtm-master-instructions"),
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  snapshot: InstructionSnapshotSchema,
});

export function exportJson(snapshot: InstructionSnapshot, now = new Date().toISOString()): string {
  return JSON.stringify({ format: "gtm-master-instructions", schemaVersion: 1, exportedAt: now, snapshot }, null, 2);
}

export function parseExportJson(text: string): { ok: true; snapshot: InstructionSnapshot } | { ok: false; error: string } {
  try {
    const r = ExportFileSchema.safeParse(JSON.parse(text));
    return r.success ? { ok: true, snapshot: r.data.snapshot } : { ok: false, error: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 3).join("; ") };
  } catch { return { ok: false, error: "Not valid JSON" }; }
}

export function exportMarkdown(snapshot: InstructionSnapshot): string {
  const out = ["# Master Instructions", ""];
  for (const s of SECTIONS) {
    const rows = s.fields.filter((f) => (snapshot.fields[f.key] ?? "").trim());
    if (!rows.length) continue;
    out.push(`## ${s.title}`, "");
    for (const f of rows) out.push(`### ${FIELD_BY_KEY[f.key].label}`, snapshot.fields[f.key].trim(), "");
  }
  if (snapshot.blocks.length) out.push("## Custom instructions", "");
  for (const b of snapshot.blocks) {
    out.push(`### ${b.title || "Untitled"}`, `*${b.classification} · P${b.priority} · ${SCOPE_LABELS[b.scope]} · ${CATEGORY_LABELS[b.category]}${b.enabled ? "" : " · DISABLED"}*`, "", b.description, "");
  }
  return out.join("\n");
}

/** Sanitise arbitrary input blocks (e.g. from import) into valid, freshly-identified blocks. */
export function sanitiseImportedBlocks(blocks: InstructionBlock[], now = new Date().toISOString()): InstructionBlock[] {
  return blocks.map((b) => InstructionBlockSchema.parse({ ...b, id: newId(), createdAt: now, updatedAt: now }));
}
export { CATEGORIES, SCOPES };
export type { Category };
