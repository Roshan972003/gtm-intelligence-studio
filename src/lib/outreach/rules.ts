import type { Resolution } from "@/lib/instructions/resolve";

/**
 * Deterministically checkable rules derived from the effective instructions. Free-text rules that cannot be checked mechanically are NOT silently
 * ignored: they stay in the compiled instructions the AI critic evaluates, and are reported in `unchecked` so the UI can say so.
 */
export type OutreachRules = { avoid: string[]; mandatoryQuotes: string[]; unchecked: { source: string; text: string }[] };
const QUOTE = /["“]([^"”\n]{3,120})["”]/g;
const quotes = (t: string) => [...t.matchAll(QUOTE)].map((m) => m[1].trim()).filter(Boolean);
const list = (t: string) => t.split(/[\n,;]+/).map((x) => x.trim().replace(/^[-*•]\s*/, "")).filter((x) => x.length >= 2 && x.length <= 80);
const NEG = /\b(never|do not|don'?t|must not|avoid|prohibit(ed)?|forbidden|no)\b/i; const POS = /\b(always|must|include|mention|add|end with|start with|state)\b/i;

export function extractRules(r: Resolution): OutreachRules {
  const avoid = new Set<string>(); const must = new Set<string>(); const unchecked: OutreachRules["unchecked"] = [];
  const f = (k: string) => r.filledFields.find((x) => x.key === k)?.value ?? "";
  for (const w of list(f("outreach.avoidWords"))) avoid.add(w);
  for (const q of quotes(f("outreach.prohibited"))) avoid.add(q);
  for (const q of quotes(f("outreach.mandatory"))) must.add(q);
  for (const k of ["outreach.prohibited", "outreach.mandatory"]) { const t = f(k); if (t && !quotes(t).length) unchecked.push({ source: k === "outreach.prohibited" ? "Prohibited content" : "Mandatory content", text: t.slice(0, 200) }); }
  for (const d of r.included) {
    const b = d.block; const text = `${b.title}\n${b.description}`; const q = quotes(b.description);
    if (b.classification === "mandatory" || /prohibit|content_rules|compliance/.test(b.category)) {
      if (NEG.test(text) && q.length) q.forEach((x) => avoid.add(x)); else if (POS.test(text) && q.length && b.classification === "mandatory") q.forEach((x) => must.add(x));
      else if (b.classification === "mandatory") unchecked.push({ source: b.title, text: b.description.slice(0, 200) });
    }
  }
  return { avoid: [...avoid], mandatoryQuotes: [...must], unchecked };
}

export const fieldValue = (r: Resolution, key: string) => r.filledFields.find((x) => x.key === key)?.value ?? "";
export const BUSINESS_PRODUCT_KEYS = ["business.productDescription", "business.proposedSolution", "business.developmentStage", "business.valueProposition"] as const;
export const productText = (r: Resolution) => BUSINESS_PRODUCT_KEYS.map((k) => fieldValue(r, k)).filter(Boolean).join("\n");
export const discoveryObjectives = (r: Resolution, extra: (string | null | undefined)[] = []) =>
  [fieldValue(r, "discovery.objectives"), fieldValue(r, "business.discoveryObjectives"), fieldValue(r, "discovery.priorityAreas"), ...extra].flatMap((t) => (t ?? "").split(/\n+/)).map((x) => x.trim()).filter(Boolean).slice(0, 8);
