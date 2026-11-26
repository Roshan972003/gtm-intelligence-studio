import { z } from "zod";

const opt = <T extends readonly [string, ...string[]]>(v: T) => z.enum(v);
export const PRIORITIES = ["none", "low", "medium", "high"] as const;
export const ICP_FITS = ["unknown", "strong", "partial", "weak", "excluded"] as const;
export const QUALIFICATIONS = ["unreviewed", "needs_info", "qualified", "not_a_fit"] as const;
export const RESEARCH_STATUSES = ["not_researched", "queued", "in_progress", "researched", "stale"] as const;
export const SENIORITIES = ["unknown", "founder", "c_level", "vp", "director", "manager", "individual_contributor", "other"] as const;
export const CHANNELS = ["unset", "email", "linkedin"] as const;
export const CAMPAIGN_STATUSES = ["draft", "active", "paused", "completed", "archived"] as const;
export const ENTITY_TYPES = ["company", "prospect"] as const;

/** Full lifecycle (spec §6). Only MANUAL_STATUSES can be set in Phase 2; the rest need Phase 4+ features. */
export const ENGAGEMENT = ["not_contacted", "outreach_drafted", "awaiting_approval", "contacted", "replied", "discovery_conversation", "interview_scheduled", "pilot_interest", "not_interested", "suppressed", "archived"] as const;
export const MANUAL_STATUSES = ["not_contacted", "contacted", "replied", "discovery_conversation", "interview_scheduled", "pilot_interest", "not_interested"] as const;
export const ENGAGEMENT_LABELS: Record<(typeof ENGAGEMENT)[number], string> = {
  not_contacted: "Not contacted", outreach_drafted: "Outreach drafted", awaiting_approval: "Awaiting approval", contacted: "Contacted", replied: "Replied",
  discovery_conversation: "Discovery conversation", interview_scheduled: "Interview scheduled", pilot_interest: "Pilot interest", not_interested: "Not interested", suppressed: "Suppressed", archived: "Archived",
};
export type Engagement = (typeof ENGAGEMENT)[number];

/** Provenance classes (spec §16). */
export const ORIGINS = ["user_provided", "imported", "public_source", "verified_research", "customer_stated", "ai_inferred", "unknown"] as const;
export type Origin = (typeof ORIGINS)[number];
export const ORIGIN_LABELS: Record<Origin, string> = { user_provided: "User-provided", imported: "Imported", public_source: "Public source", verified_research: "Verified research", customer_stated: "Customer-stated", ai_inferred: "AI-inferred", unknown: "Unknown" };
export const CONFIDENCES = ["unknown", "low", "medium", "high"] as const;
export const VERIFICATIONS = ["unverified", "verified", "disputed"] as const;

const txt = (n: number) => z.string().trim().max(n);
const list = (n = 50, len = 200) => z.array(txt(len).min(1)).max(n).optional();

export const MarketingSchema = z.object({
  teamSize: txt(100).optional(), channels: list(), techStack: list(), aiUsage: txt(1000).optional(), automationTools: list(),
  workflows: list(), challenges: list(), automationOpportunities: list(), competitors: list(),
}).partial();
export type Marketing = z.infer<typeof MarketingSchema>;
export const MARKETING_LISTS = ["channels", "techStack", "automationTools", "workflows", "challenges", "automationOpportunities", "competitors"] as const;

export const CompanyInputSchema = z.object({
  name: txt(200).min(1, "Company name is required"),
  website: txt(2000).optional(), linkedinUrl: txt(500).optional(),
  industry: txt(200).optional(), subIndustry: txt(200).optional(), businessModel: txt(200).optional(), description: txt(5000).optional(), headquarters: txt(200).optional(),
  geographies: list(), sizeRange: txt(100).optional(), employeeCount: z.number().int().min(0).max(10_000_000).nullable().optional(), stage: txt(100).optional(),
  targetSegments: list(), tags: list(),
  marketing: MarketingSchema.optional(),
  icpFit: opt(ICP_FITS).optional(), qualificationStatus: opt(QUALIFICATIONS).optional(), priority: opt(PRIORITIES).optional(),
  owner: txt(200).optional(), notes: txt(20000).optional(), sourceNote: txt(50000).optional(),
});
export type CompanyInput = z.infer<typeof CompanyInputSchema>;

export const ProspectInputSchema = z.object({
  companyId: z.string().uuid().nullable().optional(),
  firstName: txt(100).optional(), lastName: txt(100).optional(), displayName: txt(200).optional(),
  email: txt(320).optional(), linkedinUrl: txt(500).optional(),
  designation: txt(200).optional(), department: txt(200).optional(), seniority: opt(SENIORITIES).optional(), location: txt(200).optional(),
  preferredChannel: opt(CHANNELS).optional(),
  roleResponsibilities: txt(5000).optional(), background: txt(5000).optional(), professionalContext: txt(5000).optional(), achievements: txt(5000).optional(), postsLinks: list(20, 500), notes: txt(20000).optional(),
  outreachReason: txt(5000).optional(), personalisationNotes: txt(5000).optional(), discoveryObjectives: txt(5000).optional(), questions: list(30, 500),
  preferredStyle: txt(500).optional(), previousInteractions: txt(10000).optional(), priority: opt(PRIORITIES).optional(),
  tags: list(), sourceNote: txt(50000).optional(),
});
export type ProspectInput = z.infer<typeof ProspectInputSchema>;

export const CampaignInputSchema = z.object({
  name: txt(200).min(1, "Campaign name is required"), description: txt(5000).optional(), businessObjective: txt(5000).optional(), discoveryObjective: txt(5000).optional(),
  targetSegment: txt(1000).optional(), targetPersonas: txt(2000).optional(), priority: opt(PRIORITIES).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional(), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional(),
  status: opt(CAMPAIGN_STATUSES).optional(), discoveryQuestions: list(50, 500), hypotheses: list(50, 500),
});
export type CampaignInput = z.infer<typeof CampaignInputSchema>;

export const FIELD_TYPES = ["short_text", "long_text", "number", "date", "boolean", "single_select", "multi_select", "url"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const FIELD_TYPE_LABELS: Record<FieldType, string> = { short_text: "Short text", long_text: "Long text", number: "Number", date: "Date", boolean: "Yes / no", single_select: "Single select", multi_select: "Multi-select", url: "URL" };
