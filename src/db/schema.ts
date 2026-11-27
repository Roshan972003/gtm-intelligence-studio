/**
 * Postgres schema (Drizzle). Runs unchanged on Neon (production) and PGlite (local, real Postgres in WASM).
 * See docs/adr/0006-persistence.md. Every tenant-owned table carries workspace_id; services always filter by it.
 * Status-like columns are text validated by Zod in the app (cheap to evolve; no enum migrations).
 * Phase 2 tables: instruction_*, entity_instructions, companies, prospects, campaigns(+members), identity_aliases,
 * field_facts, custom_field_defs, suppression_list, activity_events, import_*, saved_views, duplicate_dismissals.
 * Later-phase tables (research, messages, conversations, …) are defined now so later phases add behaviour, not tables.
 */
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();
const ws = () => uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" });
const stamps = { createdAt: ts("created_at"), updatedAt: ts("updated_at") };
const arr = (name: string) => text(name).array().notNull().default(sql`'{}'::text[]`);

export const evidenceKindEnum = pgEnum("evidence_kind", ["verified_fact", "user_provided", "hypothesis", "unknown"]);
export const confidenceEnum = pgEnum("confidence", ["high", "medium", "low"]);
export const channelEnum = pgEnum("channel", ["email", "linkedin", "other"]);
export const replyClassEnum = pgEnum("reply_class", ["interested", "answered_discovery", "requested_info", "referred", "objection", "not_interested", "out_of_office", "unsubscribe", "bounce", "unclassified"]);

/* ---------- tenancy ---------- */
export const users = pgTable("users", { id: id(), email: varchar("email", { length: 320 }).notNull().unique(), name: text("name"), ...stamps });
export const workspaces = pgTable("workspaces", { id: id(), slug: text("slug").notNull().unique(), name: text("name").notNull(), ownerId: uuid("owner_id").references(() => users.id), ...stamps });
export const workspaceMembers = pgTable("workspace_members", { workspaceId: ws(), userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }), role: text("role").notNull().default("owner") }, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })]);
export const workspaceSettings = pgTable("workspace_settings", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  brandName: text("brand_name"), dryRun: boolean("dry_run").notNull().default(true),
  aiProvider: text("ai_provider").notNull().default("mock"), aiModel: text("ai_model"),
  researchStaleDays: integer("research_stale_days").notNull().default(30), retentionDays: integer("retention_days"),
  extra: jsonb("extra").notNull().default({}), updatedAt: ts("updated_at"),
});

/* ---------- master instructions (Phase 1 semantics, now in Postgres) ---------- */
/** Mutable draft (autosaved). `revision` gives optimistic concurrency. */
export const instructionDrafts = pgTable("instruction_drafts", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  fields: jsonb("fields").notNull().default({}), blocks: jsonb("blocks").notNull().default([]), revision: integer("revision").notNull().default(0), updatedAt: ts("updated_at"),
});
/** Append-only published snapshots. */
export const instructionVersions = pgTable("instruction_versions", {
  id: text("id").primaryKey(), workspaceId: ws(), number: integer("number").notNull(), note: text("note").notNull().default(""),
  contentHash: text("content_hash").notNull(), snapshot: jsonb("snapshot").notNull(), publishedAt: ts("published_at"),
}, (t) => [uniqueIndex("iv_ws_num").on(t.workspaceId, t.number)]);
/** Campaign / company / prospect instruction blocks. Edited independently of the versioned global configuration. */
export const entityInstructions = pgTable("entity_instructions", {
  id: uuid("id").primaryKey().defaultRandom(), workspaceId: ws(), entityType: text("entity_type").notNull(), entityId: uuid("entity_id").notNull(),
  title: text("title").notNull(), description: text("description").notNull(), category: text("category").notNull().default("other"),
  priority: integer("priority").notNull().default(3), enabled: boolean("enabled").notNull().default(true), classification: text("classification").notNull().default("preferred"),
  position: integer("position").notNull().default(0), ...stamps,
}, (t) => [index("ei_entity").on(t.workspaceId, t.entityType, t.entityId)]);
export const promptVersions = pgTable("prompt_versions", { id: id(), agent: text("agent").notNull(), version: text("version").notNull(), template: text("template").notNull(), createdAt: ts("created_at") }, (t) => [uniqueIndex("pv_agent_ver").on(t.agent, t.version)]);

/* ---------- companies, prospects, campaigns ---------- */
export const companies = pgTable("companies", {
  id: id(), workspaceId: ws(),
  name: text("name").notNull(), nameNormalized: text("name_normalized").notNull(),
  website: text("website"), domain: text("domain"), linkedinUrl: text("linkedin_url"),
  industry: text("industry"), subIndustry: text("sub_industry"), businessModel: text("business_model"), description: text("description"), headquarters: text("headquarters"),
  geographies: arr("geographies"), sizeRange: text("size_range"), employeeCount: integer("employee_count"), stage: text("stage"), targetSegments: arr("target_segments"), tags: arr("tags"),
  /** structured marketing intelligence – all unknown unless supplied (see src/lib/crm/types.ts) */
  marketing: jsonb("marketing").notNull().default({}),
  /** user-provided classifications only; no AI scoring exists in Phase 2 */
  icpFit: text("icp_fit").notNull().default("unknown"), qualificationStatus: text("qualification_status").notNull().default("unreviewed"), priority: text("priority").notNull().default("none"),
  researchStatus: text("research_status").notNull().default("not_researched"), lastResearchedAt: timestamp("last_researched_at", { withTimezone: true }),
  owner: text("owner"), notes: text("notes"),
  /** original unstructured text exactly as supplied (never edited) */
  sourceNote: text("source_note"),
  custom: jsonb("custom").notNull().default({}),
  /** 0-100 profile completeness; NOT research quality or likelihood to respond */
  completeness: integer("completeness").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }), mergedIntoId: uuid("merged_into_id"), ...stamps,
}, (t) => [
  index("co_ws_name").on(t.workspaceId, t.nameNormalized), index("co_ws_archived").on(t.workspaceId, t.archivedAt), index("co_ws_created").on(t.workspaceId, t.createdAt),
  index("co_tags").using("gin", t.tags),
]);

export const campaigns = pgTable("campaigns", {
  id: id(), workspaceId: ws(), name: text("name").notNull(), description: text("description"), businessObjective: text("business_objective"), discoveryObjective: text("discovery_objective"),
  targetSegment: text("target_segment"), targetPersonas: text("target_personas"), priority: text("priority").notNull().default("none"),
  startDate: text("start_date"), endDate: text("end_date"), status: text("status").notNull().default("draft"),
  discoveryQuestions: arr("discovery_questions"), hypotheses: arr("hypotheses"), ...stamps,
}, (t) => [uniqueIndex("ca_ws_name").on(t.workspaceId, sql`lower(${t.name})`)]);

export const prospects = pgTable("prospects", {
  id: id(), workspaceId: ws(), companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
  firstName: text("first_name"), lastName: text("last_name"), displayName: text("display_name"),
  email: varchar("email", { length: 320 }), emailNormalized: varchar("email_normalized", { length: 320 }),
  /** role/shared inboxes (info@, sales@…) are not definitive identities */
  emailIsShared: boolean("email_is_shared").notNull().default(false),
  linkedinUrl: text("linkedin_url"), linkedinCanonical: text("linkedin_canonical"),
  designation: text("designation"), department: text("department"), seniority: text("seniority"), location: text("location"),
  preferredChannel: text("preferred_channel").notNull().default("unset"),
  roleResponsibilities: text("role_responsibilities"), background: text("background"), professionalContext: text("professional_context"), achievements: text("achievements"), postsLinks: arr("posts_links"), notes: text("notes"),
  outreachReason: text("outreach_reason"), personalisationNotes: text("personalisation_notes"), discoveryObjectives: text("discovery_objectives"), questions: arr("questions"),
  preferredStyle: text("preferred_style"), previousInteractions: text("previous_interactions"),
  priority: text("priority").notNull().default("none"),
  engagementStatus: text("engagement_status").notNull().default("not_contacted"), statusChangedAt: timestamp("status_changed_at", { withTimezone: true }), statusSource: text("status_source").notNull().default("system"),
  researchStatus: text("research_status").notNull().default("not_researched"), lastResearchedAt: timestamp("last_researched_at", { withTimezone: true }),
  tags: arr("tags"), sourceNote: text("source_note"), custom: jsonb("custom").notNull().default({}), completeness: integer("completeness").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }), mergedIntoId: uuid("merged_into_id"), ...stamps,
}, (t) => [
  index("pr_ws_company").on(t.workspaceId, t.companyId), index("pr_ws_status").on(t.workspaceId, t.engagementStatus), index("pr_ws_email").on(t.workspaceId, t.emailNormalized),
  index("pr_ws_archived").on(t.workspaceId, t.archivedAt), index("pr_ws_created").on(t.workspaceId, t.createdAt), index("pr_tags").using("gin", t.tags),
]);

export const campaignCompanies = pgTable("campaign_companies", { campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }), companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }), workspaceId: ws(), addedAt: ts("added_at") }, (t) => [primaryKey({ columns: [t.campaignId, t.companyId] }), index("cc_company").on(t.companyId)]);
export const campaignProspects = pgTable("campaign_prospects", { campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }), workspaceId: ws(), addedAt: ts("added_at") }, (t) => [primaryKey({ columns: [t.campaignId, t.prospectId] }), index("cp_prospect").on(t.prospectId)]);

/**
 * Definitive identities. The UNIQUE index here is what prevents concurrent duplicate creation:
 * two transactions inserting the same domain/email/linkedin for a workspace cannot both succeed.
 * Shared inboxes and free-mail domains never get aliases. Merges re-point aliases to the survivor.
 */
export const identityAliases = pgTable("identity_aliases", {
  id: id(), workspaceId: ws(), entityType: text("entity_type").notNull(), kind: text("kind").notNull(), value: text("value").notNull(), entityId: uuid("entity_id").notNull(), createdAt: ts("created_at"),
}, (t) => [uniqueIndex("ia_unique").on(t.workspaceId, t.entityType, t.kind, t.value), index("ia_entity").on(t.entityId)]);

/** Provenance & evidence: many facts per field, supporting or contradicting. Never overwritten silently. */
export const fieldFacts = pgTable("field_facts", {
  id: id(), workspaceId: ws(), entityType: text("entity_type").notNull(), entityId: uuid("entity_id").notNull(), field: text("field").notNull(),
  value: jsonb("value"), origin: text("origin").notNull(), stance: text("stance").notNull().default("supports"),
  sourceUrl: text("source_url"), sourceNote: text("source_note"), evidenceExcerpt: text("evidence_excerpt"),
  confidence: text("confidence").notNull().default("unknown"), verification: text("verification").notNull().default("unverified"),
  isCurrent: boolean("is_current").notNull().default(true), ...stamps,
}, (t) => [index("ff_entity").on(t.workspaceId, t.entityType, t.entityId, t.field)]);

export const customFieldDefs = pgTable("custom_field_defs", {
  id: id(), workspaceId: ws(), entityType: text("entity_type").notNull(), key: text("key").notNull(), label: text("label").notNull(), fieldType: text("field_type").notNull(), options: jsonb("options").notNull().default([]), position: integer("position").notNull().default(0), ...stamps,
}, (t) => [uniqueIndex("cfd_unique").on(t.workspaceId, t.entityType, t.key)]);

/** Suppression is append-only: lifting sets lifted_at and requires a note; nothing is ever deleted. */
export const suppressionList = pgTable("suppression_list", {
  id: id(), workspaceId: ws(), kind: text("kind").notNull(), value: text("value"), prospectId: uuid("prospect_id").references(() => prospects.id, { onDelete: "cascade" }), companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(), source: text("source").notNull().default("manual"), previousStatus: text("previous_status"), createdBy: text("created_by").notNull().default("local-user"), createdAt: ts("created_at"),
  liftedAt: timestamp("lifted_at", { withTimezone: true }), liftedBy: text("lifted_by"), liftNote: text("lift_note"),
}, (t) => [
  index("sup_value").on(t.workspaceId, t.kind, t.value),
  uniqueIndex("sup_active_value").on(t.workspaceId, t.kind, t.value).where(sql`${t.liftedAt} is null and ${t.value} is not null`),
  uniqueIndex("sup_active_prospect").on(t.workspaceId, t.prospectId).where(sql`${t.liftedAt} is null and ${t.prospectId} is not null`),
  uniqueIndex("sup_active_company").on(t.workspaceId, t.companyId).where(sql`${t.liftedAt} is null and ${t.companyId} is not null`),
]);

/** Reusable timeline. entity_id has no FK on purpose: history must outlive any record. Never store raw contact values in summary/meta. */
export const activityEvents = pgTable("activity_events", {
  id: id(), workspaceId: ws(), entityType: text("entity_type").notNull(), entityId: uuid("entity_id"), companyId: uuid("company_id"),
  type: text("type").notNull(), summary: text("summary").notNull(), meta: jsonb("meta").notNull().default({}), origin: text("origin").notNull().default("manual"), actor: text("actor").notNull().default("local-user"), createdAt: ts("created_at"),
}, (t) => [index("ae_entity").on(t.workspaceId, t.entityType, t.entityId, t.createdAt), index("ae_company").on(t.workspaceId, t.companyId, t.createdAt), index("ae_recent").on(t.workspaceId, t.createdAt)]);

export const importBatches = pgTable("import_batches", {
  id: id(), workspaceId: ws(), kind: text("kind").notNull(), filename: text("filename"), fileHash: text("file_hash").notNull(), mode: text("mode").notNull().default("review"), status: text("status").notNull().default("previewed"),
  mapping: jsonb("mapping").notNull().default({}), counts: jsonb("counts").notNull().default({}), createdAt: ts("created_at"), committedAt: timestamp("committed_at", { withTimezone: true }),
}, (t) => [index("ib_ws").on(t.workspaceId, t.createdAt)]);
export const importRows = pgTable("import_rows", {
  id: id(), batchId: uuid("batch_id").notNull().references(() => importBatches.id, { onDelete: "cascade" }), workspaceId: ws(), rowNumber: integer("row_number").notNull(),
  status: text("status").notNull(), resolution: text("resolution"), data: jsonb("data").notNull(), issues: jsonb("issues").notNull().default([]), matchCompanyId: uuid("match_company_id"), matchProspectId: uuid("match_prospect_id"), resultNote: text("result_note"),
}, (t) => [index("ir_batch").on(t.batchId, t.rowNumber)]);

export const savedViews = pgTable("saved_views", { id: id(), workspaceId: ws(), entityType: text("entity_type").notNull(), name: text("name").notNull(), config: jsonb("config").notNull(), createdAt: ts("created_at") }, (t) => [uniqueIndex("sv_unique").on(t.workspaceId, t.entityType, sql`lower(${t.name})`)]);
export const duplicateDismissals = pgTable("duplicate_dismissals", { workspaceId: ws(), entityType: text("entity_type").notNull(), aId: uuid("a_id").notNull(), bId: uuid("b_id").notNull(), createdAt: ts("created_at") }, (t) => [primaryKey({ columns: [t.workspaceId, t.entityType, t.aId, t.bId] })]);

/* ---------- research & evidence (Phase 3) ---------- */
/** A research run (Phase 3). `scope_key` + the partial unique index prevent two ACTIVE runs for the same company/prospect (tested). */
export const researchJobs = pgTable("research_jobs", {
  id: id(), workspaceId: ws(), companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }), prospectId: uuid("prospect_id").references(() => prospects.id, { onDelete: "set null" }),
  mode: text("mode").notNull(), status: text("status").notNull().default("queued"), stage: text("stage").notNull().default("queued"), scopeKey: text("scope_key").notNull(),
  budget: jsonb("budget").notNull().default({}), config: jsonb("config").notNull().default({}), plan: jsonb("plan"), counters: jsonb("counters").notNull().default({}), errors: jsonb("errors").notNull().default([]),
  instructionRef: jsonb("instruction_ref"), inputHash: text("input_hash").notNull(), cacheOfJobId: uuid("cache_of_job_id"), provider: text("provider"), model: text("model"), simulated: boolean("simulated").notNull().default(false),
  promptVersions: jsonb("prompt_versions").notNull().default({}), result: jsonb("result"), cancelRequested: boolean("cancel_requested").notNull().default(false), heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }), attempt: integer("attempt").notNull().default(0), parentJobId: uuid("parent_job_id"),
  startedAt: timestamp("started_at", { withTimezone: true }), finishedAt: timestamp("finished_at", { withTimezone: true }), ...stamps,
}, (t) => [
  index("rj_ws_created").on(t.workspaceId, t.createdAt), index("rj_company").on(t.workspaceId, t.companyId, t.createdAt), index("rj_hash").on(t.workspaceId, t.inputHash),
  uniqueIndex("rj_one_active_per_scope").on(t.workspaceId, t.scopeKey).where(sql`${t.status} in ('queued','planning','fetching','extracting','verifying','analysing')`),
]);
/** Retrieved page content, reusable across jobs and prospects. A changed page is a NEW row (history kept); `is_current` marks the latest. */
export const researchSources = pgTable("research_sources", {
  id: id(), workspaceId: ws(), companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }), url: text("url").notNull(), canonicalUrl: text("canonical_url").notNull(), domain: text("domain").notNull(),
  title: text("title"), category: text("category").notNull().default("other"), status: text("status").notNull().default("ok"), httpStatus: integer("http_status"), contentType: text("content_type"), contentHash: text("content_hash").notNull(),
  links: jsonb("links").notNull().default([]), text: text("text").notNull(), textChars: integer("text_chars").notNull().default(0), truncated: boolean("truncated").notNull().default(false), publishedAt: text("published_at"), origin: text("origin").notNull().default("fetched"),
  firstParty: boolean("first_party").notNull().default(false), userSupplied: boolean("user_supplied").notNull().default(false), injectionSuspected: boolean("injection_suspected").notNull().default(false),
  fetchedAt: ts("fetched_at"), isCurrent: boolean("is_current").notNull().default(true), excluded: boolean("excluded").notNull().default(false), excludedAt: timestamp("excluded_at", { withTimezone: true }), excludedBy: text("excluded_by"), excludeReason: text("exclude_reason"), supersedesId: uuid("supersedes_id"), ...stamps,
}, (t) => [uniqueIndex("rs_version").on(t.workspaceId, t.companyId, t.canonicalUrl, t.contentHash), index("rs_company").on(t.workspaceId, t.companyId, t.canonicalUrl)]);
/** Per-job source attempts (including failures) – drives resume and the "fetch errors" view. */
export const jobSources = pgTable("job_sources", {
  id: id(), workspaceId: ws(), jobId: uuid("job_id").notNull().references(() => researchJobs.id, { onDelete: "cascade" }), sourceId: uuid("source_id").references(() => researchSources.id, { onDelete: "set null" }),
  url: text("url").notNull(), canonicalUrl: text("canonical_url").notNull(), category: text("category").notNull().default("other"), status: text("status").notNull(), error: text("error"), httpStatus: integer("http_status"), attemptedAt: ts("attempted_at"),
}, (t) => [index("js_job").on(t.jobId), uniqueIndex("js_job_url").on(t.jobId, t.canonicalUrl)]);
/** Every extracted claim, including rejected ones (kept for debugging, never shown as intelligence). */
export const researchFindings = pgTable("research_findings", {
  id: id(), workspaceId: ws(), jobId: uuid("job_id").references(() => researchJobs.id, { onDelete: "set null" }), companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }), prospectId: uuid("prospect_id").references(() => prospects.id, { onDelete: "set null" }),
  sourceId: uuid("source_id").references(() => researchSources.id, { onDelete: "set null" }), scope: text("scope").notNull(), area: text("area").notNull(), category: text("category").notNull(), findingType: text("finding_type").notNull().default("claim"),
  claim: text("claim").notNull(), excerpt: text("excerpt").notNull(), evidenceClass: text("evidence_class").notNull(), confidence: text("confidence").notNull(), relevance: integer("relevance").notNull().default(0),
  status: text("status").notNull(), reasons: jsonb("reasons").notNull().default([]), verification: text("verification").notNull().default("unverified"), verifiedBy: text("verified_by"), verifiedAt: timestamp("verified_at", { withTimezone: true }),
  publicationDate: text("publication_date"), retrievedAt: ts("retrieved_at"), promptVersion: text("prompt_version"), provider: text("provider"), model: text("model"), simulated: boolean("simulated").notNull().default(false),
  field: text("field"), conflictGroup: text("conflict_group"), preferred: boolean("preferred").notNull().default(false), ...stamps,
}, (t) => [index("rf_company").on(t.workspaceId, t.companyId, t.status), index("rf_job").on(t.jobId), index("rf_source").on(t.sourceId)]);
/** Hypotheses, personalisation opportunities, discovery questions and topics-to-avoid. AI interpretations – never evidence. */
export const intelligenceItems = pgTable("intelligence_items", {
  id: id(), workspaceId: ws(), jobId: uuid("job_id").references(() => researchJobs.id, { onDelete: "set null" }), companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }), prospectId: uuid("prospect_id").references(() => prospects.id, { onDelete: "set null" }),
  kind: text("kind").notNull(), payload: jsonb("payload").notNull(), evidenceFindingIds: jsonb("evidence_finding_ids").notNull().default([]), confidence: text("confidence"), score: integer("score"), status: text("status").notNull().default("active"), simulated: boolean("simulated").notNull().default(false),
  promptVersion: text("prompt_version"), provider: text("provider"), model: text("model"), ...stamps,
}, (t) => [index("ii_company").on(t.workspaceId, t.companyId, t.kind, t.status), index("ii_prospect").on(t.workspaceId, t.prospectId, t.kind)]);

/* ---------- outreach (Phase 4) ---------- */
/** Explicitly configured sender identities. Nothing is ever auto-populated from other project data. */
export const senderProfiles = pgTable("sender_profiles", {
  id: id(), workspaceId: ws(), label: text("label").notNull(), name: text("name").notNull().default(""), email: text("email"), designation: text("designation"), organisation: text("organisation"), affiliation: text("affiliation"),
  intro: text("intro"), signature: text("signature"), contactDetails: text("contact_details"), profileLinks: arr("profile_links"), approvedClaims: arr("approved_claims"), isDefault: boolean("is_default").notNull().default(false), archivedAt: timestamp("archived_at", { withTimezone: true }), ...stamps,
}, (t) => [index("sp_ws").on(t.workspaceId)]);

/** A persistent generation request (single prospect, or one per prospect in a bulk run). Progress is persisted; only ONE active item per prospect can exist (partial unique index). */
export const generationJobs = pgTable("generation_jobs", {
  id: id(), workspaceId: ws(), kind: text("kind").notNull().default("package"), status: text("status").notNull().default("queued"), stage: text("stage").notNull().default("queued"), campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  config: jsonb("config").notNull().default({}), estimate: jsonb("estimate").notNull().default({}), counters: jsonb("counters").notNull().default({}), errors: jsonb("errors").notNull().default([]),
  cancelRequested: boolean("cancel_requested").notNull().default(false), heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }), attempt: integer("attempt").notNull().default(0), parentJobId: uuid("parent_job_id"), simulated: boolean("simulated").notNull().default(false),
  startedAt: timestamp("started_at", { withTimezone: true }), finishedAt: timestamp("finished_at", { withTimezone: true }), ...stamps,
}, (t) => [index("gj_ws_created").on(t.workspaceId, t.createdAt)]);
export const generationJobItems = pgTable("generation_job_items", {
  id: id(), workspaceId: ws(), jobId: uuid("job_id").notNull().references(() => generationJobs.id, { onDelete: "cascade" }), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("queued"), readiness: jsonb("readiness"), packageId: uuid("package_id"), error: text("error"), counters: jsonb("counters").notNull().default({}), attempt: integer("attempt").notNull().default(0), ...stamps,
}, (t) => [index("gji_job").on(t.jobId), uniqueIndex("gji_one_active_per_prospect").on(t.workspaceId, t.prospectId).where(sql`${t.status} in ('queued','preparing','generating','evaluating','refining')`)]);

/** One generation request's complete provenance: effective instruction snapshot, evidence snapshot, strategy, prompt/model. Immutable once written (counters aside). */
export const outreachPackages = pgTable("outreach_packages", {
  id: id(), workspaceId: ws(), jobId: uuid("job_id").references(() => generationJobs.id, { onDelete: "set null" }), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }), companyId: uuid("company_id"), campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }), senderId: uuid("sender_id"),
  assets: jsonb("assets").notNull().default([]), status: text("status").notNull().default("ready"), readiness: jsonb("readiness"), instructionRef: jsonb("instruction_ref"), instructionSnapshot: jsonb("instruction_snapshot"), temporaryInstructions: text("temporary_instructions"),
  evidenceSnapshot: jsonb("evidence_snapshot"), contextVersion: text("context_version"), strategy: jsonb("strategy"), primaryQuestion: jsonb("primary_question"), config: jsonb("config").notNull().default({}), counters: jsonb("counters").notNull().default({}),
  provider: text("provider"), model: text("model"), promptVersions: jsonb("prompt_versions").notNull().default({}), simulated: boolean("simulated").notNull().default(false), exploratory: boolean("exploratory").notNull().default(false), notes: jsonb("notes").notNull().default([]), createdAt: ts("created_at"),
}, (t) => [index("op_prospect").on(t.workspaceId, t.prospectId, t.createdAt)]);

/** A logical asset slot (e.g. "email variation 2"). Content lives in immutable versions; `current_version_id` is what the user is working on. */
export const outreachDrafts = pgTable("outreach_drafts", {
  id: id(), workspaceId: ws(), packageId: uuid("package_id").references(() => outreachPackages.id, { onDelete: "set null" }), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }), companyId: uuid("company_id"), campaignId: uuid("campaign_id"), senderId: uuid("sender_id"),
  channel: text("channel").notNull(), kind: text("kind").notNull(), slot: integer("slot").notNull().default(0), label: text("label"), conditional: boolean("conditional").notNull().default(false), isRecommended: boolean("is_recommended").notNull().default(false), preferred: boolean("preferred").notNull().default(false),
  status: text("status").notNull().default("requires_review"), outreachState: text("outreach_state").notNull().default("none"), currentVersionId: uuid("current_version_id"), approvedVersionId: uuid("approved_version_id"), simulated: boolean("simulated").notNull().default(false), archivedAt: timestamp("archived_at", { withTimezone: true }), ...stamps,
}, (t) => [index("od_prospect").on(t.workspaceId, t.prospectId, t.createdAt), index("od_package").on(t.packageId), index("od_status").on(t.workspaceId, t.status)]);
/** Immutable. Edits, AI rewrites and refinements each create a NEW version; nothing here is ever updated in place. */
export const outreachDraftVersions = pgTable("outreach_draft_versions", {
  id: id(), workspaceId: ws(), draftId: uuid("draft_id").notNull().references(() => outreachDrafts.id, { onDelete: "cascade" }), number: integer("number").notNull(), source: text("source").notNull(), parentVersionId: uuid("parent_version_id"),
  subject: text("subject"), body: text("body").notNull(), contentHash: text("content_hash").notNull(), strategy: text("strategy"), discoveryObjective: text("discovery_objective"), primaryQuestion: text("primary_question"), rationale: text("rationale"), weaknesses: jsonb("weaknesses").notNull().default([]), subjectOptions: jsonb("subject_options").notNull().default([]),
  claims: jsonb("claims").notNull().default([]), evidenceIds: jsonb("evidence_ids").notNull().default([]), evaluation: jsonb("evaluation"), score: integer("score"), blocking: boolean("blocking").notNull().default(false), wordCount: integer("word_count").notNull().default(0), charCount: integer("char_count").notNull().default(0),
  instructionRef: jsonb("instruction_ref"), instructionHash: text("instruction_hash"), promptVersion: text("prompt_version"), provider: text("provider"), model: text("model"), simulated: boolean("simulated").notNull().default(false), note: text("note"), createdBy: text("created_by").notNull().default("system"), createdAt: ts("created_at"),
}, (t) => [uniqueIndex("odv_num").on(t.draftId, t.number), index("odv_draft").on(t.draftId)]);
/** Approval is bound to an exact content hash + recipient + channel + evaluation context. Append-only; `invalidated_at` is set when it stops being valid. */
export const outreachApprovals = pgTable("outreach_approvals", {
  id: id(), workspaceId: ws(), draftId: uuid("draft_id").notNull().references(() => outreachDrafts.id, { onDelete: "cascade" }), versionId: uuid("version_id").notNull(), decision: text("decision").notNull(), contentHash: text("content_hash").notNull(), recipientKey: text("recipient_key").notNull(), channel: text("channel").notNull(), evalKey: text("eval_key").notNull(),
  acceptedWarnings: jsonb("accepted_warnings").notNull().default([]), reason: text("reason"), decidedBy: text("decided_by").notNull().default("local-user"), decidedAt: ts("decided_at"), invalidatedAt: timestamp("invalidated_at", { withTimezone: true }), invalidatedReason: text("invalidated_reason"),
}, (t) => [index("oa_draft").on(t.draftId, t.decidedAt)]);
/** Manual outreach log (Phase 4: copied / manually reported sent). Prepared for Phase 6 reply capture: provider_accepted / delivered are deliberately not produced here. */
export const outreachEvents = pgTable("outreach_events", {
  id: id(), workspaceId: ws(), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }), draftId: uuid("draft_id").references(() => outreachDrafts.id, { onDelete: "set null" }), versionId: uuid("version_id"), channel: text("channel").notNull(), type: text("type").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(), senderId: uuid("sender_id"), subject: text("subject"), content: text("content"), contentHash: text("content_hash"), editedAfterApproval: boolean("edited_after_approval").notNull().default(false), notes: text("notes"), actor: text("actor").notNull().default("local-user"), createdAt: ts("created_at"),
}, (t) => [index("oe_prospect").on(t.workspaceId, t.prospectId, t.occurredAt)]);
/** Prospect-specific writing copilot conversation. Proposals are never applied silently: `applied_version_id` is set only by an explicit Apply. */
export const copilotMessages = pgTable("copilot_messages", {
  id: id(), workspaceId: ws(), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }), draftId: uuid("draft_id").references(() => outreachDrafts.id, { onDelete: "set null" }), role: text("role").notNull(), content: text("content").notNull(),
  proposal: jsonb("proposal"), proposalStatus: text("proposal_status"), appliedVersionId: uuid("applied_version_id"), simulated: boolean("simulated").notNull().default(false), createdAt: ts("created_at"),
}, (t) => [index("cmsg_prospect").on(t.workspaceId, t.prospectId, t.createdAt)]);

/* ---------- conversations & discovery ---------- */
export const conversations = pgTable("conversations", { id: id(), workspaceId: ws(), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }), channel: channelEnum("channel").notNull(), status: text("status").notNull().default("open"), ...stamps });
export const conversationMessages = pgTable("conversation_messages", { id: id(), workspaceId: ws(), conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }), direction: text("direction").notNull(), body: text("body").notNull(), kind: text("kind").notNull().default("reply"), channel: text("channel").notNull().default("email"), classification: replyClassEnum("classification"), externalId: text("external_id"), externalThreadId: text("external_thread_id"), responseClass: text("response_class"), classSource: text("class_source"), classConfidence: text("class_confidence"), sentAt: ts("sent_at"), createdAt: ts("created_at") }, (t) => [index("cm_conv").on(t.conversationId, t.sentAt), uniqueIndex("cm_external").on(t.workspaceId, t.externalId).where(sql`${t.externalId} is not null`)]);
/** One row per analysed conversation version (content hash). Re-analysis of unchanged content reuses it. Findings link back to the original messages. */
export const conversationAnalyses = pgTable("conversation_analyses", { id: id(), workspaceId: ws(), conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }), contentHash: text("content_hash").notNull(), summary: text("summary").notNull().default(""), result: jsonb("result").notNull().default({}), provider: text("provider"), model: text("model"), simulated: boolean("simulated").notNull().default(false), createdAt: ts("created_at") }, (t) => [index("ca_conv").on(t.conversationId, t.createdAt)]);
export const discoveryQuestions = pgTable("discovery_questions", { id: id(), workspaceId: ws(), text: text("text").notNull(), priority: integer("priority").notNull().default(3), active: boolean("active").notNull().default(true), createdAt: ts("created_at") });
export const discoveryFindings = pgTable("discovery_findings", { id: id(), workspaceId: ws(), conversationMessageId: uuid("conversation_message_id").references(() => conversationMessages.id, { onDelete: "set null" }), prospectId: uuid("prospect_id").references(() => prospects.id), conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "cascade" }), analysisId: uuid("analysis_id"), simulated: boolean("simulated").notNull().default(false), type: text("type").notNull(), statement: text("statement").notNull(), evidenceQuote: text("evidence_quote"), kind: text("kind").notNull(), createdAt: ts("created_at") });
export const painPoints = pgTable("pain_points", { id: id(), workspaceId: ws(), label: text("label").notNull(), description: text("description"), createdAt: ts("created_at") });
export const productHypotheses = pgTable("product_hypotheses", { id: id(), workspaceId: ws(), statement: text("statement").notNull(), status: text("status").notNull().default("unresolved"), ...stamps });
export const hypothesisEvidence = pgTable("hypothesis_evidence", { id: id(), workspaceId: ws(), hypothesisId: uuid("hypothesis_id").notNull().references(() => productHypotheses.id, { onDelete: "cascade" }), findingId: uuid("finding_id").notNull().references(() => discoveryFindings.id, { onDelete: "cascade" }), supports: boolean("supports").notNull() });

/* ---------- experiments, insights, chat ---------- */
export const experiments = pgTable("experiments", { id: id(), workspaceId: ws(), name: text("name").notNull(), dimension: text("dimension").notNull(), status: text("status").notNull().default("draft"), ...stamps });
export const experimentAssignments = pgTable("experiment_assignments", { id: id(), workspaceId: ws(), experimentId: uuid("experiment_id").notNull().references(() => experiments.id, { onDelete: "cascade" }), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }), variantLabel: text("variant_label").notNull() }, (t) => [uniqueIndex("ea_one_variant_per_prospect").on(t.experimentId, t.prospectId)]);
export const savedInsights = pgTable("saved_insights", { id: id(), workspaceId: ws(), title: text("title").notNull(), body: text("body").notNull(), sources: jsonb("sources"), createdAt: ts("created_at") });
export const aiChatSessions = pgTable("ai_chat_sessions", { id: id(), workspaceId: ws(), title: text("title"), createdAt: ts("created_at") });
export const aiChatMessages = pgTable("ai_chat_messages", { id: id(), workspaceId: ws(), sessionId: uuid("session_id").notNull().references(() => aiChatSessions.id, { onDelete: "cascade" }), role: text("role").notNull(), content: text("content").notNull(), citations: jsonb("citations"), createdAt: ts("created_at") });

/* ---------- platform ---------- */
export const aiRequestLogs = pgTable("ai_request_logs", { id: id(), workspaceId: ws(), agent: text("agent").notNull(), provider: text("provider").notNull(), model: text("model").notNull(), promptVersion: text("prompt_version"), inputTokens: integer("input_tokens").notNull().default(0), outputTokens: integer("output_tokens").notNull().default(0), costUsd: numeric("cost_usd").notNull().default("0"), latencyMs: integer("latency_ms"), ok: boolean("ok").notNull(), cached: boolean("cached").notNull().default(false), error: text("error"), createdAt: ts("created_at") }, (t) => [index("arl_ws_time").on(t.workspaceId, t.createdAt)]);
export const apiCache = pgTable("api_cache", { key: text("key").primaryKey(), workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }), value: jsonb("value").notNull(), expiresAt: timestamp("expires_at", { withTimezone: true }), createdAt: ts("created_at") });
export const auditLogs = pgTable("audit_logs", { id: id(), workspaceId: ws(), actorId: uuid("actor_id").references(() => users.id), action: text("action").notNull(), entity: text("entity"), entityId: text("entity_id"), detail: jsonb("detail"), createdAt: ts("created_at") }, (t) => [index("al_ws_time").on(t.workspaceId, t.createdAt)]);

/* ---------- integrations (Apollo / Gmail) ---------- */
/** OAuth tokens, AES-256-GCM encrypted at rest (see src/server/integrations/crypto.ts). Never returned to the browser. */
export const integrationCredentials = pgTable("integration_credentials", {
  id: id(), workspaceId: ws(), provider: text("provider").notNull(), accountEmail: text("account_email"), scopes: text("scopes").notNull().default(""),
  tokens: text("tokens").notNull(), status: text("status").notNull().default("connected"), connectedAt: ts("connected_at"), updatedAt: ts("updated_at"),
}, (t) => [uniqueIndex("ic_ws_provider").on(t.workspaceId, t.provider)]);
/** Apollo people seen via search (no emails) and reveal results. One row per Apollo id = cache + duplicate guard. */
export const apolloPeople = pgTable("apollo_people", {
  id: id(), workspaceId: ws(), apolloId: text("apollo_id").notNull(), companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }), prospectId: uuid("prospect_id").references(() => prospects.id, { onDelete: "set null" }),
  firstName: text("first_name"), lastNameObfuscated: text("last_name_obfuscated"), title: text("title"), organizationName: text("organization_name"), hasEmail: boolean("has_email"),
  emailStatus: text("email_status"), revealedAt: timestamp("revealed_at", { withTimezone: true }), enrichment: jsonb("enrichment"), creditsEstimated: integer("credits_estimated"), seenAt: ts("seen_at"),
}, (t) => [uniqueIndex("ap_ws_apollo").on(t.workspaceId, t.apolloId)]);
/** One row per Gmail send attempt. The partial unique index is the duplicate-send guard; `uncertain` rows block retries until reconciled. */
export const gmailSends = pgTable("gmail_sends", {
  id: id(), workspaceId: ws(), draftId: uuid("draft_id").notNull().references(() => outreachDrafts.id, { onDelete: "cascade" }), versionId: uuid("version_id").notNull(), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }),
  contentHash: text("content_hash").notNull(), recipient: text("recipient").notNull(), rfcMessageId: text("rfc_message_id").notNull(), status: text("status").notNull(), gmailMessageId: text("gmail_message_id"), gmailThreadId: text("gmail_thread_id"),
  error: text("error"), createdAt: ts("created_at"), updatedAt: ts("updated_at"), sentAt: timestamp("sent_at", { withTimezone: true }),
  bouncedAt: timestamp("bounced_at", { withTimezone: true }), bounceHard: boolean("bounce_hard"),
  /** optional, estimate-only open tracking: opaque random token, timestamps and a counter. No IP, location or device data is stored. */
  openToken: text("open_token"), tracked: boolean("tracked").notNull().default(false), firstOpenAt: timestamp("first_open_at", { withTimezone: true }), lastOpenAt: timestamp("last_open_at", { withTimezone: true }), openCount: integer("open_count").notNull().default(0),
}, (t) => [uniqueIndex("gs_open_token").on(t.openToken).where(sql`${t.openToken} is not null`), uniqueIndex("gs_active").on(t.workspaceId, t.draftId, t.contentHash).where(sql`${t.status} in ('pending','sent','uncertain')`), index("gs_prospect").on(t.workspaceId, t.prospectId)]);
