import { SAFETY_VIOLATION_PATTERNS } from "./system-rules";
import type { InstructionBlock, InstructionSnapshot, Scope } from "./types";

export type ConflictKind = "safety" | "contradiction" | "avoid_term" | "field_contradiction" | "duplicate";

export type Conflict = {
  id: string;
  kind: ConflictKind;
  /** blocking = cannot be auto-resolved or violates a system rule; warning = informational */
  severity: "blocking" | "warning";
  blockIds: string[];
  fieldKeys?: string[];
  ruleId?: string;
  message: string;
};

const STOP = new Set(
  "the and for with that this from your you are our all any are was were been being have has had not but can will would should could may might use using into onto about than then them they their there these those such when where while what which who whom how why each every per via also only just very more most some many much over under after before between within without".split(" "),
);
const NEG = /\b(never|do not|don't|dont|avoid|must not|mustn't|cannot|can't|no|without|prohibit(?:ed)?|forbid(?:den)?|exclude|stop)\b/gi;
const POS = /\b(always|must|should|include|ensure|require(?:d)?|need to|make sure|open with|start with|end with|mention)\b/gi;

export function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 3);
}

export function polarity(sentence: string): "pos" | "neg" | "none" {
  NEG.lastIndex = 0; POS.lastIndex = 0;
  if (NEG.test(sentence)) return "neg";
  if (POS.test(sentence)) return "pos";
  return "none";
}

export function keyTokens(sentence: string): Set<string> {
  NEG.lastIndex = 0; POS.lastIndex = 0;
  const cleaned = sentence.toLowerCase().replace(NEG, " ").replace(POS, " ");
  const out = new Set<string>();
  for (const w of cleaned.match(/[a-z][a-z-]{2,}/g) ?? []) {
    if (!STOP.has(w)) out.add(w.replace(/(ing|ed|s)$/, ""));
  }
  return out;
}

const CHANNELS: Scope[] = ["email", "linkedin", "follow_up"];
export function scopesCanOverlap(a: InstructionBlock, b: InstructionBlock): boolean {
  if (a.scope === "global" || b.scope === "global") return true;
  if (a.scope === b.scope) {
    return a.scope === "campaign" || a.scope === "company" || a.scope === "prospect" ? (a.scopeTarget ?? "") === (b.scopeTarget ?? "") : true;
  }
  if (CHANNELS.includes(a.scope) && CHANNELS.includes(b.scope)) return true;
  // campaign/prospect blocks can combine with any channel scope in a real task
  const ENTITY: Scope[] = ["campaign", "company", "prospect"];
  if (ENTITY.includes(a.scope) || ENTITY.includes(b.scope)) return true;
  return false;
}

export function blockText(b: InstructionBlock) {
  return `${b.title}. ${b.description}`;
}

export function splitList(text: string | undefined): string[] {
  return (text ?? "").split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Deterministic, explainable heuristics. Not an NLP guarantee – see ADR-0003. */
export function detectConflicts(snapshot: InstructionSnapshot): Conflict[] {
  const conflicts: Conflict[] = [];
  const enabled = snapshot.blocks.filter((b) => b.enabled);

  // 1. Safety: user text that tries to override a system rule
  for (const b of enabled) {
    for (const p of SAFETY_VIOLATION_PATTERNS) {
      if (p.re.test(blockText(b))) {
        conflicts.push({
          id: `safety:${b.id}:${p.ruleId}`, kind: "safety", severity: "blocking", blockIds: [b.id], ruleId: p.ruleId,
          message: `"${b.title || "Untitled"}" ${p.label}. System rule ${p.ruleId} always wins; this block is excluded from effective instructions.`,
        });
        break;
      }
    }
  }
  const unsafe = new Set(conflicts.map((c) => c.blockIds[0]));

  // 2. Contradictions between blocks (sentence-level polarity + shared key tokens)
  const sent = enabled.filter((b) => !unsafe.has(b.id)).map((b) => ({
    b, s: splitSentences(blockText(b)).map((t) => ({ t, p: polarity(t), k: keyTokens(t) })),
  }));
  for (let i = 0; i < sent.length; i++) {
    for (let j = i + 1; j < sent.length; j++) {
      const A = sent[i], B = sent[j];
      if (!scopesCanOverlap(A.b, B.b)) continue;
      let hit: string | null = null;
      for (const x of A.s) {
        if (x.p === "none") continue;
        for (const y of B.s) {
          if (y.p === "none" || y.p === x.p) continue;
          const shared = [...x.k].filter((w) => y.k.has(w));
          if (shared.length >= 2) { hit = shared.slice(0, 4).join(", "); break; }
        }
        if (hit) break;
      }
      if (hit) {
        const bothMandatory = A.b.classification === "mandatory" && B.b.classification === "mandatory";
        conflicts.push({
          id: `contradiction:${A.b.id}:${B.b.id}`, kind: "contradiction", severity: bothMandatory ? "blocking" : "warning",
          blockIds: [A.b.id, B.b.id],
          message: `"${A.b.title || "Untitled"}" and "${B.b.title || "Untitled"}" may contradict each other (shared terms: ${hit}).`,
        });
      }
    }
  }

  // 3. Duplicates
  const seen = new Map<string, InstructionBlock>();
  for (const b of enabled) {
    const key = `${b.scope}:${b.scopeTarget ?? ""}:${b.title.trim().toLowerCase()}`;
    if (!b.title.trim()) continue;
    const prev = seen.get(key);
    if (prev) conflicts.push({ id: `duplicate:${prev.id}:${b.id}`, kind: "duplicate", severity: "warning", blockIds: [prev.id, b.id], message: `Two enabled blocks share the title "${b.title}" in the same scope.` });
    else seen.set(key, b);
  }

  // 4. Avoid-list terms inside mandatory content
  const avoid = splitList(snapshot.fields["outreach.avoidWords"]);
  const mandatoryField = snapshot.fields["outreach.mandatory"] ?? "";
  for (const term of avoid) {
    const re = new RegExp(`\\b${escapeRe(term)}\\b`, "i");
    for (const b of enabled.filter((x) => x.classification === "mandatory" && !unsafe.has(x.id))) {
      if (re.test(blockText(b))) conflicts.push({ id: `avoid:${b.id}:${term}`, kind: "avoid_term", severity: "blocking", blockIds: [b.id], fieldKeys: ["outreach.avoidWords"], message: `Mandatory block "${b.title}" contains "${term}", which is on the words-to-avoid list.` });
    }
    if (mandatoryField && re.test(mandatoryField)) conflicts.push({ id: `avoid:field:${term}`, kind: "avoid_term", severity: "blocking", blockIds: [], fieldKeys: ["outreach.mandatory", "outreach.avoidWords"], message: `Mandatory content contains "${term}", which is on the words-to-avoid list.` });
  }

  // 5. Mandatory vs prohibited structured fields
  const prohibited = splitList(snapshot.fields["outreach.prohibited"]).map((s) => s.toLowerCase());
  for (const line of splitList(mandatoryField)) {
    const l = line.toLowerCase();
    if (l.length > 2 && prohibited.some((p) => p.includes(l) || l.includes(p))) {
      conflicts.push({ id: `field:${l}`, kind: "field_contradiction", severity: "blocking", blockIds: [], fieldKeys: ["outreach.mandatory", "outreach.prohibited"], message: `"${line}" appears in both Mandatory content and Prohibited content.` });
    }
  }
  return conflicts;
}
