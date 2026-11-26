import { isNeutralQuestion } from "@/lib/research/rank";
import { normalizeForMatch } from "@/lib/research/verify";
import { STRATEGIES, STRATEGY_LABELS, type StrategyId } from "./schemas";

/* ------------------------------------------------------------------ discovery questions ------------------------------------------------------------------ */
export type QuestionSource = "user" | "research" | "campaign" | "instructions" | "general";
export type QuestionCandidate = { id: string; text: string; source: QuestionSource; intent?: string | null; evidenceRefs?: string[] };
export type RankedQuestion = QuestionCandidate & { score: number; usable: boolean; reasons: string[]; flags: string[]; matchesObjective: boolean | null; effort: "low" | "medium" | "high"; label: string };

const CONFIDENTIAL = /\b(revenue|salary|salaries|budget|pricing|how much (do|does) you pay|customer list|clients? list|churn|valuation|headcount|conversion rate|margin)\b/i;
const PURCHASE = /\b(would you (buy|pay|purchase|switch)|willing(ness)? to pay|how much would|purchase intent|sign up|buy (it|this))\b/i;
const MEETING = /\b(call|meeting|chat for|15 minutes|20 minutes|demo|schedule)\b/i;
const WORD = (s: string) => (normalizeForMatch(s).match(/[a-z][a-z-]{3,}/g) ?? []);
const STOP = new Set("what which where when your their about would could should does have this that with from into than then them they being been also more most some such only just like make made much very".split(" "));
const keyTerms = (s: string) => new Set(WORD(s).filter((w) => !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, "")));

export const INTENT_KEYWORDS: Record<string, string[]> = {
  current_workflow: ["workflow", "process", "plan", "coordinate", "day to day"], existing_tools: ["tool", "tools", "stack", "software", "platform"], manual_effort: ["manual", "time", "effort", "repetitive", "hours"],
  marketing_bottlenecks: ["bottleneck", "slow", "hard", "challenge", "difficult", "approval"], ai_adoption: ["ai", "artificial", "automation", "copilot", "assistant"], automation_opportunities: ["automate", "automation", "automated"],
  trust_oversight: ["trust", "oversight", "review", "approve", "control", "human"], integration_requirements: ["integrate", "integration", "connect", "crm", "existing"], product_feedback: ["feedback", "idea", "reaction", "think of"], pilot_interest: ["pilot", "trial", "test", "early"],
};

/** Rank candidate primary questions. Leading, confidential, purchase-intent (unless configured), multi-part or meeting-request questions are not usable as the primary question. */
export function rankQuestions(cands: QuestionCandidate[], o: { objectivesText: string; goals?: string[]; allowPurchaseIntent?: boolean; role?: string | null }): RankedQuestion[] {
  const obj = keyTerms(o.objectivesText + " " + (o.goals ?? []).flatMap((g) => INTENT_KEYWORDS[g] ?? []).join(" ")); const configured = obj.size > 0;
  const seen = new Set<string>(); const out: RankedQuestion[] = [];
  for (const q of cands) {
    const key = normalizeForMatch(q.text); if (!key || seen.has(key)) continue; seen.add(key);
    const reasons: string[] = []; const flags: string[] = []; let usable = true; let score = 50;
    const qs = (q.text.match(/\?/g) ?? []).length; const words = q.text.trim().split(/\s+/).length;
    if (!isNeutralQuestion(q.text)) { usable = false; flags.push("Leading or not phrased as a question"); }
    if (qs > 1 || /\?.*\b(and|also|plus)\b.*\?/i.test(q.text)) { usable = false; flags.push("Several questions in one"); }
    if (CONFIDENTIAL.test(q.text)) { usable = false; flags.push("Asks for confidential information"); }
    if (PURCHASE.test(q.text) && !o.allowPurchaseIntent) { usable = false; flags.push("Asks about purchase intent too early"); }
    if (MEETING.test(q.text)) { score -= 15; flags.push("Reads like a meeting request rather than a question"); }
    if (words > 28) { score -= 12; flags.push("Long – harder to answer quickly"); } else if (words <= 18) { score += 10; reasons.push("Short and easy to answer"); }
    const effort: RankedQuestion["effort"] = words <= 16 ? "low" : words <= 26 ? "medium" : "high";
    let matches: boolean | null = null;
    if (configured) { const t = keyTerms(q.text); let hit = 0; for (const w of t) if (obj.has(w)) hit++; matches = hit >= 2 || (q.intent ? (o.goals ?? []).includes(q.intent) : false); score += matches ? 22 : -8; reasons.push(matches ? "Matches a configured discovery objective" : "Does not clearly match a configured objective"); }
    else reasons.push("No discovery objectives configured – a general exploratory suggestion");
    if (q.source === "user") { score += 30; reasons.push("Chosen by you"); } else if (q.source === "research" && q.evidenceRefs?.length) { score += 8; reasons.push("Linked to eligible evidence"); } else if (q.source === "instructions") { score += 6; reasons.push("From your configured questions"); }
    out.push({ ...q, score: usable ? Math.max(0, Math.min(100, score)) : 0, usable, reasons, flags, matchesObjective: matches, effort, label: configured ? "Objective-ranked" : "General exploratory suggestion" });
  }
  return out.sort((a, b) => Number(b.usable) - Number(a.usable) || b.score - a.score || a.id.localeCompare(b.id));
}

/* ------------------------------------------------------------------ strategy engine ------------------------------------------------------------------ */
export type StrategyInput = {
  hasEvidence: boolean; hasIndividualEvidence: boolean; topEvidenceRef: string | null; topEvidenceVerified: boolean; objectives: string[]; primaryQuestion: string | null; senderIsFounder: boolean; senderHasPeerContext: boolean;
  channel: "email" | "linkedin"; connected: boolean; hasHypothesis: boolean; wantsInterview: boolean; userStrategy?: string | null; roleLabel?: string | null;
};
export type StrategyCandidate = {
  strategy: StrategyId; label: string; eligible: boolean; excludedReason: string | null; why: string; context: string; strongestEvidenceRef: string | null; discoveryObjective: string; primaryQuestion: string | null; effort: "low" | "medium" | "high"; risks: string[]; missing: string[];
  /** transparent qualitative criteria, each 0-3. NOT a probability of a reply. */
  criteria: { relevance: number; credibility: number; simplicity: number; discoveryUsefulness: number }; total: number; rank: number;
};
const obj0 = (i: StrategyInput) => i.objectives[0] ?? "General exploratory learning (no objective configured)";

export function rankStrategies(i: StrategyInput): StrategyCandidate[] {
  const ev = i.hasEvidence; const q = i.primaryQuestion; const base = (s: StrategyId, c: Partial<StrategyCandidate> & { criteria: StrategyCandidate["criteria"] }): StrategyCandidate => ({
    strategy: s, label: STRATEGY_LABELS[s], eligible: true, excludedReason: null, why: "", context: i.roleLabel ?? "Professional context not available", strongestEvidenceRef: i.topEvidenceRef, discoveryObjective: obj0(i), primaryQuestion: q, effort: "low", risks: [], missing: [], total: 0, rank: 0, ...c,
  });
  const miss = (cond: boolean, t: string) => (cond ? [t] : []);
  const list: StrategyCandidate[] = [
    base("research", { why: ev ? "Eligible evidence can anchor a specific, relevant opening." : "No eligible evidence – would need company context.", criteria: { relevance: ev ? (i.hasIndividualEvidence ? 3 : 2) : 0, credibility: i.topEvidenceVerified ? 3 : ev ? 2 : 0, simplicity: 2, discoveryUsefulness: 2 }, risks: ["Observation must stay within the evidence; it must not imply deeper familiarity."], missing: miss(!ev, "Eligible research evidence") }),
    base("discovery", { why: "Frames the message honestly as customer research and asks one easy question.", criteria: { relevance: ev ? 2 : 1, credibility: 3, simplicity: 3, discoveryUsefulness: 3 }, risks: ["Needs a clear, honest reason for asking."], missing: miss(!q, "A primary discovery question") }),
    base("direct_question", { why: "A single, low-effort question with minimal preamble.", criteria: { relevance: ev ? 2 : 1, credibility: 2, simplicity: 3, discoveryUsefulness: q ? 3 : 1 }, risks: ["Little context may feel abrupt without a clear reason."], missing: miss(!q, "A primary discovery question") }),
    base("curiosity", { why: "Opens with genuine curiosity about how the recipient handles a relevant task.", criteria: { relevance: ev ? 2 : 1, credibility: 2, simplicity: 3, discoveryUsefulness: 2 }, risks: ["Curiosity without a specific reason can read as generic."] }),
    base("insight", { why: i.hasHypothesis ? "A hedged, evidence-linked observation can prompt a thoughtful answer." : "No evidence-linked hypothesis available.", criteria: { relevance: i.hasHypothesis ? 3 : 0, credibility: ev ? 2 : 0, simplicity: 2, discoveryUsefulness: 2 }, effort: "medium", risks: ["A hypothesis must never be stated as the recipient's problem."], missing: miss(!i.hasHypothesis, "An evidence-linked, hedged hypothesis") }),
    base("problem", { why: "Asks about a challenge area without assuming it exists for this recipient.", criteria: { relevance: i.hasHypothesis ? 2 : 1, credibility: 1, simplicity: 2, discoveryUsefulness: 2 }, effort: "medium", risks: ["Easy to drift into assuming a pain point – keep it open."] }),
    base("feedback", { why: "Asks for a perspective rather than time.", criteria: { relevance: 1, credibility: 2, simplicity: 2, discoveryUsefulness: 2 }, risks: ["Must not imply a finished product."] }),
    base("interview", { why: i.wantsInterview ? "Your objectives mention interviews or a pilot." : "A call request is heavier than a first-touch question.", criteria: { relevance: 1, credibility: 2, simplicity: 1, discoveryUsefulness: i.wantsInterview ? 3 : 1 }, effort: "high", risks: ["Higher recipient effort for a first touch."] }),
    base("peer", { eligible: i.senderHasPeerContext, excludedReason: i.senderHasPeerContext ? null : "No explicit sender affiliation/designation is configured to support a peer framing.", why: "Writes as a fellow practitioner/learner, using only configured sender context.", criteria: { relevance: 1, credibility: 2, simplicity: 2, discoveryUsefulness: 2 }, risks: ["Peer claims must come only from the sender profile."] }),
    base("founder", { eligible: i.senderIsFounder, excludedReason: i.senderIsFounder ? null : "The sender profile does not state a founder identity.", why: "Direct note from the person building the idea.", criteria: { relevance: 1, credibility: 3, simplicity: 2, discoveryUsefulness: 2 }, risks: ["Only valid when the sender's configured designation supports it."] }),
  ];
  if (i.userStrategy && i.userStrategy.trim()) list.push(base("custom", { why: `Your strategy: ${i.userStrategy.trim().slice(0, 140)}`, criteria: { relevance: 2, credibility: 2, simplicity: 2, discoveryUsefulness: 2 }, risks: ["Follows your description; mandatory rules still apply."] }));
  for (const s of list) { s.total = s.criteria.relevance * 2 + s.criteria.credibility * 2 + s.criteria.simplicity * 2 + s.criteria.discoveryUsefulness * 3 - (s.effort === "high" ? 2 : 0); if (!s.eligible) s.total = -1; if (i.channel === "linkedin" && s.strategy === "interview") s.total -= 2; if (s.strategy === "custom") s.total += 4; }
  const order = [...STRATEGIES]; list.sort((a, b) => b.total - a.total || order.indexOf(a.strategy) - order.indexOf(b.strategy)); list.forEach((s, n) => (s.rank = n + 1));
  return list;
}
