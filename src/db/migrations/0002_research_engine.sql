CREATE TABLE "intelligence_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"job_id" uuid,
	"company_id" uuid NOT NULL,
	"prospect_id" uuid,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"evidence_finding_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"confidence" text,
	"score" integer,
	"status" text DEFAULT 'active' NOT NULL,
	"simulated" boolean DEFAULT false NOT NULL,
	"prompt_version" text,
	"provider" text,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"source_id" uuid,
	"url" text NOT NULL,
	"canonical_url" text NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"http_status" integer,
	"attempted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "research_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"job_id" uuid,
	"company_id" uuid NOT NULL,
	"prospect_id" uuid,
	"source_id" uuid,
	"scope" text NOT NULL,
	"area" text NOT NULL,
	"category" text NOT NULL,
	"finding_type" text DEFAULT 'claim' NOT NULL,
	"claim" text NOT NULL,
	"excerpt" text NOT NULL,
	"evidence_class" text NOT NULL,
	"confidence" text NOT NULL,
	"relevance" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"verification" text DEFAULT 'unverified' NOT NULL,
	"verified_by" text,
	"verified_at" timestamp with time zone,
	"publication_date" text,
	"retrieved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"prompt_version" text,
	"provider" text,
	"model" text,
	"simulated" boolean DEFAULT false NOT NULL,
	"field" text,
	"conflict_group" text,
	"preferred" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "research_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"prospect_id" uuid,
	"mode" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"stage" text DEFAULT 'queued' NOT NULL,
	"scope_key" text NOT NULL,
	"budget" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"plan" jsonb,
	"counters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"instruction_ref" jsonb,
	"input_hash" text NOT NULL,
	"cache_of_job_id" uuid,
	"provider" text,
	"model" text,
	"simulated" boolean DEFAULT false NOT NULL,
	"prompt_versions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"result" jsonb,
	"cancel_requested" boolean DEFAULT false NOT NULL,
	"heartbeat_at" timestamp with time zone,
	"attempt" integer DEFAULT 0 NOT NULL,
	"parent_job_id" uuid,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "research_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"url" text NOT NULL,
	"canonical_url" text NOT NULL,
	"domain" text NOT NULL,
	"title" text,
	"category" text DEFAULT 'other' NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"http_status" integer,
	"content_type" text,
	"content_hash" text NOT NULL,
	"text" text NOT NULL,
	"text_chars" integer DEFAULT 0 NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"published_at" text,
	"origin" text DEFAULT 'fetched' NOT NULL,
	"first_party" boolean DEFAULT false NOT NULL,
	"user_supplied" boolean DEFAULT false NOT NULL,
	"injection_suspected" boolean DEFAULT false NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"excluded" boolean DEFAULT false NOT NULL,
	"excluded_at" timestamp with time zone,
	"excluded_by" text,
	"exclude_reason" text,
	"supersedes_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "intelligence_items" ADD CONSTRAINT "intelligence_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intelligence_items" ADD CONSTRAINT "intelligence_items_job_id_research_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."research_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intelligence_items" ADD CONSTRAINT "intelligence_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intelligence_items" ADD CONSTRAINT "intelligence_items_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_sources" ADD CONSTRAINT "job_sources_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_sources" ADD CONSTRAINT "job_sources_job_id_research_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."research_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_sources" ADD CONSTRAINT "job_sources_source_id_research_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."research_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_job_id_research_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."research_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_findings" ADD CONSTRAINT "research_findings_source_id_research_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."research_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_jobs" ADD CONSTRAINT "research_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_jobs" ADD CONSTRAINT "research_jobs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_jobs" ADD CONSTRAINT "research_jobs_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_sources" ADD CONSTRAINT "research_sources_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_sources" ADD CONSTRAINT "research_sources_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ii_company" ON "intelligence_items" USING btree ("workspace_id","company_id","kind","status");--> statement-breakpoint
CREATE INDEX "ii_prospect" ON "intelligence_items" USING btree ("workspace_id","prospect_id","kind");--> statement-breakpoint
CREATE INDEX "js_job" ON "job_sources" USING btree ("job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "js_job_url" ON "job_sources" USING btree ("job_id","canonical_url");--> statement-breakpoint
CREATE INDEX "rf_company" ON "research_findings" USING btree ("workspace_id","company_id","status");--> statement-breakpoint
CREATE INDEX "rf_job" ON "research_findings" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "rf_source" ON "research_findings" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "rj_ws_created" ON "research_jobs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "rj_company" ON "research_jobs" USING btree ("workspace_id","company_id","created_at");--> statement-breakpoint
CREATE INDEX "rj_hash" ON "research_jobs" USING btree ("workspace_id","input_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "rj_one_active_per_scope" ON "research_jobs" USING btree ("workspace_id","scope_key") WHERE "research_jobs"."status" in ('queued','planning','fetching','extracting','verifying','analysing');--> statement-breakpoint
CREATE UNIQUE INDEX "rs_version" ON "research_sources" USING btree ("workspace_id","company_id","canonical_url","content_hash");--> statement-breakpoint
CREATE INDEX "rs_company" ON "research_sources" USING btree ("workspace_id","company_id","canonical_url");