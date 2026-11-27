ALTER TABLE "conversation_messages" ADD COLUMN "response_class" text;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "class_source" text;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "class_confidence" text;--> statement-breakpoint
ALTER TABLE "gmail_sends" ADD COLUMN "bounced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gmail_sends" ADD COLUMN "bounce_hard" boolean;--> statement-breakpoint
ALTER TABLE "gmail_sends" ADD COLUMN "open_token" text;--> statement-breakpoint
ALTER TABLE "gmail_sends" ADD COLUMN "tracked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "gmail_sends" ADD COLUMN "first_open_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gmail_sends" ADD COLUMN "last_open_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gmail_sends" ADD COLUMN "open_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "gs_open_token" ON "gmail_sends" USING btree ("open_token") WHERE "gmail_sends"."open_token" is not null;