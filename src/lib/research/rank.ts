import { normalizeForMatch } from "./verify";
import type { Analysis } from "./schemas";
import { CATEGORY_CREDIBILITY, type SourceCategory } from "./categories";
import { areaOf, type Area } from "./schemas";

export type FindingRef = { id: string; scope: "company" | "prospect"; category: string; claim: string; excerpt: string; confidence: "low" | "medium" | "high"; verification: string; relevance: number; publicationDate: string | null; firstParty: boolean };
const CONF = { low: 0.35, medium: 0.65, high: 0.9 } as const;

const PAIN_ASSERT = /\b(struggles?|is struggling|are struggling|suffers?|fails? to|failing to|unable to|can'?t|cannot|lacks?|problem is|pain point is|is losing|wastes?|is behind)\b/i;
const HEDGE = /\b(may|might|could|possibly|potentially|suggests?|can create|likely to need|appears)\b/i;
const LEADING_Q = /\b(why (do|are|is) you|how (badly|much) (do|are) you (struggl|suffer)|struggl|suffer|fail(ing)? to|problem with your|what('s| is) wrong|don'?t you|isn'?t it|wouldn'?t you|would you agree)\b/i;
const GENERIC_PRAISE = /\b(great|amazing|impressive|innovative|leading|world-class|love what|fantastic|incredible|best-in-class|cutting-edge)\b/i;

export const isNeutralQuestion = (q: string) => !LEADING_Q.test(q) && q.trim().endsWith("?");
export const specificityOf = (text: string) => { const n = (text.match(/\d+/g) ?? []).length; const p = (text.replace(/^\S+\s/, "").match(/\b[A-Z][a-zA-Z0-9]{2,}/g) ?? []).length; return Math.min(1, (n + p) / 3); };

export type Scored = { score: number; parts: { evidence: number; relevance: number; specificity: number; recency: number; discovery: number; conversation: number; riskPenalty: number } };
/** Transparent, deterministic ranking. Internal heuristic – not a prediction of replies. */
export function scoreOpportunity(o: { findings: FindingRef[]; observation: string; conversationPotential: number; overclaimRisk: "low" | "medium" | "high"; discoveryMatch: boolean | null; now?: Date }): Scored {
  const f = o.findings; const now = (o.now ?? new Date()).getTime();
  const evidence = f.length ? Math.min(1, Math.max(...f.map((x) => CONF[x.confidence] + (x.verification === "verified" ? 0.1 : 0))) ) : 0;
  const relevance = f.length ? f.reduce((n, x) => n + x.relevance, 0) / f.length / 100 : 0;
  const specificity = specificityOf(`${o.observation} ${f.map((x) => x.claim).join(" ")}`);
  const dates = f.map((x) => x.publicationDate).filter(Boolean).map((d) => (now - new Date(d!).getTime()) / 86400000);
  const age = dates.length ? Math.min(...dates) : null;
  const recency = age === null ? 0.4 : age <= 30 ? 1 : age <= 90 ? 0.75 : age <= 365 ? 0.5 : 0.25;
  const discovery = o.discoveryMatch === null ? 0.5 : o.discoveryMatch ? 1 : 0.2;   // 0.5 = "no objectives configured", neutral
  const riskPenalty = o.overclaimRisk === "high" ? 0.35 : o.overclaimRisk === "medium" ? 0.15 : 0;
  const raw = 0.25 * evidence + 0.2 * relevance + 0.15 * specificity + 0.15 * recency + 0.1 * discovery + 0.15 * o.conversationPotential;
  return { score: Math.round(raw * (1 - riskPenalty) * 100), parts: { evidence, relevance, specificity, recency, discovery, conversation: o.conversationPotential, riskPenalty } };
}

export type ValidatedAnalysis = {
  hypotheses: (Analysis["hypotheses"][number] & { confidence: "low" | "medium" })[];
  opportunities: (Analysis["opportunities"][number] & { score: number; parts: Scored["parts"]; general: boolean })[];
  questions: (Analysis["questions"][number] & { generalExploratory: boolean })[];
  avoidTopics: Analysis["avoidTopics"];
  dropped: { kind: string; reason: string; text: string }[];
};
/** Citation + hygiene validation of the (untrusted) model analysis. Anything not tied to this run's accepted findings is dropped, never promoted. */
export function validateAnalysis(a: Analysis, findings: Map<string, FindingRef>, o: { prospectIdentity: boolean; discoveryConfigured: boolean; discoveryKeywords?: string[]; now?: Date }): ValidatedAnalysis {
  const dropped: ValidatedAnalysis["dropped"] = []; const drop = (kind: string, reason: string, text: string) => dropped.push({ kind, reason, text: text.slice(0, 160) });
  const cite = (ids: string[]) => [...new Set(ids)].filter((id) => findings.has(id));
  const sufficient = findings.size >= 2;
  const hypotheses: ValidatedAnalysis["hypotheses"] = [];
  for (const h of a.hypotheses) {
    const ids = cite(h.evidenceFindingIds);
    if (!sufficient) { drop("hypothesis", "insufficient_evidence", h.statement); continue; }
    if (!ids.length) { drop("hypothesis", "no_valid_citation", h.statement); continue; }
    if (PAIN_ASSERT.test(h.statement) || !HEDGE.test(h.statement)) { drop("hypothesis", "stated_as_fact_or_unhedged", h.statement); continue; }
    if (!h.alternativeExplanation.trim() || !h.missingInformation.length) { drop("hypothesis", "missing_alternative_or_gaps", h.statement); continue; }
    if (!isNeutralQuestion(h.question)) { drop("hypothesis", "leading_question", h.statement); continue; }
    hypotheses.push({ ...h, evidenceFindingIds: ids, confidence: h.confidence === "high" ? "medium" : h.confidence }); // unvalidated pain hypotheses never exceed Medium
  }
  const seen = new Set<string>(); const opportunities: ValidatedAnalysis["opportunities"] = [];
  const kw = (o.discoveryKeywords ?? []).map((k) => k.toLowerCase()).filter((k) => k.length > 3);
  for (const x of a.opportunities) {
    const ids = cite(x.evidenceFindingIds); const refs = ids.map((i) => findings.get(i)!);
    if (!ids.length) { drop("opportunity", "no_valid_citation", x.observation); continue; }
    if (x.scope === "prospect" && (!o.prospectIdentity || !refs.some((r) => r.scope === "prospect"))) { drop("opportunity", "individual_claim_without_identity_evidence", x.observation); continue; }
    if (GENERIC_PRAISE.test(x.observation) && specificityOf(x.observation) < 0.34) { drop("opportunity", "generic_praise", x.observation); continue; }
    const key = normalizeForMatch(x.observation); if (seen.has(key)) { drop("opportunity", "duplicate", x.observation); continue; } seen.add(key);
    const text = `${x.observation} ${refs.map((r) => r.claim).join(" ")}`.toLowerCase();
    const discoveryMatch = o.discoveryConfigured ? (kw.length ? kw.some((k) => text.includes(k)) : null) : null;
    const s = scoreOpportunity({ findings: refs, observation: x.observation, conversationPotential: x.conversationPotential, overclaimRisk: x.overclaimRisk, discoveryMatch, now: o.now });
    const external = x.suitableForExternalUse && x.overclaimRisk === "low" && refs.every((r) => r.confidence !== "low");
    opportunities.push({ ...x, evidenceFindingIds: ids, suitableForExternalUse: external, score: s.score, parts: s.parts, general: !o.discoveryConfigured });
  }
  opportunities.sort((p, q) => q.score - p.score);
  const questions: ValidatedAnalysis["questions"] = [];
  for (const q of a.questions) {
    if (!isNeutralQuestion(q.text)) { drop("question", "leading_or_not_a_question", q.text); continue; }
    const ids = cite(q.evidenceFindingIds);
    if (q.evidenceFindingIds.length && !ids.length) { drop("question", "no_valid_citation", q.text); continue; }
    questions.push({ ...q, evidenceFindingIds: ids, generalExploratory: !o.discoveryConfigured || !ids.length });
  }
  return { hypotheses, opportunities, questions, avoidTopics: a.avoidTopics, dropped };
}

export type Quality = { overall: number | null; dims: { key: string; label: string; score: number | null; note: string }[]; missing: string[]; disclaimer: string };
export const QUALITY_DISCLAIMER = "Internal research-quality heuristic. It is not sales qualification, purchase intent, reply likelihood or profile completeness. Unknown values returned honestly are not penalised.";
export function assessQuality(i: {
  sources: { id: string; category: string; ok: boolean; firstParty: boolean; userSupplied: boolean; fetchedAt: Date | null }[];
  findings: { sourceId: string; status: string; area: Area | string; confidence: string; publicationDate: string | null; conflicting: boolean }[];
  requestedAreas: Area[]; prospect: { hasName: boolean } | null; opportunities: number; now?: Date;
}): Quality {
  const now = (i.now ?? new Date()).getTime(); const ok = i.sources.filter((s) => s.ok); const acc = i.findings.filter((f) => f.status === "accepted" || f.status === "flagged");
  const missing: string[] = []; const dims: Quality["dims"] = [];
  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null);
  const withFindings = new Set(acc.map((f) => f.sourceId));
  dims.push({ key: "relevance", label: "Source relevance", score: pct(ok.filter((s) => withFindings.has(s.id)).length, ok.length), note: "share of retrieved sources that yielded at least one usable finding" });
  dims.push({ key: "credibility", label: "Source credibility", score: ok.length ? Math.round((ok.reduce((n, s) => n + CATEGORY_CREDIBILITY[s.category as SourceCategory] * (s.userSupplied ? 0.7 : 1), 0) / ok.length) * 100) : null, note: "category-based prior; first-party pages show what the company says about itself" });
  const areasCovered = i.requestedAreas.filter((a) => acc.some((f) => f.area === a && f.status === "accepted"));
  dims.push({ key: "coverage", label: "Evidence coverage", score: pct(areasCovered.length, i.requestedAreas.length), note: `${areasCovered.length} of ${i.requestedAreas.length} requested areas have an accepted finding` });
  for (const a of i.requestedAreas) if (!areasCovered.includes(a)) missing.push(`No accepted ${a} evidence (reasons may include sources not reachable, nothing relevant published, or claims rejected by verification).`);
  dims.push({ key: "support", label: "Claim support", score: pct(i.findings.filter((f) => f.status === "accepted").length, i.findings.length), note: "accepted ÷ all extracted claims (rejected claims are kept for debugging)" });
  const ages = ok.filter((s) => s.fetchedAt).map((s) => (now - s.fetchedAt!.getTime()) / 86400000);
  dims.push({ key: "freshness", label: "Information freshness", score: ages.length ? Math.round(ages.reduce((n, d) => n + (d <= 7 ? 1 : d <= 30 ? 0.8 : d <= 90 ? 0.55 : 0.3), 0) / ages.length * 100) : null, note: "age of the retrieved sources" });
  const fp = ok.some((s) => s.firstParty); const us = ok.some((s) => s.userSupplied);
  dims.push({ key: "company_identity", label: "Company identity confidence", score: fp ? 90 : us ? 60 : ok.length ? 35 : null, note: fp ? "first-party pages retrieved" : us ? "only user-supplied text" : "no first-party source" });
  if (!fp && ok.length) missing.push("No first-party company page was retrieved, so company identity rests on third-party or user-supplied text.");
  if (i.prospect) { dims.push({ key: "prospect_identity", label: "Prospect identity confidence", score: i.prospect.hasName ? (acc.some((f) => f.area === "prospect") ? 75 : 40) : 10, note: i.prospect.hasName ? "name known; individual evidence only counts when the source names the person" : "no confirmed name – individual-level research is not allowed" }); if (!i.prospect.hasName) missing.push("Prospect has no confirmed name; personalisation is limited to verified company context."); }
  const mk = acc.filter((f) => f.area === "marketing" && f.status === "accepted").length;
  dims.push({ key: "marketing", label: "Marketing intelligence coverage", score: i.requestedAreas.includes("marketing") ? Math.min(100, mk * 25) : null, note: `${mk} accepted marketing finding(s)` });
  dims.push({ key: "personalisation", label: "Personalisation usefulness", score: Math.min(100, i.opportunities * 25), note: `${i.opportunities} validated opportunity(ies)` });
  const conflicts = i.findings.filter((f) => f.conflicting).length;
  dims.push({ key: "contradictions", label: "Contradiction handling", score: conflicts ? 70 : 100, note: conflicts ? `${conflicts} conflicting finding(s) retained for review (not silently resolved)` : "no contradictions detected" });
  const vals = dims.map((d) => d.score).filter((v): v is number => v !== null);
  return { overall: vals.length ? Math.round(vals.reduce((n, v) => n + v, 0) / vals.length) : null, dims, missing, disclaimer: QUALITY_DISCLAIMER };
}
export { areaOf };
