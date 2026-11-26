import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { campaignCompanies, campaignProspects, campaigns, companies, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";
import { CampaignInputSchema, type CampaignInput } from "@/lib/crm/types";
import { DomainError } from "./errors";
import { logEvent } from "./activity";
import { blankToNull, changedKeys, run } from "./util";

export type CampaignRow = typeof campaigns.$inferSelect;
const own = (c: Ctx, id: string) => and(eq(campaigns.workspaceId, c.ws), eq(campaigns.id, id));
const FIELDS = ["name", "description", "businessObjective", "discoveryObjective", "targetSegment", "targetPersonas", "priority", "startDate", "endDate", "status", "discoveryQuestions", "hypotheses"];

function parse(raw: unknown, partial: boolean): CampaignInput {
  const r = (partial ? CampaignInputSchema.partial() : CampaignInputSchema).safeParse(raw);
  if (!r.success) throw new DomainError("validation", r.error.issues[0]?.message ?? "Invalid campaign", { fieldErrors: Object.fromEntries(r.error.issues.map((i) => [String(i.path[0] ?? "_"), i.message])) });
  const d = r.data as CampaignInput;
  if (d.startDate && d.endDate && d.endDate < d.startDate) throw new DomainError("validation", "End date must be on or after the start date.", { fieldErrors: { endDate: "Before start date" } });
  return d;
}
const isUnique = (e: unknown) => /unique|duplicate key/i.test(String((e as { cause?: { message?: string } })?.cause?.message ?? (e as Error)?.message ?? ""));

export async function createCampaign(c: Ctx, raw: unknown): Promise<CampaignRow> {
  const i = parse(raw, false); const v = blankToNull({ ...i }) as CampaignInput;
  try {
    return await c.db.transaction(async (tx) => {
      const existing = await tx.select({ id: campaigns.id }).from(campaigns).where(and(eq(campaigns.workspaceId, c.ws), sql`lower(${campaigns.name}) = lower(${v.name})`));
      if (existing.length) throw new DomainError("duplicate", "A campaign with this name already exists.", { existingId: existing[0].id });
      const [row] = await tx.insert(campaigns).values({ workspaceId: c.ws, name: v.name, description: v.description ?? null, businessObjective: v.businessObjective ?? null, discoveryObjective: v.discoveryObjective ?? null, targetSegment: v.targetSegment ?? null, targetPersonas: v.targetPersonas ?? null, priority: v.priority ?? "none", startDate: v.startDate ?? null, endDate: v.endDate ?? null, status: v.status ?? "draft", discoveryQuestions: v.discoveryQuestions ?? [], hypotheses: v.hypotheses ?? [] }).returning();
      await logEvent(tx, c, { entityType: "campaign", entityId: row.id, type: "campaign.created", summary: "Campaign created" });
      return row;
    });
  } catch (e) { if (isUnique(e)) throw new DomainError("duplicate", "A campaign with this name already exists."); throw e; }
}
export async function updateCampaign(c: Ctx, id: string, raw: unknown) {
  const i = parse(raw, true); const v = blankToNull({ ...i }) as Record<string, unknown>;
  return c.db.transaction(async (tx) => {
    const [before] = await tx.select().from(campaigns).where(own(c, id)).for("update");
    if (!before) throw new DomainError("not_found", "Campaign not found");
    const merged = { ...before, ...v }; const changed = changedKeys(before, merged, FIELDS);
    if (!changed.length) return before;
    const [row] = await tx.update(campaigns).set({ ...v, updatedAt: new Date() }).where(own(c, id)).returning();
    await logEvent(tx, c, { entityType: "campaign", entityId: id, type: "campaign.updated", summary: `Campaign updated: ${changed.join(", ")}`, meta: { fields: changed } });
    return row;
  });
}
export async function getCampaign(c: Ctx, id: string, q: Q = c.db) { const [r] = await q.select().from(campaigns).where(own(c, id)); if (!r) throw new DomainError("not_found", "Campaign not found"); return r; }

export async function listCampaigns(c: Ctx) {
  const rows = await c.db.select({ cp: campaigns, companies: sql<number>`(select count(*)::int from ${campaignCompanies} x where x.campaign_id = ${campaigns.id})`, prospects: sql<number>`(select count(*)::int from ${campaignProspects} x where x.campaign_id = ${campaigns.id})` })
    .from(campaigns).where(eq(campaigns.workspaceId, c.ws)).orderBy(desc(campaigns.createdAt));
  return rows.map((r) => ({ ...r.cp, companyCount: r.companies, prospectCount: r.prospects }));
}

/** Membership is many-to-many and purely organisational: it never changes suppression or eligibility. */
export async function assignToCampaign(c: Ctx, campaignId: string, o: { companyIds?: string[]; prospectIds?: string[] }, q?: Q) {
  return run(c, q, async (tx) => {
    const camp = await getCampaign(c, campaignId, tx);
    let added = 0;
    if (o.companyIds?.length) {
      const valid = await tx.select({ id: companies.id }).from(companies).where(and(eq(companies.workspaceId, c.ws), inArray(companies.id, o.companyIds)));
      for (const r of valid) { const ins = await tx.insert(campaignCompanies).values({ campaignId, companyId: r.id, workspaceId: c.ws }).onConflictDoNothing().returning({ x: campaignCompanies.companyId }); if (ins.length) { added++; await logEvent(tx, c, { entityType: "company", entityId: r.id, companyId: r.id, type: "campaign.assigned", summary: `Added to campaign "${camp.name}"`, meta: { campaignId } }); } }
    }
    if (o.prospectIds?.length) {
      const valid = await tx.select({ id: prospects.id, companyId: prospects.companyId }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), inArray(prospects.id, o.prospectIds)));
      for (const r of valid) { const ins = await tx.insert(campaignProspects).values({ campaignId, prospectId: r.id, workspaceId: c.ws }).onConflictDoNothing().returning({ x: campaignProspects.prospectId }); if (ins.length) { added++; await logEvent(tx, c, { entityType: "prospect", entityId: r.id, companyId: r.companyId, type: "campaign.assigned", summary: `Added to campaign "${camp.name}"`, meta: { campaignId } }); } }
    }
    return added;
  });
}
export async function removeFromCampaign(c: Ctx, campaignId: string, o: { companyIds?: string[]; prospectIds?: string[] }) {
  await c.db.transaction(async (tx) => {
    const camp = await getCampaign(c, campaignId, tx);
    if (o.companyIds?.length) { const r = await tx.delete(campaignCompanies).where(and(eq(campaignCompanies.campaignId, campaignId), inArray(campaignCompanies.companyId, o.companyIds))).returning({ id: campaignCompanies.companyId }); for (const x of r) await logEvent(tx, c, { entityType: "company", entityId: x.id, companyId: x.id, type: "campaign.unassigned", summary: `Removed from campaign "${camp.name}"` }); }
    if (o.prospectIds?.length) { const r = await tx.delete(campaignProspects).where(and(eq(campaignProspects.campaignId, campaignId), inArray(campaignProspects.prospectId, o.prospectIds))).returning({ id: campaignProspects.prospectId }); for (const x of r) await logEvent(tx, c, { entityType: "prospect", entityId: x.id, type: "campaign.unassigned", summary: `Removed from campaign "${camp.name}"` }); }
  });
}
export async function campaignsOf(c: Ctx, o: { companyId?: string; prospectId?: string }, q: Q = c.db) {
  if (o.prospectId) return q.select({ id: campaigns.id, name: campaigns.name, status: campaigns.status }).from(campaignProspects).innerJoin(campaigns, eq(campaigns.id, campaignProspects.campaignId)).where(and(eq(campaignProspects.workspaceId, c.ws), eq(campaignProspects.prospectId, o.prospectId))).orderBy(asc(campaigns.name));
  if (o.companyId) return q.select({ id: campaigns.id, name: campaigns.name, status: campaigns.status }).from(campaignCompanies).innerJoin(campaigns, eq(campaigns.id, campaignCompanies.campaignId)).where(and(eq(campaignCompanies.workspaceId, c.ws), eq(campaignCompanies.companyId, o.companyId))).orderBy(asc(campaigns.name));
  return [];
}
export async function campaignMembers(c: Ctx, id: string) {
  const comps = await c.db.select({ id: companies.id, name: companies.name, domain: companies.domain, industry: companies.industry }).from(campaignCompanies).innerJoin(companies, eq(companies.id, campaignCompanies.companyId)).where(and(eq(campaignCompanies.workspaceId, c.ws), eq(campaignCompanies.campaignId, id))).orderBy(asc(companies.name));
  const pros = await c.db.select({ id: prospects.id, name: prospects.displayName, email: prospects.email, designation: prospects.designation, status: prospects.engagementStatus, company: companies.name }).from(campaignProspects).innerJoin(prospects, eq(prospects.id, campaignProspects.prospectId)).leftJoin(companies, eq(companies.id, prospects.companyId)).where(and(eq(campaignProspects.workspaceId, c.ws), eq(campaignProspects.campaignId, id))).orderBy(asc(prospects.displayName));
  return { companies: comps, prospects: pros };
}
