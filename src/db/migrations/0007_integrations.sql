CREATE TABLE "apollo_people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"apollo_id" text NOT NULL,
	"company_id" uuid,
	"prospect_id" uuid,
	"first_name" text,
	"last_name_obfuscated" text,
	"title" text,
	"organization_name" text,
	"has_email" boolean,
	"email_status" text,
	"revealed_at" timestamp with time zone,
	"enrichment" jsonb,
	"credits_estimated" integer,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gmail_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"prospect_id" uuid NOT NULL,
	"content_hash" text NOT NULL,
	"recipient" text NOT NULL,
	"rfc_message_id" text NOT NULL,
	"status" text NOT NULL,
	"gmail_message_id" text,
	"gmail_thread_id" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "integration_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"account_email" text,
	"scopes" text DEFAULT '' NOT NULL,
	"tokens" text NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "external_thread_id" text;--> statement-breakpoint
ALTER TABLE "apollo_people" ADD CONSTRAINT "apollo_people_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apollo_people" ADD CONSTRAINT "apollo_people_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apollo_people" ADD CONSTRAINT "apollo_people_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_sends" ADD CONSTRAINT "gmail_sends_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_sends" ADD CONSTRAINT "gmail_sends_draft_id_outreach_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."outreach_drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_sends" ADD CONSTRAINT "gmail_sends_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_credentials" ADD CONSTRAINT "integration_credentials_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ap_ws_apollo" ON "apollo_people" USING btree ("workspace_id","apollo_id");--> statement-breakpoint
CREATE UNIQUE INDEX "gs_active" ON "gmail_sends" USING btree ("workspace_id","draft_id","content_hash") WHERE "gmail_sends"."status" in ('pending','sent','uncertain');--> statement-breakpoint
CREATE INDEX "gs_prospect" ON "gmail_sends" USING btree ("workspace_id","prospect_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ic_ws_provider" ON "integration_credentials" USING btree ("workspace_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "cm_external" ON "conversation_messages" USING btree ("workspace_id","external_id") WHERE "conversation_messages"."external_id" is not null;