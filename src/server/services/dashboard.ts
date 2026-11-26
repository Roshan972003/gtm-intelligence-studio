import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { campaigns, companies, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { listProspects } from "./prospects";
import { recentEvents } from "./activity";
import { parseProspectQuery } from "@/lib/crm/list-query";

/** Real persisted numbers only. Research-ready = completeness ≥ 60% AND a contact channel (a profile-completeness rule, not a quality claim). */
export async function overviewStats(c: Ctx) {
  const act = and(eq(prospects.workspaceId, c.ws), isNull(prospects.archivedAt), isNull(prospects.mergedIntoId));
  const [p] = await c.db.select({
    total: sql<number>`count(*)::int`, withEmail: sql<number>`count(*) filter (where ${prospects.emailNormalized} is not null)::int`, withLinkedin: sql<number>`count(*) filter (where ${prospects.linkedinCanonical} is not null)::int`,
    ready: sql<number>`count(*) filter (where ${prospects.completeness} >= 60 and (${prospects.emailNormalized} is not null or ${prospects.linkedinCanonical} is not null))::int`,
    needsInfo: sql<number>`count(*) filter (where ${prospects.completeness} < 60 or (${prospects.emailNormalized} is null and ${prospects.linkedinCanonical} is null))::int`,
  }).from(prospects).where(act);
  const [co] = await c.db.select({ total: sql<number>`count(*)::int` }).from(companies).where(and(eq(companies.workspaceId, c.ws), isNull(companies.archivedAt), isNull(companies.mergedIntoId)));
  const [ca] = await c.db.select({ active: sql<number>`count(*) filter (where ${campaigns.status} = 'active')::int`, total: sql<number>`count(*)::int` }).from(campaigns).where(eq(campaigns.workspaceId, c.ws));
  const suppressed = (await listProspects(c, parseProspectQuery({ suppressed: "yes", pageSize: "5" }))).total;
  const recentCompanies = await c.db.select({ id: companies.id, name: companies.name, domain: companies.domain, createdAt: companies.createdAt }).from(companies).where(and(eq(companies.workspaceId, c.ws), isNull(companies.archivedAt), isNull(companies.mergedIntoId))).orderBy(desc(companies.createdAt)).limit(5);
  return { companies: co.total, prospects: p.total, activeCampaigns: ca.active, campaigns: ca.total, withEmail: p.withEmail, withLinkedin: p.withLinkedin, researchReady: p.ready, needsInfo: p.needsInfo, suppressed, recentCompanies, recentActivity: await recentEvents(c, 8) };
}
