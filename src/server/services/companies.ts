import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { campaignCompanies, campaigns, companies, prospects, suppressionList, customFieldDefs } from "@/db/schema";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";
import { CompanyInputSchema, type CompanyInput, type Origin } from "@/lib/crm/types";
import { canonicalLinkedIn, canonicalWebsite, normalizeCompanyName, normalizeDomain, normalizeTags, similarity } from "@/lib/crm/normalize";
import { companyChecks, score } from "@/lib/crm/readiness";
import { validateCustom } from "@/lib/crm/custom-fields";
import type { CompanyQuery } from "@/lib/crm/list-query";
import { DomainError } from "./errors";
import { logEvent } from "./activity";
import { claimAliases, findByAlias, releaseAliases } from "./identity";
import { recordFacts } from "./provenance";
import { arrayLit, blankToNull, changedKeys, run } from "./util";

export type CompanyRow = typeof companies.$inferSelect;
const TRACKED = ["name", "website", "domain", "linkedinUrl", "industry", "subIndustry", "businessModel", "description", "headquarters", "geographies", "sizeRange", "employeeCount", "stage", "targetSegments", "tags", "marketing", "icpFit", "qualificationStatus", "priority", "owner", "notes"];
const own = (c: Ctx, id: string) => and(eq(companies.workspaceId, c.ws), eq(companies.id, id));

function parse(input: unknown, partial: boolean): CompanyInput {
  const schema = partial ? CompanyInputSchema.partial() : CompanyInputSchema;
  const r = schema.safeParse(input);
  if (!r.success) throw new DomainError("validation", r.error.issues[0]?.message ?? "Invalid company", { fieldErrors: Object.fromEntries(r.error.issues.map((i) => [String(i.path[0] ?? "_"), i.message])) });
  return r.data as CompanyInput;
}
/** Resolve website/domain/linkedin into canonical stored values; invalid values are errors, never silently dropped. */
function identity(i: CompanyInput) {
  const out: Partial<CompanyRow> = {}; const errors: Record<string, string> = {};
  if (i.website !== undefined) {
    if (i.website === "") { out.website = null; }
    else { const w = canonicalWebsite(i.website); if (w) { out.website = w.website; out.domain = w.domain; } else errors.website = "Not a valid public website URL or domain"; }
  }
  if (i.linkedinUrl !== undefined) {
    if (i.linkedinUrl === "") out.linkedinUrl = null; else { const l = canonicalLinkedIn(i.linkedinUrl, "company"); if (l) out.linkedinUrl = l; else errors.linkedinUrl = "Not a LinkedIn company URL (linkedin.com/company/…)"; }
  }
  if (Object.keys(errors).length) throw new DomainError("validation", Object.values(errors)[0], { fieldErrors: errors });
  return out;
}
const aliasesOf = (r: { domain: string | null; linkedinUrl: string | null }) => [
  ...(r.domain ? [{ kind: "domain" as const, value: r.domain }] : []), ...(r.linkedinUrl ? [{ kind: "linkedin" as const, value: r.linkedinUrl }] : []),
];
export const companyCompleteness = (r: Record<string, unknown>) => score(companyChecks(r));

export type CompanyMatches = { definitive: { id: string; name: string; domain: string | null; archived: boolean; reason: "domain" | "linkedin" } | null; similar: { id: string; name: string; domain: string | null; score: number }[] };

/** Definitive (domain / LinkedIn) match plus similar-name warnings. Name similarity NEVER merges or blocks – it only warns. */
export async function findCompanyMatches(c: Ctx, f: { name?: string; website?: string; domain?: string; linkedinUrl?: string }, excludeId?: string, q: Q = c.db): Promise<CompanyMatches> {
  const domain = normalizeDomain(f.domain || f.website); const li = canonicalLinkedIn(f.linkedinUrl, "company");
  let definitive: CompanyMatches["definitive"] = null;
  for (const [kind, value] of [["domain", domain], ["linkedin", li]] as const) {
    if (!value || definitive) continue;
    const id = await findByAlias(q, c, "company", kind, value);
    if (id && id !== excludeId) { const [r] = await q.select().from(companies).where(own(c, id)); if (r) definitive = { id, name: r.name, domain: r.domain, archived: !!r.archivedAt, reason: kind }; }
  }
  const similar: CompanyMatches["similar"] = [];
  const n = normalizeCompanyName(f.name);
  if (n.length >= 3) {
    const cand = await q.select({ id: companies.id, name: companies.name, domain: companies.domain, nn: companies.nameNormalized }).from(companies)
      .where(and(eq(companies.workspaceId, c.ws), isNull(companies.mergedIntoId), or(eq(companies.nameNormalized, n), ilike(companies.nameNormalized, `${n.slice(0, 3)}%`), ilike(companies.nameNormalized, `%${n}%`))!)).limit(200);
    for (const r of cand) {
      if (r.id === excludeId || r.id === definitive?.id) continue;
      const s = r.nn === n ? 1 : similarity(r.nn, n);
      if (s >= 0.85) similar.push({ id: r.id, name: r.name, domain: r.domain, score: Math.round(s * 100) / 100 });
    }
    similar.sort((a, b) => b.score - a.score);
  }
  return { definitive, similar: similar.slice(0, 5) };
}

export async function createCompany(c: Ctx, raw: unknown, o: { origin?: Origin; sourceNote?: string; eventOrigin?: "manual" | "csv_import" | "smart_paste" | "quick_add"; custom?: Record<string, unknown> } = {}, q?: Q): Promise<CompanyRow> {
  const i = parse(raw, false); const idn = identity(i);
  return run(c, q, async (tx) => {
    const v = blankToNull({ ...i }) as CompanyInput;
    const values = {
      workspaceId: c.ws, name: v.name, nameNormalized: normalizeCompanyName(v.name) || v.name.toLowerCase(), website: idn.website ?? null, domain: idn.domain ?? null, linkedinUrl: idn.linkedinUrl ?? null,
      industry: v.industry ?? null, subIndustry: v.subIndustry ?? null, businessModel: v.businessModel ?? null, description: v.description ?? null, headquarters: v.headquarters ?? null,
      geographies: normalizeTags(v.geographies ?? []), sizeRange: v.sizeRange ?? null, employeeCount: v.employeeCount ?? null, stage: v.stage ?? null, targetSegments: normalizeTags(v.targetSegments ?? []), tags: normalizeTags(v.tags ?? []),
      marketing: v.marketing ?? {}, icpFit: v.icpFit ?? "unknown", qualificationStatus: v.qualificationStatus ?? "unreviewed", priority: v.priority ?? "none", owner: v.owner ?? null, notes: v.notes ?? null, sourceNote: o.sourceNote ?? v.sourceNote ?? null,
      custom: {} as Record<string, unknown>,
    };
    if (o.custom) values.custom = await checkCustom(c, tx, o.custom);
    const [row] = await tx.insert(companies).values({ ...values, completeness: companyCompleteness(values) }).returning();
    await claimAliases(tx, c, "company", row.id, aliasesOf(row)); // throws DomainError("duplicate") on a definitive match; the tx rolls back
    await recordFacts(tx, c, "company", row.id, Object.fromEntries(TRACKED.map((k) => [k, (row as Record<string, unknown>)[k]])), o.origin ?? "user_provided", o.sourceNote ? "From pasted/imported source note" : undefined);
    await logEvent(tx, c, { entityType: "company", entityId: row.id, companyId: row.id, type: "company.created", summary: "Company created", origin: o.eventOrigin ?? "manual", meta: { origin: o.origin ?? "user_provided" } });
    return row;
  });
}

async function checkCustom(c: Ctx, q: Q, values: Record<string, unknown>, entityType: "company" | "prospect" = "company") {
  const defs = await q.select().from(customFieldDefs).where(and(eq(customFieldDefs.workspaceId, c.ws), eq(customFieldDefs.entityType, entityType)));
  const r = validateCustom(defs.map((d) => ({ key: d.key, label: d.label, fieldType: d.fieldType as never, options: d.options as string[] })), values);
  if (!r.ok) throw new DomainError("validation", Object.values(r.errors)[0], { fieldErrors: r.errors });
  return r.value;
}
export { checkCustom };

export async function getCompany(c: Ctx, id: string, q: Q = c.db): Promise<CompanyRow> {
  const [r] = await q.select().from(companies).where(own(c, id));
  if (!r) throw new DomainError("not_found", "Company not found");
  return r;
}

export async function updateCompany(c: Ctx, id: string, raw: unknown, o: { origin?: Origin; eventOrigin?: "manual" | "csv_import" | "smart_paste" | "quick_add"; custom?: Record<string, unknown> } = {}, q?: Q): Promise<{ company: CompanyRow; changed: string[] }> {
  const i = parse(raw, true); const idn = identity(i);
  return run(c, q, async (tx) => {
    const [before] = await tx.select().from(companies).where(own(c, id)).for("update");
    if (!before) throw new DomainError("not_found", "Company not found");
    const v = blankToNull({ ...i }) as Record<string, unknown>;
    const patch: Record<string, unknown> = { ...v, ...idn };
    delete patch.sourceNote; // original pasted/imported source is immutable
    if (v.geographies) patch.geographies = normalizeTags(v.geographies as string[]);
    if (v.targetSegments) patch.targetSegments = normalizeTags(v.targetSegments as string[]);
    if (v.tags) patch.tags = normalizeTags(v.tags as string[]);
    if (v.name) patch.nameNormalized = normalizeCompanyName(v.name as string) || String(v.name).toLowerCase();
    if (o.custom) patch.custom = { ...(before.custom as object), ...(await checkCustom(c, tx, o.custom)) };
    const merged = { ...before, ...patch };
    const changed = changedKeys(before, merged, [...TRACKED, "custom"]);
    if (!changed.length) return { company: before, changed };
    if (changed.includes("domain") || changed.includes("linkedinUrl")) {
      await releaseAliases(tx, c, "company", id, ["domain", "linkedin"]);
      await claimAliases(tx, c, "company", id, aliasesOf(merged as CompanyRow));
    }
    const [row] = await tx.update(companies).set({ ...patch, completeness: companyCompleteness(merged), updatedAt: new Date() }).where(own(c, id)).returning();
    await recordFacts(tx, c, "company", id, Object.fromEntries(changed.filter((k) => k !== "custom").map((k) => [k, (row as Record<string, unknown>)[k]])), o.origin ?? "user_provided");
    if (changed.includes("domain")) await recomputeProspectCompleteness(tx, c, id);
    await logEvent(tx, c, { entityType: "company", entityId: id, companyId: id, type: changed.every((k) => k === "tags") ? "tags.changed" : "company.updated", summary: `Company updated: ${changed.join(", ")}`, origin: o.eventOrigin ?? "manual", meta: { fields: changed } });
    return { company: row, changed };
  });
}

async function recomputeProspectCompleteness(tx: Q, c: Ctx, companyId: string) {
  const { recomputeCompleteness } = await import("./prospects");
  await recomputeCompleteness(tx, c, { companyId });
}

export async function setCompaniesArchived(c: Ctx, ids: string[], archived: boolean) {
  if (!ids.length) return 0;
  return c.db.transaction(async (tx) => {
    const rows = await tx.update(companies).set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() }).where(and(eq(companies.workspaceId, c.ws), inArray(companies.id, ids), archived ? isNull(companies.archivedAt) : sql`${companies.archivedAt} is not null`)).returning({ id: companies.id });
    for (const r of rows) await logEvent(tx, c, { entityType: "company", entityId: r.id, companyId: r.id, type: archived ? "company.archived" : "company.restored", summary: archived ? "Company archived (kept, not deleted)" : "Company restored" });
    return rows.length;
  });
}

/** Permanent deletion: archived only, no people attached, typed confirmation. The activity history is kept. */
export async function deleteCompanyPermanently(c: Ctx, id: string, confirmName: string) {
  await c.db.transaction(async (tx) => {
    const co = await getCompany(c, id, tx);
    if (!co.archivedAt) throw new DomainError("conflict", "Archive the company first. Permanent deletion is only available for archived companies.");
    if (confirmName.trim() !== co.name) throw new DomainError("validation", "Type the exact company name to confirm.");
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.companyId, id)));
    if (n > 0) throw new DomainError("conflict", `${n} prospect(s) are still linked to this company. Move, merge or delete them first.`);
    await releaseAliases(tx, c, "company", id);
    await tx.delete(companies).where(own(c, id));
    await logEvent(tx, c, { entityType: "company", entityId: id, type: "company.deleted", summary: "Company permanently deleted", meta: { by: "typed confirmation" } });
  });
}

// Drizzle drops table qualifiers in single-table selects; inside correlated subqueries that would bind to the wrong table, so qualify explicitly.
const CO = (col: string) => sql`"companies".${sql.identifier(col)}`;
export const prospectCountSql = sql<number>`(select count(*)::int from "prospects" p where p.company_id = ${CO("id")} and p.archived_at is null and p.merged_into_id is null)`;
const suppressedSql = sql<boolean>`exists(select 1 from "suppression_list" s where s.workspace_id = ${CO("workspace_id")} and s.lifted_at is null and ((s.kind = 'company' and s.company_id = ${CO("id")}) or (s.kind = 'domain' and s.value = ${CO("domain")})))`;

function companyWhere(c: Ctx, q: CompanyQuery): SQL {
  const w: (SQL | undefined)[] = [eq(companies.workspaceId, c.ws), isNull(companies.mergedIntoId)];
  if (q.archived === "active") w.push(isNull(companies.archivedAt)); else if (q.archived === "archived") w.push(sql`${companies.archivedAt} is not null`);
  if (q.q) { const like = `%${q.q.replace(/[%_\\]/g, "\\$&")}%`; w.push(or(ilike(companies.name, like), ilike(companies.domain, like), ilike(companies.industry, like), ilike(companies.description, like))); }
  if (q.industry.length) w.push(inArray(companies.industry, q.industry));
  if (q.businessModel.length) w.push(inArray(companies.businessModel, q.businessModel));
  if (q.size.length) w.push(inArray(companies.sizeRange, q.size));
  if (q.geography.length) w.push(sql`(${companies.geographies} && ${arrayLit(q.geography)} or ${companies.headquarters} = any(${arrayLit(q.geography)}))`);
  if (q.tag.length) w.push(sql`${companies.tags} && ${arrayLit(q.tag)}`);
  if (q.priority.length) w.push(inArray(companies.priority, q.priority));
  if (q.research.length) w.push(inArray(companies.researchStatus, q.research));
  if (q.icpFit.length) w.push(inArray(companies.icpFit, q.icpFit));
  if (q.qualification.length) w.push(inArray(companies.qualificationStatus, q.qualification));
  if (q.completeness.length) w.push(or(...q.completeness.map((b) => (b === "high" ? sql`${companies.completeness} >= 75` : b === "medium" ? sql`${companies.completeness} between 40 and 74` : sql`${companies.completeness} < 40`))));
  if (q.campaign.length) w.push(sql`exists(select 1 from "campaign_companies" cc where cc.company_id = ${CO("id")} and cc.campaign_id = any(${arrayLit(q.campaign, "uuid")}))`);
  if (q.suppressed === "yes") w.push(suppressedSql); else if (q.suppressed === "no") w.push(sql`not ${suppressedSql}`);
  return and(...w)!;
}

const PRIO_ORDER = sql`case ${companies.priority} when 'high' then 3 when 'medium' then 2 when 'low' then 1 else 0 end`;
export async function listCompanies(c: Ctx, q: CompanyQuery) {
  const where = companyWhere(c, q);
  const dir = q.dir === "asc" ? asc : desc;
  const orderBy = { name: dir(companies.nameNormalized), created: dir(companies.createdAt), updated: dir(companies.updatedAt), completeness: dir(companies.completeness), priority: dir(PRIO_ORDER), people: dir(prospectCountSql) }[q.sort];
  const [{ n }] = await c.db.select({ n: sql<number>`count(*)::int` }).from(companies).where(where);
  const rows = await c.db.select({ co: companies, people: prospectCountSql, suppressed: suppressedSql }).from(companies).where(where).orderBy(orderBy, asc(companies.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  return { rows: rows.map((r) => ({ ...r.co, people: r.people, suppressed: r.suppressed })), total: n, page: q.page, pageSize: q.pageSize, pages: Math.max(1, Math.ceil(n / q.pageSize)) };
}
export async function listCompanyIds(c: Ctx, q: CompanyQuery, cap = 50_000) {
  return (await c.db.select({ id: companies.id }).from(companies).where(companyWhere(c, q)).limit(cap)).map((r) => r.id);
}
export async function companyOptions(c: Ctx, search = "") {
  const like = `%${search.replace(/[%_\\]/g, "\\$&")}%`;
  return c.db.select({ id: companies.id, name: companies.name, domain: companies.domain }).from(companies).where(and(eq(companies.workspaceId, c.ws), isNull(companies.mergedIntoId), isNull(companies.archivedAt), search ? ilike(companies.name, like) : undefined)).orderBy(asc(companies.nameNormalized)).limit(20);
}

async function distinct(c: Ctx, col: typeof companies.industry | typeof companies.businessModel | typeof companies.sizeRange) {
  const rows = await c.db.selectDistinct({ v: col }).from(companies).where(and(eq(companies.workspaceId, c.ws), isNull(companies.mergedIntoId), sql`${col} is not null`)).orderBy(asc(col)).limit(200);
  return rows.map((r) => r.v as string);
}
export async function companyFacets(c: Ctx) {
  const tags = await c.db.execute(sql`select distinct unnest(tags) as t from companies where workspace_id = ${c.ws} and merged_into_id is null order by 1 limit 200`);
  const geos = await c.db.execute(sql`select distinct g from (select unnest(geographies) as g from companies where workspace_id = ${c.ws} and merged_into_id is null union select headquarters from companies where workspace_id = ${c.ws} and headquarters is not null and merged_into_id is null) x where g is not null order by 1 limit 200`);
  const rowsOf = (r: unknown) => (Array.isArray(r) ? r : (r as { rows: Record<string, string>[] }).rows) as Record<string, string>[];
  const camps = await c.db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(eq(campaigns.workspaceId, c.ws)).orderBy(asc(campaigns.name));
  return { industries: await distinct(c, companies.industry), businessModels: await distinct(c, companies.businessModel), sizes: await distinct(c, companies.sizeRange), tags: rowsOf(tags).map((r) => r.t), geographies: rowsOf(geos).map((r) => r.g), campaigns: camps };
}
