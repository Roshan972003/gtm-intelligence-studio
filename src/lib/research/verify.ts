import { normalizeCompanyName, normalizeName } from "@/lib/crm/normalize";
import { looksLikeInjection } from "./html";
import { type RawClaim } from "./schemas";

/** Documented normalisation for excerpt matching: Unicode NFKC, quotes/dashes/ellipses unified, case-folded, whitespace collapsed. */
export function normalizeForMatch(s: string): string {
  return s.normalize("NFKC").replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″]/g, '"').replace(/[‐-―−]/g, "-").replace(/…/g, "...").replace(/\s+/g, " ").trim().toLowerCase();
}
export const excerptInText = (excerpt: string, text: string) => { const e = normalizeForMatch(excerpt).replace(/\.\.\.$|^\.\.\./g, "").trim(); return e.length >= 12 && normalizeForMatch(text).includes(e); };

const STOP = new Set("use uses used using its has for are the and not but can may was you all any per via our out new one two get got let see way that this with from have has been were was will would should could their there which while about into over under after before more most some many much also only just very than then them they these those what when where who whom how why each every both such other another your our its it's and the for are not but can may might use used using".split(" "));
const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, "");
const contentTokens = (s: string, ignore?: Set<string>) => new Set((normalizeForMatch(s).match(/[a-z][a-z-]{2,}/g) ?? []).filter((w) => !STOP.has(w) && !ignore?.has(w)).map(stem));
/** Fraction of the claim's content words that occur in the excerpt. A heuristic guard, NOT proof of semantic support. */
export function alignment(claim: string, excerpt: string, companyName?: string): number {
  // the company's own name appears in almost every claim and says nothing about whether the claim is supported
  const ignore = companyName ? new Set(normalizeForMatch(companyName).split(/\s+/)) : undefined;
  const c = contentTokens(claim, ignore); if (!c.size) return 0; const e = contentTokens(excerpt);
  let hit = 0; for (const w of c) if (e.has(w)) hit++; return hit / c.size;
}
const numbersIn = (s: string) => (s.replace(/(\d),(\d{3})/g, "$1$2").match(/\d+(?:\.\d+)?/g) ?? []);
/** Numbers in the claim must be present in the excerpt (blocks invented figures such as revenue/headcount). */
export const missingNumbers = (claim: string, excerpt: string) => { const ex = new Set(numbersIn(excerpt)); return numbersIn(claim).filter((n) => !ex.has(n)); };
/** Capitalised terms in the middle of a claim (likely proper nouns/products) must be in the excerpt or be the company itself. */
export function missingProperNouns(claim: string, excerpt: string, companyName: string): string[] {
  const ex = normalizeForMatch(excerpt); const co = normalizeCompanyName(companyName);
  const words = claim.replace(/^[^a-z]*/i, "").split(/\s+/).slice(1).map((w) => w.replace(/[^\p{L}\p{N}&.-]/gu, ""));
  return words.filter((w) => /^[A-Z][a-zA-Z0-9&-]{2,}$/.test(w) && !ex.includes(w.toLowerCase()) && !co.includes(w.toLowerCase()));
}

export type SourceCtx = { id: string; companyId: string; url: string; host: string; text: string; category: string; firstParty: boolean; userSupplied: boolean; injectionSuspected: boolean; publishedAt?: string | null };
export type JobCtx = { companyId: string; companyName: string; companyDomain: string | null; prospect: { name: string | null } | null };
export type Verified = { status: "accepted" | "flagged" | "rejected"; reasons: string[]; confidence: "low" | "medium" | "high"; alignment: number; evidenceClass: "source_supported_claim" | "user_supplied"; publicationDate: string | null; claim: RawClaim };

const TECH_USE = /\b(we (use|run|rely on|are built on|built (on|with))|our (tech )?(stack|platform|tools)|powered by|built (on|with)|integrates? with|integration with|using)\b/i;
const NO_INFERENCE = /\b(revenue|arr\b|mrr\b|headcount|number of employees|marketing (budget|spend)|ad spend|growth rate|valuation|funding)\b/i;
const CONF_RANK = { low: 0, medium: 1, high: 2 } as const;
const cap = (c: RawClaim["confidence"], max: RawClaim["confidence"]) => (CONF_RANK[c] > CONF_RANK[max] ? max : c);

function parseDate(s?: string | null): string | null { if (!s) return null; const d = new Date(s); return Number.isNaN(d.getTime()) || d.getFullYear() < 1995 ? null : d.toISOString().slice(0, 10); }

/**
 * Deterministic verification of AI-extracted claims against the sources AUTHORISED for this run.
 * Accepted ≠ true: it means the excerpt exists verbatim in a retrieved source belonging to this company and the claim is lexically
 * aligned with it. Rejected claims are kept (status "rejected") for debugging but are never shown as intelligence.
 */
export function verifyClaims(claims: RawClaim[], sources: Map<string, SourceCtx>, job: JobCtx, now = new Date()): Verified[] {
  const coNorm = normalizeCompanyName(job.companyName); const prospectName = job.prospect?.name ? normalizeName(job.prospect.name) : null;
  return claims.map((claim) => {
    const reasons: string[] = []; let status = "accepted" as Verified["status"]; let confidence = claim.confidence; let a = 0;
    const reject = (r: string) => { status = "rejected"; reasons.push(r); confidence = "low"; };
    const state = () => status; // reads through the closure so TypeScript does not narrow across reject()/flag()
    const flag = (r: string) => { if (status === "accepted") status = "flagged"; reasons.push(r); confidence = "low"; };
    const src = sources.get(claim.sourceId);
    const base = (): Verified => ({ status, reasons, confidence, alignment: a, evidenceClass: src?.userSupplied ? "user_supplied" : "source_supported_claim", publicationDate: parseDate(claim.publicationDate) ?? src?.publishedAt ?? null, claim });
    if (!src) { reject("unknown_source: the cited source is not part of this research run"); return base(); }
    if (src.companyId !== job.companyId) { reject("wrong_company_source: the cited source belongs to a different company"); return base(); }
    if (claim.excerpt.trim().length < 20) reject("excerpt_too_short");
    if (!excerptInText(claim.excerpt, src.text)) reject("excerpt_not_in_source: the excerpt does not occur in the retrieved text");
    if (src.injectionSuspected && (looksLikeInjection(claim.excerpt) || looksLikeInjection(claim.claim))) reject("prompt_injection: claim or excerpt contains instruction-like text from the source");
    if (looksLikeInjection(claim.claim)) reject("prompt_injection: claim text looks like an instruction");
    if (state() === "rejected") return base();

    a = alignment(claim.claim, claim.excerpt, job.companyName);
    const nums = missingNumbers(claim.claim, claim.excerpt); if (nums.length) reject(`claim_not_supported: figure(s) ${nums.join(", ")} are not in the excerpt`);
    if (NO_INFERENCE.test(claim.claim) && !numbersIn(claim.excerpt).length) reject("unsupported_inference: revenue, headcount, spend or growth need an explicit figure in the source");
    if (a < 0.34) reject(`claim_not_supported: only ${Math.round(a * 100)}% of the claim's terms appear in the excerpt`);
    if (state() === "rejected") return base();
    if (a < 0.5) flag(`weak_alignment: ${Math.round(a * 100)}% term overlap – confidence limited`);
    const nouns = missingProperNouns(claim.claim, claim.excerpt, job.companyName); if (nouns.length) flag(`names_not_in_excerpt: ${nouns.slice(0, 3).join(", ")}`);

    if (!src.firstParty && !src.userSupplied) { const t = normalizeForMatch(src.text); if (!(coNorm && t.includes(coNorm)) && !(job.companyDomain && t.includes(job.companyDomain.toLowerCase()))) flag("company_not_mentioned: third-party source does not mention this company"); }
    if (claim.scope === "prospect") {
      if (!prospectName) reject("no_prospect_identity: no confirmed prospect name, so individual-level claims are not allowed");
      else { const parts = prospectName.split(" "); const last = parts[parts.length - 1]; const ex = normalizeForMatch(claim.excerpt); const full = ex.includes(prospectName) || (parts.length > 1 && ex.includes(last) && ex.includes(parts[0][0])); if (!full) reject("individual_attribution_unsupported: the excerpt does not name this person"); }
    }
    if ((claim.category === "martech" || claim.category === "crm_automation") && !(TECH_USE.test(claim.excerpt) && claim.technologyUsage !== "mention")) flag("technology_mention_only: the source mentions a technology but does not state the company uses it");
    if (claim.category === "marketing_hiring" || claim.category === "marketing_recruitment") { /* hiring signals are signals, not proof of internal tooling */ }

    // confidence caps – AI-extracted text never reaches certainty on its own
    if (src.userSupplied) confidence = cap(confidence, "medium");
    else if (!src.firstParty) confidence = cap(confidence, "medium");
    else if (!(a >= 0.7 && state() === "accepted")) confidence = cap(confidence, "medium");
    if (state() === "flagged") confidence = "low";
    const pub = parseDate(claim.publicationDate);
    if (pub && new Date(pub) > new Date(now.getTime() + 86400000)) { flag("publication_date_in_future"); }
    return { ...base(), publicationDate: pub ?? src.publishedAt ?? null };
  });
}
