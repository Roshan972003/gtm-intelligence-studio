import { looksLikeInjection } from "@/lib/research/html";
import { fingerprint } from "@/lib/instructions/hash";

/**
 * Evidence eligibility for EXTERNAL use (an outreach message a recipient will read). Pure and deterministic.
 *
 * Tiers (never silently promoted):
 *  - verified      a person verified the finding                       → may support factual claims
 *  - user_supplied the user pasted it (their own statement, unverified) → may support claims, labelled "user-supplied"
 *  - source_backed excerpt found in a retrieved source by LEXICAL checks only → usable, but every claim built on it needs human review before approval
 * Lexical matching alone therefore never grants unrestricted external-use eligibility.
 */
export type EvidenceTier = "verified" | "user_supplied" | "source_backed";

export type FindingForEligibility = {
  id: string; companyId: string; prospectId: string | null; scope: "company" | "prospect"; area: string; category: string; claim: string; excerpt: string;
  status: string; verification: string; confidence: "low" | "medium" | "high"; simulated: boolean; evidenceClass: string; retrievedAt: Date | string; conflictGroup: string | null; preferred: boolean; relevance: number;
  source: { id: string; excluded: boolean; injectionSuspected: boolean; firstParty: boolean; userSupplied: boolean; url: string; title: string | null; fetchedAt: Date | string } | null;
};
export type EligibilityContext = { companyId: string; prospectId: string | null; allowSimulated: boolean; now: Date; freshnessDays: { company: number; marketing: number; signals: number; prospect: number } };
export type EligibilityResult = { eligible: boolean; tier: EvidenceTier | null; reasons: string[] };

/** Individual-level claims about achievements, statements, interviews… are the easiest to over-claim: they need a person's verification. */
const NEEDS_VERIFICATION = new Set(["achievements", "statements", "interviews", "posts"]);
const daysSince = (d: Date | string, now: Date) => (now.getTime() - new Date(d).getTime()) / 86_400_000;
const limitFor = (area: string, f: EligibilityContext["freshnessDays"]) => (area === "company" ? f.company : area === "marketing" ? f.marketing : area === "signal" ? f.signals : f.prospect);

export function evaluateEligibility(f: FindingForEligibility, x: EligibilityContext): EligibilityResult {
  const why: string[] = [];
  if (f.companyId !== x.companyId) why.push("Belongs to a different company");
  if (f.scope === "prospect" && f.prospectId !== x.prospectId) why.push("Belongs to a different prospect");
  if (f.status !== "accepted") why.push(f.status === "flagged" ? "Flagged by verification (needs review)" : "Not accepted by verification");
  if (f.verification === "rejected") why.push("Rejected by a person");
  if (f.simulated && !x.allowSimulated) why.push("Simulated (mock provider) – never used for real outreach");
  if (f.confidence === "low" && f.verification !== "verified") why.push("Low confidence and not verified");
  if (!f.source) why.push("Source no longer available");
  else {
    if (f.source.excluded) why.push("Its source was excluded");
    if (f.source.injectionSuspected) why.push("Its source contained instruction-like text");
    if (f.source.id && f.companyId !== x.companyId) why.push("Source belongs to another company");
  }
  if (looksLikeInjection(`${f.claim}\n${f.excerpt}`)) why.push("Contains instruction-like text");
  if (f.conflictGroup && !f.preferred) why.push("Unresolved contradiction – choose the preferred claim first");
  const fetched = f.source?.fetchedAt ?? f.retrievedAt;
  if (daysSince(fetched, x.now) > limitFor(f.area, x.freshnessDays)) why.push("Expired – refresh research before relying on it");
  if (f.scope === "prospect" && NEEDS_VERIFICATION.has(f.category) && f.verification !== "verified") why.push("Claims about an individual's achievements/statements must be verified by you first");
  if (why.length) return { eligible: false, tier: null, reasons: why };
  const tier: EvidenceTier = f.verification === "verified" ? "verified" : f.evidenceClass === "user_supplied" || f.source?.userSupplied ? "user_supplied" : "source_backed";
  return { eligible: true, tier, reasons: [] };
}

export type AllowedEvidence = { id: string; ref: string; scope: "company" | "prospect"; category: string; claim: string; excerpt: string; tier: EvidenceTier; confidence: string; firstParty: boolean; sourceUrl: string; sourceTitle: string | null; relevance: number; hash: string; simulated: boolean };
export type AllowList = { items: AllowedEvidence[]; excluded: { id: string; claim: string; reasons: string[] }[]; hash: string };

const TIER_RANK: Record<EvidenceTier, number> = { verified: 3, user_supplied: 2, source_backed: 1 };

/** Build the per-request evidence allow-list: eligible findings only, strongest first, capped. Short refs (E1…) are what the model sees; real ids never leave the server unmapped. */
export function buildAllowList(findings: FindingForEligibility[], x: EligibilityContext, o: { max?: number; preferCategories?: string[] } = {}): AllowList {
  const excluded: AllowList["excluded"] = []; const ok: (AllowedEvidence & { _rank: number })[] = [];
  for (const f of findings) {
    const r = evaluateEligibility(f, x);
    if (!r.eligible || !r.tier) { excluded.push({ id: f.id, claim: f.claim, reasons: r.reasons }); continue; }
    const pref = o.preferCategories?.includes(f.category) ? 12 : 0;
    ok.push({ id: f.id, ref: "", scope: f.scope, category: f.category, claim: f.claim, excerpt: f.excerpt, tier: r.tier, confidence: f.confidence, firstParty: !!f.source?.firstParty, sourceUrl: f.source?.url ?? "", sourceTitle: f.source?.title ?? null, relevance: f.relevance, simulated: f.simulated, hash: fingerprint(`${f.id}|${f.claim}|${f.excerpt}|${f.verification}`), _rank: TIER_RANK[r.tier] * 100 + f.relevance + pref + (f.scope === "prospect" ? 10 : 0) });
  }
  ok.sort((a, b) => b._rank - a._rank || a.id.localeCompare(b.id));
  const items = ok.slice(0, o.max ?? 8).map(({ _rank, ...e }, i) => { void _rank; return { ...e, ref: `E${i + 1}` }; });
  return { items, excluded, hash: fingerprint(items.map((i) => i.hash).join("|")) };
}
