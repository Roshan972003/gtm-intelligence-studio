import { and, desc, eq, ilike, isNull, or } from "drizzle-orm";
import { companies, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";

const like = (q: string) => `%${q.replace(/[%_\\]/g, "\\$&")}%`;
/** Command-bar search: a few active prospects and companies by name, email, role or domain. Workspace-scoped; archived and merged records are never offered. */
export async function quickSearch(c: Ctx, raw: string) {
  const q = raw.trim().slice(0, 80); if (q.length < 2) return { prospects: [], companies: [] };
  const [pr, co] = await Promise.all([
    c.db.select({ id: prospects.id, name: prospects.displayName, email: prospects.email, role: prospects.designation, company: companies.name }).from(prospects).leftJoin(companies, eq(companies.id, prospects.companyId))
      .where(and(eq(prospects.workspaceId, c.ws), isNull(prospects.archivedAt), isNull(prospects.mergedIntoId), or(ilike(prospects.displayName, like(q)), ilike(prospects.email, like(q)), ilike(prospects.designation, like(q)), ilike(companies.name, like(q))))).orderBy(desc(prospects.updatedAt)).limit(6),
    c.db.select({ id: companies.id, name: companies.name, domain: companies.domain, industry: companies.industry }).from(companies).where(and(eq(companies.workspaceId, c.ws), isNull(companies.archivedAt), or(ilike(companies.name, like(q)), ilike(companies.domain, like(q))))).orderBy(desc(companies.updatedAt)).limit(5),
  ]);
  return { prospects: pr, companies: co };
}
