import { z } from "zod";

export const SCOPES = [
  "global",
  "email",
  "linkedin",
  "research",
  "follow_up",
  "conversation_analysis",
  "customer_discovery",
  "analytics",
  "ai_chat",
  "campaign",
  "company",
  "prospect",
] as const;
export type Scope = (typeof SCOPES)[number];

export const SCOPE_LABELS: Record<Scope, string> = {
  global: "Global",
  email: "Email",
  linkedin: "LinkedIn",
  research: "Research",
  follow_up: "Follow-up",
  conversation_analysis: "Conversation analysis",
  customer_discovery: "Customer discovery",
  analytics: "Analytics",
  ai_chat: "AI chat",
  campaign: "Campaign-specific",
  company: "Company-specific",
  prospect: "Prospect-specific",
};

export const CATEGORIES = [
  "business_context",
  "icp",
  "tone_style",
  "content_rules",
  "personalisation",
  "call_to_action",
  "discovery",
  "compliance",
  "research",
  "analytics",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  business_context: "Business context",
  icp: "Ideal customer profile",
  tone_style: "Tone & style",
  content_rules: "Content rules",
  personalisation: "Personalisation",
  call_to_action: "Call to action",
  discovery: "Customer discovery",
  compliance: "Compliance",
  research: "Research",
  analytics: "Analytics",
  other: "Other",
};

export const CLASSIFICATIONS = ["mandatory", "preferred"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export const InstructionBlockSchema = z.object({
  id: z.string().min(1),
  title: z.string().max(200),
  description: z.string().max(8000),
  category: z.enum(CATEGORIES),
  scope: z.enum(SCOPES),
  /** campaign / company / prospect id the block is bound to (only meaningful for those scopes) */
  scopeTarget: z.string().max(200).optional(),
  /** 1 (lowest) – 5 (highest) */
  priority: z.number().int().min(1).max(5),
  enabled: z.boolean(),
  classification: z.enum(CLASSIFICATIONS),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** true for blocks loaded from the synthetic sample set */
  sample: z.boolean().optional(),
});
export type InstructionBlock = z.infer<typeof InstructionBlockSchema>;

export const InstructionSnapshotSchema = z.object({
  /** structured fields keyed by FieldDef.key */
  fields: z.record(z.string(), z.string().max(20000)),
  /** ordered list – array order is the user's manual order */
  blocks: z.array(InstructionBlockSchema).max(500),
});
export type InstructionSnapshot = z.infer<typeof InstructionSnapshotSchema>;

export const InstructionVersionSchema = z.object({
  id: z.string(),
  number: z.number().int().positive(),
  publishedAt: z.string(),
  note: z.string().max(500),
  contentHash: z.string(),
  snapshot: InstructionSnapshotSchema,
});
export type InstructionVersion = z.infer<typeof InstructionVersionSchema>;

export const AuditEntrySchema = z.object({
  at: z.string(),
  action: z.string(),
  detail: z.string(),
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

export const InstructionStateSchema = z.object({
  /** bumped on every draft save; used for optimistic concurrency */
  revision: z.number().int().nonnegative(),
  draft: InstructionSnapshotSchema,
  draftUpdatedAt: z.string(),
  versions: z.array(InstructionVersionSchema),
  audit: z.array(AuditEntrySchema),
});
export type InstructionState = z.infer<typeof InstructionStateSchema>;

/** Reference recorded on every generated message (spec §5). */
export type InstructionRef = {
  versionId: string;
  versionNumber: number;
  contentHash: string;
  /** ids of blocks that influenced the message */
  blockIds: string[];
};

export type ResolutionContext = {
  /** scopes that are active for the task, e.g. ["email","follow_up"] */
  scopes: Scope[];
  campaignId?: string;
  /** a prospect/company can belong to several campaigns */
  campaignIds?: string[];
  companyId?: string;
  prospectId?: string;
};
