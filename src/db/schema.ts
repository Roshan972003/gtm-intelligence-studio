/**
 * Postgres (Neon) schema – Drizzle. See docs/adr/0004-storage.md.
 * Phase 1 only *uses* the instruction tables at runtime (via the JSON file store, same shape);
 * the rest is the agreed foundation so later phases add behaviour, not tables.
 * Every tenant-owned table carries workspace_id (workspace-level isolation).
 */
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();
const ws = () => uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" });
const stamps = { createdAt: ts("created_at"), updatedAt: ts("updated_at") };

export const scopeEnum = pgEnum("instruction_scope", ["global", "email", "linkedin", "research", "follow_up", "conversation_analysis", "customer_discovery", "analytics", "ai_chat", "campaign", "prospect"]);
export const classificationEnum = pgEnum("instruction_classification", ["mandatory", "preferred"]);
export const evidenceKindEnum = pgEnum("evidence_kind", ["verified_fact", "user_provided", "hypothesis", "unknown"]);
export const confidenceEnum = pgEnum("confidence", ["high", "medium", "low"]);
export const channelEnum = pgEnum("channel", ["email", "linkedin", "other"]);
export const prospectStatusEnum = pgEnum("prospect_status", ["new", "researching", "ready", "contacted", "replied", "interviewed", "not_interested", "suppressed"]);
export const replyClassEnum = pgEnum("reply_class", ["interested", "answered_discovery", "requested_info", "referred", "objection", "not_interested", "out_of_office", "unsubscribe", "bounce", "unclassified"]);
export const messageStatusEnum = pgEnum("message_status", ["draft", "approved", "rejected", "sent", "dry_run"]);

/* ---------- tenancy ---------- */
export const users = pgTable("users", { id: id(), email: varchar("email", { length: 320 }).notNull().unique(), name: text("name"), ...stamps });
export const workspaces = pgTable("workspaces", { id: id(), name: text("name").notNull(), ownerId: uuid("owner_id").references(() => users.id), ...stamps });
export const workspaceMembers = pgTable("workspace_members", { workspaceId: ws(), userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }), role: text("role").notNull().default("owner") }, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })]);
export const workspaceSettings = pgTable("workspace_settings", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  brandName: text("brand_name"), dryRun: boolean("dry_run").notNull().default(true),
  aiProvider: text("ai_provider").notNull().default("mock"), aiModel: text("ai_model"),
  researchStaleDays: integer("research_stale_days").notNull().default(30), retentionDays: integer("retention_days"),
  extra: jsonb("extra").notNull().default({}), updatedAt: ts("updated_at"),
});

/* ---------- master instructions ---------- */
export const masterInstructions = pgTable("master_instructions", {
  id: text("id").primaryKey(), workspaceId: ws(), title: text("title").notNull(), description: text("description").notNull(),
  category: text("category").notNull(), scope: scopeEnum("scope").notNull(), scopeTarget: text("scope_target"),
  priority: integer("priority").notNull().default(3), enabled: boolean("enabled").notNull().default(true),
  classification: classificationEnum("classification").notNull().default("preferred"), position: integer("position").notNull(),
  isSample: boolean("is_sample").notNull().default(false), ...stamps,
}, (t) => [index("mi_ws_idx").on(t.workspaceId, t.position)]);
/** Draft fields + published snapshots. snapshot = {fields, blocks}; content_hash = canonical fingerprint. */
export const instructionVersions = pgTable("instruction_versions", {
  id: text("id").primaryKey(), workspaceId: ws(), number: integer("number").notNull(), note: text("note").notNull().default(""),
  contentHash: text("content_hash").notNull(), snapshot: jsonb("snapshot").notNull(), publishedAt: ts("published_at"),
}, (t) => [uniqueIndex("iv_ws_num").on(t.workspaceId, t.number)]);
export const instructionDrafts = pgTable("instruction_drafts", { workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }), fields: jsonb("fields").notNull().default({}), revision: integer("revision").notNull().default(0), updatedAt: ts("updated_at") });
export const promptVersions = pgTable("prompt_versions", { id: id(), agent: text("agent").notNull(), version: text("version").notNull(), template: text("template").notNull(), createdAt: ts("created_at") }, (t) => [uniqueIndex("pv_agent_ver").on(t.agent, t.version)]);

/* ---------- companies, prospects, campaigns ---------- */
export const companies = pgTable("companies", {
  id: id(), workspaceId: ws(), name: text("name").notNull(), domain: text("domain"), website: text("website"), industry: text("industry"), size: text("size"), location: text("location"), description: text("description"), notes: text("notes"), ...stamps,
}, (t) => [index("co_ws_name").on(t.workspaceId, t.name), uniqueIndex("co_ws_domain").on(t.workspaceId, t.domain).where(sql`${t.domain} is not null`)]);
export const campaigns = pgTable("campaigns", { id: id(), workspaceId: ws(), name: text("name").notNull(), objective: text("objective"), status: text("status").notNull().default("draft"), ...stamps });
export const prospects = pgTable("prospects", {
  id: id(), workspaceId: ws(), companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }), campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  email: varchar("email", { length: 320 }), firstName: text("first_name"), lastName: text("last_name"), designation: text("designation"), linkedinUrl: text("linkedin_url"),
  status: prospectStatusEnum("status").notNull().default("new"), tags: text("tags").array().notNull().default(sql`'{}'::text[]`), notes: text("notes"), specificQuestions: text("specific_questions"), prospectInstructions: text("prospect_instructions"), previousContext: text("previous_context"),
  /** PII: lower(email) unique per workspace prevents duplicate outreach */
  ...stamps,
}, (t) => [uniqueIndex("pr_ws_email").on(t.workspaceId, sql`lower(${t.email})`), index("pr_ws_status").on(t.workspaceId, t.status)]);
export const suppressionList = pgTable("suppression_list", { id: id(), workspaceId: ws(), email: varchar("email", { length: 320 }), domain: text("domain"), reason: text("reason").notNull(), createdAt: ts("created_at") }, (t) => [index("sup_ws_email").on(t.workspaceId, t.email)]);

/* ---------- research & evidence ---------- */
export const researchRuns = pgTable("research_runs", { id: id(), workspaceId: ws(), companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }), prospectId: uuid("prospect_id").references(() => prospects.id, { onDelete: "cascade" }), status: text("status").notNull().default("pending"), startedAt: ts("started_at"), finishedAt: timestamp("finished_at", { withTimezone: true }), staleAfter: timestamp("stale_after", { withTimezone: true }) });
export const researchSources = pgTable("research_sources", { id: id(), workspaceId: ws(), runId: uuid("run_id").notNull().references(() => researchRuns.id, { onDelete: "cascade" }), url: text("url").notNull(), sourceType: text("source_type").notNull(), retrievedAt: ts("retrieved_at"), contentHash: text("content_hash") });
export const evidenceItems = pgTable("evidence_items", {
  id: id(), workspaceId: ws(), sourceId: uuid("source_id").notNull().references(() => researchSources.id, { onDelete: "cascade" }), companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }), prospectId: uuid("prospect_id").references(() => prospects.id, { onDelete: "cascade" }),
  category: text("category").notNull(), claim: text("claim").notNull(), excerpt: text("excerpt").notNull(), kind: evidenceKindEnum("kind").notNull(), confidence: confidenceEnum("confidence").notNull(), relevance: integer("relevance"), retrievedAt: ts("retrieved_at"),
}, (t) => [index("ev_company").on(t.workspaceId, t.companyId)]);

/* ---------- messages ---------- */
export const generatedMessages = pgTable("generated_messages", {
  id: id(), workspaceId: ws(), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }), campaignId: uuid("campaign_id").references(() => campaigns.id),
  channel: channelEnum("channel").notNull(), kind: text("kind").notNull(), strategy: text("strategy"), status: messageStatusEnum("status").notNull().default("draft"),
  /** exact instruction version + influencing blocks (spec §5) */
  instructionVersionId: text("instruction_version_id").references(() => instructionVersions.id), instructionContentHash: text("instruction_content_hash"), instructionBlockIds: text("instruction_block_ids").array(), promptVersionId: uuid("prompt_version_id").references(() => promptVersions.id),
  rationale: jsonb("rationale"), ...stamps,
}, (t) => [index("gm_prospect").on(t.prospectId)]);
export const messageVariants = pgTable("message_variants", { id: id(), workspaceId: ws(), messageId: uuid("message_id").notNull().references(() => generatedMessages.id, { onDelete: "cascade" }), subject: text("subject"), body: text("body").notNull(), isRecommended: boolean("is_recommended").notNull().default(false), createdAt: ts("created_at") });
export const qualityEvaluations = pgTable("quality_evaluations", { id: id(), workspaceId: ws(), variantId: uuid("variant_id").notNull().references(() => messageVariants.id, { onDelete: "cascade" }), score: numeric("score"), blocking: boolean("blocking").notNull().default(false), checks: jsonb("checks").notNull(), createdAt: ts("created_at") });
export const approvals = pgTable("approvals", { id: id(), workspaceId: ws(), messageId: uuid("message_id").notNull().references(() => generatedMessages.id, { onDelete: "cascade" }), decision: text("decision").notNull(), decidedBy: uuid("decided_by").references(() => users.id), note: text("note"), decidedAt: ts("decided_at") });
export const outreachEvents = pgTable("outreach_events", { id: id(), workspaceId: ws(), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }), messageId: uuid("message_id").references(() => generatedMessages.id), channel: channelEnum("channel").notNull(), type: text("type").notNull(), dryRun: boolean("dry_run").notNull().default(true), occurredAt: ts("occurred_at") }, (t) => [index("oe_prospect").on(t.prospectId, t.occurredAt)]);

/* ---------- conversations & discovery ---------- */
export const conversations = pgTable("conversations", { id: id(), workspaceId: ws(), prospectId: uuid("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }), channel: channelEnum("channel").notNull(), status: text("status").notNull().default("open"), ...stamps });
export const conversationMessages = pgTable("conversation_messages", { id: id(), workspaceId: ws(), conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }), direction: text("direction").notNull(), body: text("body").notNull(), classification: replyClassEnum("classification"), sentAt: ts("sent_at") }, (t) => [index("cm_conv").on(t.conversationId, t.sentAt)]);
export const discoveryQuestions = pgTable("discovery_questions", { id: id(), workspaceId: ws(), text: text("text").notNull(), priority: integer("priority").notNull().default(3), active: boolean("active").notNull().default(true), createdAt: ts("created_at") });
export const discoveryFindings = pgTable("discovery_findings", { id: id(), workspaceId: ws(), conversationMessageId: uuid("conversation_message_id").references(() => conversationMessages.id, { onDelete: "set null" }), prospectId: uuid("prospect_id").references(() => prospects.id), type: text("type").notNull(), statement: text("statement").notNull(), evidenceQuote: text("evidence_quote"), kind: text("kind").notNull(), createdAt: ts("created_at") });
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
