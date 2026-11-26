import { fingerprint, canonicalJson, withoutTimes } from "./hash";
import { detectConflicts, type Conflict } from "./conflicts";
import { SECTIONS } from "./fields";
import { SYSTEM_RULES, type SystemRule } from "./system-rules";
import {
  SCOPE_LABELS,
  type InstructionBlock, type InstructionRef, type InstructionSnapshot, type ResolutionContext, type Scope,
} from "./types";

/** Higher = more specific. Used as the 2nd resolution key (after mandatory, before priority).
 *  Hierarchy (ADR-0007): global 1 < channel/task 2 < campaign 3 < company 4 < prospect 5. */
export function specificity(scope: Scope): number {
  if (scope === "prospect") return 5;
  if (scope === "company") return 4;
  if (scope === "campaign") return 3;
  if (scope === "global") return 1;
  return 2; // channel / task scopes
}

export function blockApplies(b: InstructionBlock, ctx: ResolutionContext): boolean {
  if (!b.enabled) return false;
  switch (b.scope) {
    case "global": return true;
    case "campaign": {
      const ids = [...(ctx.campaignIds ?? []), ...(ctx.campaignId ? [ctx.campaignId] : [])];
      return ids.length > 0 && (!b.scopeTarget || ids.includes(b.scopeTarget));
    }
    case "company": return !!ctx.companyId && (!b.scopeTarget || b.scopeTarget === ctx.companyId);
    case "prospect": return !!ctx.prospectId && (!b.scopeTarget || b.scopeTarget === ctx.prospectId);
    default: return ctx.scopes.includes(b.scope);
  }
}

export type BlockDecision = {
  block: InstructionBlock;
  status: "included" | "superseded" | "excluded_safety" | "not_applicable" | "disabled";
  /** where the block comes from: "global" or e.g. "company: Acme" (extra blocks supplied by the caller) */
  origin: string;
  rank: number | null;
  reason: string;
};

export type Resolution = {
  systemRules: SystemRule[];
  included: BlockDecision[];
  decisions: BlockDecision[];
  conflicts: (Conflict & { outcome: string })[];
  hasBlockingConflicts: boolean;
  /** "blocked" when mandatory/safety/field conflicts need a human decision before generation may rely on this set */
  status: "ok" | "blocked";
  /** actionable explanations for every blocking conflict */
  blockingReasons: string[];
  compiledText: string;
  contentHash: string;
  /** structured fields that are non-empty and included */
  filledFields: { key: string; label: string; value: string }[];
  emptyFieldCount: number;
};

function cmp(a: InstructionBlock, b: InstructionBlock, orderOf: Map<string, number>): number {
  const m = Number(b.classification === "mandatory") - Number(a.classification === "mandatory");
  if (m) return m;
  const s = specificity(b.scope) - specificity(a.scope);
  if (s) return s;
  const p = b.priority - a.priority;
  if (p) return p;
  return (orderOf.get(a.id) ?? 0) - (orderOf.get(b.id) ?? 0);
}

export function snapshotHash(s: InstructionSnapshot): string {
  return fingerprint(canonicalJson({ fields: s.fields, blocks: s.blocks.map(withoutTimes) }));
}

/**
 * Hierarchical resolution:
 *  1. System rules (immutable) – always first.
 *  2. Blocks that try to violate a system rule are excluded (reported).
 *  3. Contradicting blocks: mandatory beats preferred; mandatory-vs-mandatory is NEVER auto-resolved
 *     (both kept, flagged blocking); otherwise specificity then priority decide, ties stay unresolved.
 *  4. Remaining blocks are ordered: mandatory → specificity → priority → manual order.
 */
export type ExtraBlock = { block: InstructionBlock; origin: string };

export function resolveInstructions(base: InstructionSnapshot, ctx: ResolutionContext, extra: ExtraBlock[] = []): Resolution {
  const snapshot: InstructionSnapshot = extra.length ? { fields: base.fields, blocks: [...base.blocks, ...extra.map((e) => e.block)] } : base;
  const originOf = new Map(extra.map((e) => [e.block.id, e.origin]));
  const orderOf = new Map(snapshot.blocks.map((b, i) => [b.id, i]));
  const all = detectConflicts(snapshot);
  const unsafeIds = new Set(all.filter((c) => c.kind === "safety").flatMap((c) => c.blockIds));
  const decisions = new Map<string, BlockDecision>();

  for (const b of snapshot.blocks) {
    let status: BlockDecision["status"] = "included"; let reason = "Applies to this task";
    if (!b.enabled) { status = "disabled"; reason = "Disabled by you"; }
    else if (!blockApplies(b, ctx)) {
      status = "not_applicable";
      reason = b.scope === "campaign" || b.scope === "prospect" ? `Needs a ${b.scope} id${b.scopeTarget ? ` of "${b.scopeTarget}"` : ""} in context` : `Scope "${SCOPE_LABELS[b.scope]}" not active for this task`;
    } else if (unsafeIds.has(b.id)) { status = "excluded_safety"; reason = "Conflicts with a non-overridable system rule"; }
    decisions.set(b.id, { block: b, status, origin: originOf.get(b.id) ?? "global", rank: null, reason });
  }

  const live = (id: string) => decisions.get(id)?.status === "included";
  const outConflicts: Resolution["conflicts"] = [];
  for (const c of all) {
    // keep field-level conflicts and conflicts whose blocks are all relevant to this task
    if (c.blockIds.length && !c.blockIds.every((id) => decisions.get(id) && ["included", "excluded_safety"].includes(decisions.get(id)!.status))) continue;
    let outcome = "Needs your attention";
    if (c.kind === "safety") outcome = "Block excluded; system rule enforced";
    if (c.kind === "contradiction" && c.blockIds.length === 2 && c.blockIds.every(live)) {
      const [a, b] = c.blockIds.map((id) => decisions.get(id)!.block);
      if (a.classification === "mandatory" && b.classification === "mandatory") {
        outcome = "Unresolved: both mandatory – both kept, you must decide";
      } else {
        const d = cmp(a, b, orderOf);
        const [w, l] = d <= 0 ? [a, b] : [b, a];
        const tie = a.classification === b.classification && specificity(a.scope) === specificity(b.scope) && a.priority === b.priority;
        if (tie) outcome = "Unresolved: equal rank – both kept, you must decide";
        else {
          const why = w.classification !== l.classification ? "mandatory outranks preferred"
            : specificity(w.scope) !== specificity(l.scope) ? `${SCOPE_LABELS[w.scope]} is more specific than ${SCOPE_LABELS[l.scope]}` : `priority ${w.priority} > ${l.priority}`;
          const ld = decisions.get(l.id)!; ld.status = "superseded"; ld.reason = `Superseded by "${w.title}" (${why})`;
          outcome = `Resolved: "${w.title}" wins (${why})`;
        }
      }
    }
    outConflicts.push({ ...c, outcome });
  }

  const included = [...decisions.values()].filter((d) => d.status === "included").sort((x, y) => cmp(x.block, y.block, orderOf));
  included.forEach((d, i) => (d.rank = i + 1));

  const filledFields: Resolution["filledFields"] = [];
  let empty = 0;
  for (const s of SECTIONS) for (const f of s.fields) {
    const v = (snapshot.fields[f.key] ?? "").trim();
    if (v) filledFields.push({ key: f.key, label: `${s.title} › ${f.label}`, value: v }); else empty++;
  }

  const lines: string[] = ["# SYSTEM RULES (non-overridable)", ...SYSTEM_RULES.map((r) => `- [${r.id}] ${r.text}`), ""];
  for (const s of SECTIONS) {
    const rows = filledFields.filter((f) => f.key.startsWith(s.id === "business" ? "business." : `${s.id}.`));
    if (!rows.length) continue;
    lines.push(`# ${s.title.toUpperCase()}`);
    for (const r of rows) lines.push(`## ${r.label.split(" › ")[1]}`, r.value, "");
  }
  if (included.length) {
    lines.push("# CUSTOM INSTRUCTIONS (highest rank first)");
    for (const d of included) {
      const b = d.block;
      lines.push(`${d.rank}. [${b.classification.toUpperCase()}][P${b.priority}][${SCOPE_LABELS[b.scope]}][${b.id}] ${b.title}`, `   ${b.description.replace(/\n/g, "\n   ")}`);
    }
  }
  const compiledText = lines.join("\n").trim();
  return {
    systemRules: SYSTEM_RULES, included, decisions: [...decisions.values()], conflicts: outConflicts,
    hasBlockingConflicts: outConflicts.some((c) => c.severity === "blocking"),
    status: outConflicts.some((c) => c.severity === "blocking") ? "blocked" : "ok",
    blockingReasons: outConflicts.filter((c) => c.severity === "blocking").map((c) => `${c.message} → ${c.kind === "safety" ? "Edit or delete that block; system rules cannot be overridden." : "Resolve by editing one of the conflicting instructions (or change its classification), then re-check."}`),
    compiledText, contentHash: fingerprint(compiledText), filledFields, emptyFieldCount: empty,
  };
}

/** Build the reference stored with each generated message. */
export function buildInstructionRef(v: { id: string; number: number; contentHash: string }, r: Resolution): InstructionRef {
  return { versionId: v.id, versionNumber: v.number, contentHash: v.contentHash, blockIds: r.included.map((d) => d.block.id) };
}
