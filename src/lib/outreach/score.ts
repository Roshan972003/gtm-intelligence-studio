import { isNeutralQuestion } from "@/lib/research/rank";
import type { Analysis, ClaimMapping, Issue } from "./checks";
import type { CritiqueItem } from "./schemas";

export const DIMENSIONS = ["factual", "relevance", "tone", "ease", "discovery", "clarity", "subject"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export const DIMENSION_LABELS: Record<Dimension, string> = { factual: "Factual integrity", relevance: "Individual & company relevance", tone: "Natural human tone", ease: "Ease of responding", discovery: "Discovery usefulness", clarity: "Clarity & conciseness", subject: "Subject line quality" };
export type Weights = Record<Dimension, number>;
export const DEFAULT_WEIGHTS: Weights = { factual: 20, relevance: 20, tone: 15, ease: 15, discovery: 15, clarity: 10, subject: 5 };
export const SCORE_DISCLAIMER = "Internal quality heuristic out of 100 – not a validated prediction of replies, response rate or customer interest.";

export type Evaluation = {
  score: number; threshold: number; meetsThreshold: boolean; blocking: boolean; needsReview: boolean; status: "quality_blocked" | "requires_review" | "ready_for_approval";
  dims: Record<Dimension, { points: number; max: number; ai: number | null; deterministic: number; note: string }>;
  issues: Issue[]; hardFailures: Issue[]; softWarnings: Issue[]; mappings: ClaimMapping[];
  personalisation: { substitutionPassed: boolean | null; limitedEvidence: boolean; specificTerms: string[]; ai: CritiqueItem["personalisation"] | null };
  critic: { ran: boolean; simulated: boolean; summary: string; humanReview: string[] }; critique: CritiqueItem | null; wordCount: number; charCount: number; disclaimer: string; evalKey: string;
};

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Deterministic upper bounds per dimension (1 = no objection). The AI critic can only lower these, never raise them. */
function deterministic(a: Analysis, o: { channel: "email" | "linkedin"; subject: string | null; primaryQuestion: string | null; maxWords: number }): Record<Dimension, { v: number; note: string }> {
  const has = (id: string) => a.issues.some((i) => i.id === id); const count = (id: string) => a.issues.filter((i) => i.id === id).length;
  const review = a.mappings.filter((m) => m.status === "needs_review").length;
  const factual = clamp(1 - Math.min(0.5, review * 0.2) - (has("weak_alignment") ? 0.1 : 0) - (has("unhedged_hypothesis") ? 0.1 : 0) - (has("assumes_problem") ? 0.15 : 0));
  const relevance = a.substitution.limitedEvidence ? 0.7 : a.substitution.genericOnly ? 0.35 : 1;
  const tone = clamp(1 - 0.2 * a.genericHits.length - 0.15 * a.salesHits.length - (has("exclamation") ? 0.1 : 0) - (has("generic_compliment") ? 0.2 : 0));
  const ease = clamp((a.questionCount === 1 ? 1 : a.questionCount === 0 ? 0.5 : 0.6) - (has("meeting_request") ? 0.3 : 0) - (has("link_in_first_touch") ? 0.1 : 0) - (a.wordCount > o.maxWords ? 0.2 : 0));
  const q = o.primaryQuestion; const discovery = q ? (isNeutralQuestion(q) && a.questionCount >= 1 ? 1 : 0.5) : a.questionCount >= 1 ? 0.6 : 0.3;
  const clarity = clamp(a.wordCount < 20 ? 0.6 : a.wordCount > o.maxWords ? 1 - (a.wordCount - o.maxWords) / o.maxWords : 1);
  const s = o.subject ?? ""; const subject = o.channel === "linkedin" ? 1 : clamp(1 - (has("subject_long") ? 0.3 : 0) - (has("subject_spammy") ? 0.4 : 0) - (s.trim() ? 0 : 1));
  const n = (v: number, t: string) => ({ v: r2(v), note: v >= 0.95 ? "No deterministic objections" : t });
  return {
    factual: n(factual, `${review} claim(s) need your review${has("assumes_problem") ? "; implies a problem" : ""}`), relevance: n(relevance, a.substitution.limitedEvidence ? "Limited evidence – company-level context only" : "Substitution test: reads as generic"),
    tone: n(tone, `${a.genericHits.length} generic phrase(s), ${a.salesHits.length} sales-style term(s)`), ease: n(ease, `${a.questionCount} question(s); ${a.wordCount} words${count("meeting_request") ? "; asks for a meeting" : ""}`),
    discovery: n(discovery, "Question is missing, not neutral or not the primary question"), clarity: n(clarity, `${a.wordCount} words`), subject: n(subject, "Subject line issues"),
  };
}

export function evaluate(a: Analysis, critique: CritiqueItem | null, o: { weights?: Weights; threshold: number; channel: "email" | "linkedin"; subject: string | null; primaryQuestion: string | null; maxWords: number; criticSimulated?: boolean; extraIssues?: Issue[] }): Evaluation {
  const w = o.weights ?? DEFAULT_WEIGHTS; const det = deterministic(a, o); const issues: Issue[] = [...a.issues, ...(o.extraIssues ?? [])];
  const p = critique?.personalisation ?? null;
  if (!critique) issues.push({ id: "critic_not_run", severity: "soft", message: "The AI critic has not reviewed this version (deterministic checks only).", fix: "Run the AI critic, or acknowledge this when approving." });
  if (critique) {
    for (const v of critique.instructionViolations) issues.push({ id: "instruction_violation", severity: v.severity, message: `Instruction not followed: ${v.instruction}${v.quote ? ` (“${v.quote}”)` : ""}` });
    for (const u of critique.unsupportedClaims) issues.push({ id: "critic_unsupported_claim", severity: "hard", message: `Independent critic could not support: ${u}`, fix: "Remove it or rewrite it to match the evidence." });
    for (const h of critique.humanReview) issues.push({ id: "critic_human_review", severity: "soft", message: `Needs human review: ${h}` });
    for (const x of critique.issues) issues.push({ id: "critic_issue", severity: x.severity, message: x.message, fix: x.suggestion || undefined });
    if (p?.couldSendToAnotherCompany && !a.substitution.limitedEvidence && !a.substitution.genericOnly) issues.push({ id: "critic_generic_disagreement", severity: "soft", message: "The critic judged this message sendable to almost any company, although it cites evidence – review the personalisation." });
    if (p?.genericCompliment) issues.push({ id: "critic_generic_compliment", severity: "soft", message: "The critic reads the personalisation as a generic compliment." });
    if (p?.repeatsKnownInfo) issues.push({ id: "restates_known_info", severity: "soft", message: "It repeats information the recipient already knows." });
  }
  const dims = {} as Evaluation["dims"]; let total = 0;
  for (const d of DIMENSIONS) {
    let ai = critique ? clamp(critique.dimensions[d]) : null;
    if (d === "relevance" && p && ai !== null && (p.couldSendToAnotherCompany || p.genericCompliment)) ai = Math.min(ai, 0.5);
    const v = ai === null ? det[d].v : Math.min(ai, det[d].v);
    const pts = Math.round(v * w[d] * 10) / 10; dims[d] = { points: pts, max: w[d], ai: ai === null ? null : r2(ai), deterministic: det[d].v, note: det[d].note }; total += pts;
  }
  const hardFailures = issues.filter((i) => i.severity === "hard"); const softWarnings = issues.filter((i) => i.severity === "soft");
  const score = Math.round(total); const blocking = hardFailures.length > 0;
  const needsReview = a.mappings.some((m) => m.reviewer === "pending") || softWarnings.some((s) => ["critic_human_review", "weak_alignment", "needs_evidence_review"].includes(s.id)) || !critique;
  const meets = score >= o.threshold;
  const status: Evaluation["status"] = blocking ? "quality_blocked" : needsReview || !meets ? "requires_review" : "ready_for_approval";
  const evalKey = `${score}|${hardFailures.map((h) => h.id).sort().join(",")}|${a.mappings.filter((m) => m.reviewer === "pending").length}|${critique ? "c" : "n"}`;
  return {
    score, threshold: o.threshold, meetsThreshold: meets, blocking, needsReview, status, dims, issues, hardFailures, softWarnings, mappings: a.mappings,
    personalisation: { substitutionPassed: a.substitution.limitedEvidence ? null : !a.substitution.genericOnly, limitedEvidence: a.substitution.limitedEvidence, specificTerms: a.substitution.specificTerms, ai: p },
    critic: { ran: !!critique, simulated: !!o.criticSimulated, summary: critique?.summary ?? "The AI critic did not run for this version – deterministic checks only. A person must review it.", humanReview: critique?.humanReview ?? [] }, critique,
    wordCount: a.wordCount, charCount: a.charCount, disclaimer: SCORE_DISCLAIMER, evalKey,
  };
}
