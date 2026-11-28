import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { companies, conversationMessages, conversations, outreachDrafts, outreachEvents, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { getOutreachSettings } from "./settings";

const REVIEW = ["requires_review", "ready_for_approval", "quality_blocked", "manually_edited"];
export type ReviewItem = { prospectId: string; draftId: string; name: string; company: string | null; status: string };
/** Drafts waiting for a person: one per contact (the oldest first), skipping archived or do-not-contact people. Powers "Review next". */
export async function reviewQueue(c: Ctx): Promise<ReviewItem[]> {
  const rows = await c.db.select({ draftId: outreachDrafts.id, prospectId: outreachDrafts.prospectId, status: outreachDrafts.status, kind: outreachDrafts.kind, rec: outreachDrafts.isRecommended, name: prospects.displayName, email: prospects.email, company: companies.name }).from(outreachDrafts).innerJoin(prospects, eq(prospects.id, outreachDrafts.prospectId)).leftJoin(companies, eq(companies.id, prospects.companyId))
    .where(and(eq(outreachDrafts.workspaceId, c.ws), isNull(outreachDrafts.archivedAt), eq(outreachDrafts.channel, "email"), inArray(outreachDrafts.status, REVIEW), isNull(prospects.archivedAt), isNull(prospects.mergedIntoId))).orderBy(asc(outreachDrafts.createdAt));
  // a person whose first email was sent (or whose draft of the same kind is already approved) is done: their sibling variations must not come back for review
  const sent = await c.db.select({ pid: outreachEvents.prospectId }).from(outreachEvents).where(and(eq(outreachEvents.workspaceId, c.ws), eq(outreachEvents.channel, "email"), inArray(outreachEvents.type, ["gmail_sent", "manually_sent"])));
  const sentN = new Map<string, number>(); for (const e of sent) sentN.set(e.pid, (sentN.get(e.pid) ?? 0) + 1);
  const approved = await c.db.select({ pid: outreachDrafts.prospectId, kind: outreachDrafts.kind }).from(outreachDrafts).where(and(eq(outreachDrafts.workspaceId, c.ws), isNull(outreachDrafts.archivedAt), eq(outreachDrafts.status, "approved")));
  const done = new Set(approved.map((a) => `${a.pid}:${a.kind}`));
  for (let i = rows.length - 1; i >= 0; i--) { const r = rows[i]; const n = sentN.get(r.prospectId) ?? 0; if ((r.kind === "email_followup" ? n >= 2 : n >= 1) || done.has(`${r.prospectId}:${r.kind}`)) rows.splice(i, 1); }
  // one draft per person: the critic's recommended (best) version when there is one, otherwise the oldest
  const best = new Map<string, (typeof rows)[number]>(); for (const r of rows) { const b = best.get(r.prospectId); if (!b || (r.rec && !b.rec)) best.set(r.prospectId, r); }
  const seen = new Set<string>(); const out: ReviewItem[] = [];
  for (const r0 of rows) { if (seen.has(r0.prospectId)) continue; seen.add(r0.prospectId); const r = best.get(r0.prospectId)!; out.push({ prospectId: r.prospectId, draftId: r.draftId, name: r.name ?? r.email ?? "Unnamed", company: r.company, status: r.status }); }
  return out;
}

export type FollowUpDue = { prospectId: string; name: string; company: string | null; sentAt: Date; daysAgo: number; subject: string | null };
/**
 * People emailed exactly once, at least `minDaysBetweenSends` days ago, who have not answered, bounced or opted out, and have no follow-up draft yet.
 * The contact policy (max emails per person, spacing) is enforced again at send time.
 */
export async function followUpsDue(c: Ctx): Promise<FollowUpDue[]> {
  const pol = await getOutreachSettings(c); const now = Date.now();
  const ev = await c.db.select().from(outreachEvents).where(and(eq(outreachEvents.workspaceId, c.ws), eq(outreachEvents.channel, "email"), inArray(outreachEvents.type, ["gmail_sent", "manually_sent"])));
  const by = new Map<string, typeof ev>(); for (const e of ev) (by.get(e.prospectId) ?? by.set(e.prospectId, []).get(e.prospectId)!).push(e);
  const cand = [...by.entries()].filter(([, l]) => l.length === 1 && l.length < pol.maxSendsPerContact && now - l[0].occurredAt.getTime() >= pol.minDaysBetweenSends * 86_400_000); if (!cand.length) return [];
  const ids = cand.map(([id]) => id);
  const people = await c.db.select({ id: prospects.id, name: prospects.displayName, email: prospects.email, status: prospects.engagementStatus, archivedAt: prospects.archivedAt, company: companies.name }).from(prospects).leftJoin(companies, eq(companies.id, prospects.companyId)).where(and(eq(prospects.workspaceId, c.ws), inArray(prospects.id, ids)));
  const msgs = await c.db.select({ pid: conversations.prospectId, kind: conversationMessages.kind }).from(conversationMessages).innerJoin(conversations, eq(conversations.id, conversationMessages.conversationId)).where(and(eq(conversationMessages.workspaceId, c.ws), inArray(conversations.prospectId, ids), inArray(conversationMessages.kind, ["reply", "transcript", "bounce"])));
  const blocked = new Set(msgs.map((m) => m.pid));
  const fu = await c.db.select({ pid: outreachDrafts.prospectId }).from(outreachDrafts).where(and(eq(outreachDrafts.workspaceId, c.ws), eq(outreachDrafts.kind, "email_followup"), isNull(outreachDrafts.archivedAt), inArray(outreachDrafts.prospectId, ids))); const hasFu = new Set(fu.map((x) => x.pid));
  return people.filter((p) => !p.archivedAt && p.status !== "suppressed" && !blocked.has(p.id) && !hasFu.has(p.id)).map((p) => { const e = by.get(p.id)![0]; return { prospectId: p.id, name: p.name ?? p.email ?? "Unnamed", company: p.company, sentAt: e.occurredAt, daysAgo: Math.floor((now - e.occurredAt.getTime()) / 86_400_000), subject: e.subject }; }).sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
}
