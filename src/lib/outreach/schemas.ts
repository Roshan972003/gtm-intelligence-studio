import { z } from "zod";

export const PROMPT_VERSIONS = { generate: "outreach.generate@9", critique: "outreach.critique@9", refine: "outreach.refine@9", edit: "outreach.edit@9", copilot: "outreach.copilot@1" } as const;

export const STRATEGIES = ["curiosity", "discovery", "insight", "founder", "peer", "research", "problem", "direct_question", "feedback", "interview", "custom"] as const;
export type StrategyId = (typeof STRATEGIES)[number];
export const STRATEGY_LABELS: Record<StrategyId, string> = { curiosity: "Curiosity-led", discovery: "Customer-discovery-led", insight: "Insight-led", founder: "Founder-led", peer: "Peer-to-peer", research: "Research-led", problem: "Problem-led", direct_question: "Direct question", feedback: "Feedback request", interview: "Interview invitation", custom: "User-defined" };

export const CHANNELS = ["email", "linkedin"] as const;
export type Channel = (typeof CHANNELS)[number];
/** Asset kinds a package can contain. Follow-ups are always CONDITIONAL (no real conversation exists in Phase 4). */
export const ASSET_KINDS = ["email", "email_followup", "linkedin_connection", "linkedin_dm", "linkedin_existing", "linkedin_followup", "linkedin_invite", "linkedin_reply"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const KIND_LABELS: Record<AssetKind, string> = { email: "Email", email_followup: "Follow-up email (conditional)", linkedin_connection: "LinkedIn connection note", linkedin_dm: "LinkedIn first message", linkedin_existing: "LinkedIn message to a connection", linkedin_followup: "LinkedIn follow-up (conditional)", linkedin_invite: "LinkedIn discovery invitation", linkedin_reply: "LinkedIn reply" };
export const channelOf = (k: AssetKind): Channel => (k.startsWith("email") ? "email" : "linkedin");
export const isConditionalKind = (k: AssetKind) => k === "email_followup" || k === "linkedin_followup";

export type AssetRequest = { key: string; kind: AssetKind; channel: Channel; slot: number; angle: string; conditional: boolean };

export const DISCOVERY_GOALS = ["current_workflow", "existing_tools", "manual_effort", "marketing_bottlenecks", "ai_adoption", "automation_opportunities", "trust_oversight", "integration_requirements", "product_feedback", "pilot_interest"] as const;
export type DiscoveryGoal = (typeof DISCOVERY_GOALS)[number];

const ref = z.string().min(1).max(12);
export const ClaimTypeSchema = z.enum(["recipient_fact", "company_fact", "sender_fact", "product_statement", "hypothesis", "opinion", "general"]);
export type ClaimType = z.infer<typeof ClaimTypeSchema>;
export const DraftClaimSchema = z.object({ excerpt: z.string().min(2).max(400), type: ClaimTypeSchema, evidenceRefs: z.array(ref).max(6).default([]) });
export type DraftClaim = z.infer<typeof DraftClaimSchema>;

export const CandidateSchema = z.object({
  assetKey: z.string().min(1).max(40), strategy: z.enum(STRATEGIES), label: z.string().max(80).default(""), subject: z.string().max(200).nullish(), body: z.string().min(1).max(4000),
  discoveryObjective: z.string().transform((v) => v.slice(0, 300)).default(""), primaryQuestion: z.string().transform((v) => v.slice(0, 400)).default(""), rationale: z.string().transform((v) => v.slice(0, 700)).default(""), weaknesses: z.array(z.string().max(240)).max(5).default([]), subjectOptions: z.array(z.string().max(200)).max(4).default([]), claims: z.array(DraftClaimSchema).max(14).default([]),
});
export type Candidate = z.infer<typeof CandidateSchema>;
export const GenerateOutputSchema = z.object({ recommendedStrategy: z.enum(STRATEGIES), strategyReasoning: z.string().max(700).default(""), candidates: z.array(CandidateSchema).max(14) });
export type GenerateOutput = z.infer<typeof GenerateOutputSchema>;

const unit = z.number().min(0).max(1);
export const CritiqueItemSchema = z.object({
  assetKey: z.string().min(1).max(40),
  dimensions: z.object({ factual: unit, relevance: unit, tone: unit, ease: unit, discovery: unit, clarity: unit, subject: unit }),
  personalisation: z.object({ couldSendToAnotherCompany: z.boolean(), meaningfulObservation: z.boolean(), relevantToObjective: z.boolean(), questionFitsRole: z.boolean(), genericCompliment: z.boolean(), repeatsKnownInfo: z.boolean(), notes: z.string().max(400).default("") }),
  instructionViolations: z.array(z.object({ instruction: z.string().max(300), quote: z.string().max(300).default(""), severity: z.enum(["hard", "soft"]) })).max(8).default([]),
  unsupportedClaims: z.array(z.string().max(300)).max(8).default([]),
  humanReview: z.array(z.string().max(300)).max(6).default([]),
  issues: z.array(z.object({ severity: z.enum(["hard", "soft", "info"]), message: z.string().max(300), suggestion: z.string().max(300).default("") })).max(8).default([]),
  summary: z.string().max(500).default(""),
});
export type CritiqueItem = z.infer<typeof CritiqueItemSchema>;
export const CritiqueOutputSchema = z.object({ items: z.array(CritiqueItemSchema).max(14) });
export type CritiqueOutput = z.infer<typeof CritiqueOutputSchema>;

export const RefineOutputSchema = z.object({ subject: z.string().max(200).nullish(), body: z.string().min(1).max(4000), changes: z.array(z.string().max(240)).max(6).default([]), claims: z.array(DraftClaimSchema).max(14).default([]), primaryQuestion: z.string().max(400).default("") });
export type RefineOutput = z.infer<typeof RefineOutputSchema>;
export const EditOutputSchema = RefineOutputSchema;
export const CopilotOutputSchema = z.object({ reply: z.string().min(1).max(2500), proposal: z.object({ subject: z.string().max(200).nullish(), body: z.string().min(1).max(4000), note: z.string().max(300).default(""), claims: z.array(DraftClaimSchema).max(14).default([]) }).nullish() });
export type CopilotOutput = z.infer<typeof CopilotOutputSchema>;

export const EDIT_ACTIONS = ["shorter", "conversational", "professional", "direct", "less_salesy", "improve_opening", "improve_subject", "improve_personalisation", "simplify_question", "remove_context", "strengthen_cta", "rewrite_selection", "custom"] as const;
export type EditAction = (typeof EDIT_ACTIONS)[number];
export const EDIT_LABELS: Record<EditAction, string> = { shorter: "Make it shorter", conversational: "More conversational", professional: "More professional", direct: "More direct", less_salesy: "Reduce sales language", improve_opening: "Improve opening", improve_subject: "Improve subject", improve_personalisation: "Improve personalisation", simplify_question: "Simplify the question", remove_context: "Remove unnecessary context", strengthen_cta: "Strengthen the CTA", rewrite_selection: "Rewrite selection", custom: "Custom instruction" };

export const DRAFT_STATUSES = ["generated", "requires_review", "quality_blocked", "manually_edited", "ready_for_approval", "approved", "rejected", "archived"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];
export const OUTREACH_STATES = ["none", "copied", "manually_sent", "sent_gmail"] as const;
