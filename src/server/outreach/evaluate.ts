import { analyseDraft, type Analysis } from "@/lib/outreach/checks";
import { evaluate, type Evaluation, type Weights } from "@/lib/outreach/score";
import type { CritiqueItem, DraftClaim } from "@/lib/outreach/schemas";
import type { OutreachContext } from "./context";
import type { OutreachSettings } from "./settings";

/** Persisted claims reference evidence by stable id (refs like E1 are only valid within one allow-list). */
export type StoredClaim = { excerpt: string; type: DraftClaim["type"]; evidenceIds: string[] };

export const refsToIds = (claims: DraftClaim[], ctx: OutreachContext): StoredClaim[] => claims.map((c) => ({ excerpt: c.excerpt, type: c.type, evidenceIds: c.evidenceRefs.map((r) => ctx.allow.items.find((e) => e.ref === r)?.id ?? `unknown:${r}`) }));
/** Ids that are no longer eligible become unresolvable refs, which the checker reports as hard `ineligible_evidence` failures. */
export const idsToRefs = (claims: StoredClaim[], ctx: OutreachContext): DraftClaim[] => claims.map((c) => ({ excerpt: c.excerpt, type: c.type, evidenceRefs: c.evidenceIds.map((id) => ctx.allow.items.find((e) => e.id === id)?.ref ?? `GONE-${id.slice(0, 6)}`) }));

export type DraftText = { kind: string; channel: "email" | "linkedin"; subject: string | null; body: string; claims: StoredClaim[]; conditional: boolean };

export function evaluateText(ctx: OutreachContext, s: OutreachSettings, d: DraftText, critique: CritiqueItem | null, o: { criticSimulated?: boolean } = {}): { analysis: Analysis; evaluation: Evaluation } {
  const p = ctx.prospect; const first = p.firstName?.trim() || p.displayName?.trim().split(/\s+/)[0] || null; const q = ctx.primaryQuestion?.text ?? null;
  const analysis = analyseDraft({
    channel: d.channel, kind: d.kind, conditional: d.conditional, subject: d.subject, body: d.body, claims: idsToRefs(d.claims, ctx), allow: ctx.allow.items, recipient: { firstName: first, displayName: p.displayName, companyName: ctx.company?.name ?? null }, otherCompanyNames: ctx.otherCompanyNames,
    sender: ctx.sender ? { name: ctx.sender.name, designation: ctx.sender.designation, organisation: ctx.sender.organisation, affiliation: ctx.sender.affiliation, intro: ctx.sender.intro, approvedClaims: ctx.sender.approvedClaims, complete: !!ctx.sender.name.trim() } : null,
    businessText: ctx.businessText, rules: { avoid: ctx.rules.avoid, mandatoryQuotes: ctx.rules.mandatoryQuotes, genericPhrases: s.genericPhrases, maxEmailWords: s.maxEmailWords, minEmailWords: s.minEmailWords },
    limits: { linkedinConnectionChars: s.linkedinConnectionChars, linkedinMessageChars: s.linkedinMessageChars }, history: { priorOutreachRecorded: ctx.history.priorOutreachRecorded }, suppressed: ctx.suppressed, primaryQuestion: q,
  });
  const evaluation = evaluate(analysis, critique, { weights: s.weights as Weights, threshold: s.qualityThreshold, channel: d.channel, subject: d.subject, primaryQuestion: q, maxWords: s.maxEmailWords, criticSimulated: o.criticSimulated, extraIssues: ctx.instructionMode === "draft_testing" ? [{ id: "draft_instructions", severity: "soft", message: "Generated with unpublished DRAFT instructions – not eligible for approval until regenerated with published instructions." }] : [] });
  return { analysis, evaluation };
}
export { withSignature } from "@/lib/outreach/checks";
