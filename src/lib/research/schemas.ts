import { z } from "zod";

export const PROMPT_VERSIONS = { extract: "research.extract@1", analyse: "research.analyse@1", paste: "research.paste@1" } as const;

export const AREAS = ["company", "marketing", "signal", "prospect"] as const;
export type Area = (typeof AREAS)[number];
export const CATEGORY_AREA = {
  identity: "company", industry: "company", business_model: "company", products_services: "company", target_customers: "company", positioning: "company", regions: "company", stage: "company", development: "company",
  channels: "marketing", content: "marketing", demand_gen: "marketing", brand_positioning: "marketing", acquisition: "marketing", campaigns: "marketing", martech: "marketing", crm_automation: "marketing", ai_adoption: "marketing", marketing_team: "marketing", marketing_hiring: "marketing", engagement: "marketing", workflows: "marketing",
  product_launch: "signal", expansion: "signal", new_segment: "signal", partnership: "signal", marketing_leadership_change: "signal", marketing_recruitment: "signal", new_campaign: "signal", growth_initiative: "signal", automation_initiative: "signal",
  confirmed_name: "prospect", designation: "prospect", company_association: "prospect", department: "prospect", responsibilities: "prospect", interests: "prospect", achievements: "prospect", posts: "prospect", statements: "prospect", interviews: "prospect", initiatives: "prospect",
} as const satisfies Record<string, Area>;
export type FindingCategory = keyof typeof CATEGORY_AREA;
export const FINDING_CATEGORIES = Object.keys(CATEGORY_AREA) as [FindingCategory, ...FindingCategory[]];
export const areaOf = (c: string): Area => (CATEGORY_AREA as Record<string, Area>)[c] ?? "company";
/** Findings that may suggest a profile field (never written automatically). */
export const CATEGORY_FIELD: Partial<Record<FindingCategory, string>> = { industry: "industry", business_model: "businessModel", stage: "stage", designation: "designation", department: "department" };

export const ClaimSchema = z.object({
  sourceId: z.string().min(1).max(80),
  scope: z.enum(["company", "prospect"]),
  category: z.enum(FINDING_CATEGORIES),
  claim: z.string().min(3).max(400),
  excerpt: z.string().min(1).max(700),
  confidence: z.enum(["low", "medium", "high"]),
  relevance: z.number().min(0).max(100),
  publicationDate: z.string().max(40).nullish(),
  technologyUsage: z.enum(["first_party_statement", "mention"]).nullish(),
});
export type RawClaim = z.infer<typeof ClaimSchema>;
export const ExtractionSchema = z.object({ claims: z.array(ClaimSchema).max(60) });

export const WORKFLOW_CATEGORIES = ["content_creation", "campaign_planning", "campaign_execution", "multi_channel_coordination", "marketing_operations", "lead_generation", "lead_nurturing", "personalisation", "reporting_attribution", "marketing_analytics", "creative_production", "marketing_approvals", "technology_integration", "repetitive_operational_work", "ai_governance", "human_oversight"] as const;
export const DISCOVERY_INTENTS = ["workflow_understanding", "problem_discovery", "existing_tools", "ai_adoption", "automation_opportunities", "human_oversight", "operational_bottlenecks", "product_validation"] as const;
const ids = z.array(z.string().min(1).max(80)).max(12);
export const AnalysisSchema = z.object({
  hypotheses: z.array(z.object({ statement: z.string().min(10).max(400), category: z.enum(WORKFLOW_CATEGORIES), evidenceFindingIds: ids, reasoning: z.string().max(600), persona: z.string().max(120), confidence: z.enum(["low", "medium", "high"]), alternativeExplanation: z.string().max(400), missingInformation: z.array(z.string().max(200)).max(6), question: z.string().max(300) })).max(8),
  opportunities: z.array(z.object({ scope: z.enum(["company", "prospect"]), observation: z.string().min(5).max(400), evidenceFindingIds: ids, whyRelevant: z.string().max(400), persona: z.string().max(120), discoveryRelevance: z.string().max(300), conversationStarter: z.string().max(300), overclaimRisk: z.enum(["low", "medium", "high"]), suitableForExternalUse: z.boolean(), conversationPotential: z.number().min(0).max(1) })).max(10),
  questions: z.array(z.object({ text: z.string().min(8).max(300), intent: z.enum(DISCOVERY_INTENTS), evidenceFindingIds: ids, minimalEffort: z.boolean(), validatesHypothesisIndex: z.number().int().min(0).max(20).nullish(), rationale: z.string().max(300) })).max(10),
  avoidTopics: z.array(z.object({ topic: z.string().max(160), reason: z.string().max(240) })).max(8),
});
export type Analysis = z.infer<typeof AnalysisSchema>;

export const PasteExtractionSchema = z.object({
  items: z.array(z.object({ scope: z.enum(["company", "prospect"]), category: z.enum(FINDING_CATEGORIES), claim: z.string().min(3).max(400), excerpt: z.string().min(1).max(700), confidence: z.enum(["low", "medium", "high"]) })).max(40),
});
