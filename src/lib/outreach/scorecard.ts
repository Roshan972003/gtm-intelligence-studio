import { normalizeForMatch } from "@/lib/research/verify";
import { readability } from "./readability";

export type ScoreItem = { id: string; label: string; ok: boolean; hint?: string };
export type ScoreRules = { mandatory: string[]; avoid: string[]; maxWords: number };
const SIGNOFF = /\n\s*\n\s*(thanks|thank you|best|cheers|regards|warmly)[,.!]?\s*\n[\s\S]*$/i;

/** A plain-language checklist of what THIS project requires of every email. Computed live from the current text and the published rules; the quality gate still decides what can be approved. */
export function scorecard(i: { kind: string; subject: string | null; body: string; rules: ScoreRules }): ScoreItem[] {
  if (!i.kind.startsWith("email")) return [];
  const body = i.body.replace(/\r/g, ""); const main = body.replace(SIGNOFF, "").trim(); const norm = normalizeForMatch(body); const words = main ? main.split(/\s+/).length : 0; const items: ScoreItem[] = [];
  items.push({ id: "greeting", label: "Warm greeting (Hi name, or Hi there,)", ok: /^\s*hi (there|[\p{L}][\p{L}'’.-]*),/iu.test(body) });
  for (const p of i.rules.mandatory) items.push({ id: `m:${p}`, label: `Says “${p.length > 44 ? p.slice(0, 43) + "…" : p}”`, ok: norm.includes(normalizeForMatch(p)) });
  items.push({ id: "words", label: `Under ${i.rules.maxWords} words`, ok: words <= i.rules.maxWords, hint: `${words} words` });
  const hit = i.rules.avoid.filter((a) => a.trim().length >= 2 && norm.includes(normalizeForMatch(a))); items.push({ id: "avoid", label: "No blocked words or tool names", ok: hit.length === 0, hint: hit.length ? `Contains: ${hit.slice(0, 3).join(", ")}` : undefined });
  const sw = (i.subject ?? "").trim().split(/\s+/).filter(Boolean).length; items.push({ id: "subject", label: "Honest, short subject (no Re:/Fwd:)", ok: sw >= 3 && sw <= 12 && !/^\s*(re|fwd?)\s*:/i.test(i.subject ?? "") });
  const rd = readability(main); items.push({ id: "read", label: "Easy to read (grade 9 or lower)", ok: rd.grade <= 9, hint: `grade ${rd.grade}` });
  return items;
}
