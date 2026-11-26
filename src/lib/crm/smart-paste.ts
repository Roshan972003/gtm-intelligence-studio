import { canonicalLinkedIn, canonicalWebsite, isFreeMail, normalizeEmail, emailDomain, normalizeUrl } from "./normalize";

/**
 * Deterministic extraction from pasted text. Pasted text is UNTRUSTED DATA: it is never executed, never sent to a model here,
 * and never treated as instructions. Only obvious, mechanically verifiable items are proposed; everything needs user confirmation.
 */
export type Candidate = {
  field: string;               // e.g. "prospect.email"
  label: string;
  value: string;
  /** exact text snippet it came from (for provenance) */
  snippet: string;
  method: "email_pattern" | "url_pattern" | "linkedin_pattern" | "labelled_line";
};
export type Extraction = { original: string; candidates: Candidate[]; truncated: boolean };

export const MAX_PASTE = 50_000;
const EMAIL_G = /[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const URL_G = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi;
const LABELS: [RegExp, string, string][] = [
  [/^(?:company|organi[sz]ation|employer|account)\s*(?:name)?\s*[:\-–]\s*(.+)$/i, "company.name", "Company name"],
  [/^(?:name|full name|contact|person)\s*[:\-–]\s*(.+)$/i, "prospect.displayName", "Prospect name"],
  [/^(?:title|job title|designation|role|position)\s*[:\-–]\s*(.+)$/i, "prospect.designation", "Designation"],
  [/^(?:location|city|based in|hq|headquarters)\s*[:\-–]\s*(.+)$/i, "prospect.location", "Location"],
  [/^(?:industry|sector)\s*[:\-–]\s*(.+)$/i, "company.industry", "Industry"],
  [/^(?:website|site|web)\s*[:\-–]\s*(.+)$/i, "company.website", "Company website"],
];

export function extractFromText(text: string): Extraction {
  const truncated = text.length > MAX_PASTE;
  const t = text.slice(0, MAX_PASTE);
  const out: Candidate[] = []; const seen = new Set<string>();
  const add = (c: Candidate) => { const k = `${c.field}|${c.value.toLowerCase()}`; if (!seen.has(k)) { seen.add(k); out.push(c); } };
  const ctx = (i: number, len: number) => t.slice(Math.max(0, i - 25), Math.min(t.length, i + len + 25)).replace(/\s+/g, " ").trim();

  for (const m of t.matchAll(EMAIL_G)) {
    const e = normalizeEmail(m[0].replace(/[.,;:]+$/, ""));
    if (e) add({ field: "prospect.email", label: "Email", value: e, snippet: ctx(m.index ?? 0, m[0].length), method: "email_pattern" });
  }
  for (const m of t.matchAll(URL_G)) {
    const raw = m[0].replace(/[.,;:!?]+$/, "");
    const snip = ctx(m.index ?? 0, raw.length);
    const li = canonicalLinkedIn(raw, "person");
    if (li) { add({ field: "prospect.linkedinUrl", label: "Prospect LinkedIn", value: li, snippet: snip, method: "linkedin_pattern" }); continue; }
    const lc = canonicalLinkedIn(raw, "company");
    if (lc) { add({ field: "company.linkedinUrl", label: "Company LinkedIn", value: lc, snippet: snip, method: "linkedin_pattern" }); continue; }
    if (/linkedin\.com/i.test(raw)) continue;
    const site = canonicalWebsite(raw);
    if (site) add({ field: "company.website", label: "Possible company website", value: site.website, snippet: snip, method: "url_pattern" });
    else { const u = normalizeUrl(raw); if (u) add({ field: "link", label: "Link", value: u, snippet: snip, method: "url_pattern" }); }
  }
  for (const line of t.split(/\r?\n/)) {
    const l = line.trim();
    for (const [re, field, label] of LABELS) {
      const m = l.match(re);
      if (m && m[1].trim().length <= 200) {
        let v = m[1].trim();
        if (field === "company.website") { const c = canonicalWebsite(v); if (!c) continue; v = c.website; }
        add({ field, label, value: v, snippet: l.slice(0, 160), method: "labelled_line" });
      }
    }
  }
  return { original: text, candidates: out, truncated };
}

/** Notes for the UI: a work address on a company domain suggests (but does not establish) the company's domain. */
export function domainHint(email: string): string | null {
  const d = emailDomain(email);
  return isFreeMail(d) ? null : d;
}
