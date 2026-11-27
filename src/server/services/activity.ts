import { and, desc, eq, or } from "drizzle-orm";
import { activityEvents } from "@/db/schema";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";

export type EventType =
  | "company.created" | "company.updated" | "company.archived" | "company.restored" | "company.merged" | "company.deleted"
  | "prospect.created" | "prospect.updated" | "prospect.archived" | "prospect.restored" | "prospect.merged" | "prospect.status_changed" | "prospect.deleted"
  | "contact.suppressed" | "suppression.lifted" | "tags.changed" | "campaign.assigned" | "campaign.unassigned" | "campaign.created" | "campaign.updated"
  | "instructions.changed" | "import.committed" | "import.created" | "note.added" | "custom_fields.changed"
  // reserved for later phases so the timeline model does not need to change:
  | "integration.gmail_connected" | "integration.gmail_disconnected" | "outreach.gmail_sent" | "outreach.gmail_dry_run" | "apollo.revealed" | "research.run" | "research.completed" | "research.failed" | "research.cancelled" | "source.added" | "source.excluded" | "source.included" | "finding.verified" | "finding.rejected" | "finding.restored" | "conflict.resolved" | "paste.applied" | "message.generated" | "message.approved" | "message.sent" | "outreach.generated" | "outreach.blocked" | "outreach.edited" | "outreach.approved" | "outreach.approval_invalidated" | "outreach.rejected" | "outreach.archived" | "outreach.copied" | "outreach.manually_sent" | "outreach.exported" | "outreach.bulk" | "sender.saved" | "conversation.logged" | "discovery.finding";

export type EventInput = {
  entityType: "company" | "prospect" | "campaign" | "import" | "workspace";
  entityId?: string | null; companyId?: string | null; type: EventType;
  /** Human sentence. MUST NOT contain emails, phone numbers or other raw contact values. */
  summary: string; meta?: Record<string, unknown>; origin?: "manual" | "csv_import" | "smart_paste" | "merge" | "system" | "quick_add";
};

export async function logEvent(q: Q, c: Ctx, e: EventInput) {
  await q.insert(activityEvents).values({ workspaceId: c.ws, entityType: e.entityType, entityId: e.entityId ?? null, companyId: e.companyId ?? null, type: e.type, summary: e.summary, meta: e.meta ?? {}, origin: e.origin ?? "manual", actor: c.actor });
}

export async function listEvents(c: Ctx, opts: { entityType: "company" | "prospect" | "campaign"; entityId: string; includeCompanyScope?: boolean; limit?: number }) {
  const scope = opts.includeCompanyScope && opts.entityType === "company"
    ? or(and(eq(activityEvents.entityType, "company"), eq(activityEvents.entityId, opts.entityId)), eq(activityEvents.companyId, opts.entityId))
    : and(eq(activityEvents.entityType, opts.entityType), eq(activityEvents.entityId, opts.entityId));
  return c.db.select().from(activityEvents).where(and(eq(activityEvents.workspaceId, c.ws), scope)).orderBy(desc(activityEvents.createdAt)).limit(opts.limit ?? 100);
}
export const recentEvents = (c: Ctx, limit = 10) => c.db.select().from(activityEvents).where(eq(activityEvents.workspaceId, c.ws)).orderBy(desc(activityEvents.createdAt)).limit(limit);
