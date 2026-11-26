import { and, eq, inArray } from "drizzle-orm";
import { campaignCompanies, campaignProspects, campaigns, companies, customFieldDefs, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { toCsv } from "@/lib/crm/csv-export";
import type { CompanyQuery, ProspectQuery } from "@/lib/crm/list-query";
import { listCompanies } from "./companies";
import { listProspects } from "./prospects";
import { listEvents } from "./activity";
import { listFacts } from "./provenance";
import { DomainError } from "./errors";

export const EXPORT_CAP = 50_000;

async function all<T>(fetch: (page: number) => Promise<{ rows: T[]; pages: number }>): Promise<T[]> {
  const out: T[] = []; let page = 1;
  for (;;) { const r = await fetch(page); out.push(...r.rows); if (page >= r.pages || out.length >= EXPORT_CAP) break; page++; }
  return out.slice(0, EXPORT_CAP);
}
const defs = (c: Ctx, t: "company" | "prospect") => c.db.select().from(customFieldDefs).where(and(eq(customFieldDefs.workspaceId, c.ws), eq(customFieldDefs.entityType, t)));
const iso = (d: Date | null) => (d ? d.toISOString() : "");

async function campaignNames(c: Ctx, kind: "company" | "prospect", ids: string[]) {
  const map = new Map<string, string[]>(); if (!ids.length) return map;
  const t = kind === "company" ? campaignCompanies : campaignProspects;
  const idCol = kind === "company" ? campaignCompanies.companyId : campaignProspects.prospectId;
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await c.db.select({ id: idCol, name: campaigns.name }).from(t as typeof campaignCompanies).innerJoin(campaigns, eq(campaigns.id, t.campaignId)).where(inArray(idCol as never, ids.slice(i, i + 1000)));
    for (const r of rows) map.set(r.id as string, [...(map.get(r.id as string) ?? []), r.name]);
  }
  return map;
}

/** Filtered export (same filters as the list). Cells are formula-injection-safe. Suppressed contacts are flagged, never hidden. */
export async function exportCompaniesCsv(c: Ctx, q: CompanyQuery) {
  const rows = await all((page) => listCompanies(c, { ...q, page, pageSize: 200 }));
  const cf = await defs(c, "company"); const camp = await campaignNames(c, "company", rows.map((r) => r.id));
  const cols = [...["name", "website", "domain", "linkedinUrl", "industry", "subIndustry", "businessModel", "description", "headquarters", "geographies", "sizeRange", "employeeCount", "stage", "targetSegments", "tags", "campaigns", "icpFit_userProvided", "qualificationStatus_userProvided", "priority", "researchStatus", "owner", "notes", "suppressed", "completeness", "createdAt", "archivedAt"].map((k) => ({ key: k, label: k })), ...cf.map((d) => ({ key: `custom:${d.key}`, label: `custom:${d.label}` }))];
  const data = rows.map((r) => ({ ...r, campaigns: camp.get(r.id) ?? [], icpFit_userProvided: r.icpFit, qualificationStatus_userProvided: r.qualificationStatus, createdAt: iso(r.createdAt), archivedAt: iso(r.archivedAt), ...Object.fromEntries(cf.map((d) => [`custom:${d.key}`, (r.custom as Record<string, unknown>)[d.key]])) }));
  return { csv: toCsv(cols, data), count: rows.length };
}
export async function exportProspectsCsv(c: Ctx, q: ProspectQuery) {
  const rows = await all((page) => listProspects(c, { ...q, page, pageSize: 200 }));
  const cf = await defs(c, "prospect"); const camp = await campaignNames(c, "prospect", rows.map((r) => r.id));
  const cols = [...["displayName", "firstName", "lastName", "email", "emailIsShared", "linkedinUrl", "designation", "department", "seniority", "location", "preferredChannel", "companyName", "companyDomain", "engagementStatus", "priority", "campaigns", "tags", "outreachReason", "discoveryObjectives", "notes", "suppressed", "researchStatus", "completeness", "createdAt", "archivedAt"].map((k) => ({ key: k, label: k })), ...cf.map((d) => ({ key: `custom:${d.key}`, label: `custom:${d.label}` }))];
  const data = rows.map((r) => ({ ...r, campaigns: camp.get(r.id) ?? [], createdAt: iso(r.createdAt), archivedAt: iso(r.archivedAt), ...Object.fromEntries(cf.map((d) => [`custom:${d.key}`, (r.custom as Record<string, unknown>)[d.key]])) }));
  return { csv: toCsv(cols, data), count: rows.length };
}
export async function exportCampaignMembersCsv(c: Ctx, campaignId: string) {
  const [camp] = await c.db.select().from(campaigns).where(and(eq(campaigns.workspaceId, c.ws), eq(campaigns.id, campaignId)));
  if (!camp) throw new DomainError("not_found", "Campaign not found");
  const comps = await c.db.select({ name: companies.name, domain: companies.domain, added: campaignCompanies.addedAt }).from(campaignCompanies).innerJoin(companies, eq(companies.id, campaignCompanies.companyId)).where(and(eq(campaignCompanies.workspaceId, c.ws), eq(campaignCompanies.campaignId, campaignId)));
  const pros = await c.db.select({ name: prospects.displayName, email: prospects.email, designation: prospects.designation, status: prospects.engagementStatus, company: companies.name, added: campaignProspects.addedAt }).from(campaignProspects).innerJoin(prospects, eq(prospects.id, campaignProspects.prospectId)).leftJoin(companies, eq(companies.id, prospects.companyId)).where(and(eq(campaignProspects.workspaceId, c.ws), eq(campaignProspects.campaignId, campaignId)));
  const rows = [...comps.map((r) => ({ type: "company", name: r.name, email: "", designation: "", company: r.name, domain: r.domain, status: "", addedAt: iso(r.added) })), ...pros.map((r) => ({ type: "prospect", name: r.name, email: r.email, designation: r.designation, company: r.company, domain: "", status: r.status, addedAt: iso(r.added) }))];
  return { csv: toCsv(["type", "name", "email", "designation", "company", "domain", "status", "addedAt"].map((k) => ({ key: k, label: k })), rows), count: rows.length, name: camp.name };
}
/** Individual profile export (JSON): record, provenance facts and timeline. */
export async function exportProfileJson(c: Ctx, type: "company" | "prospect", id: string) {
  const [rec] = type === "company" ? await c.db.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, id))) : await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, id)));
  if (!rec) throw new DomainError("not_found", "Record not found");
  return JSON.stringify({ exportedAt: new Date().toISOString(), type, record: rec, provenance: await listFacts(c, type, id), activity: await listEvents(c, { entityType: type, entityId: id, limit: 500 }) }, null, 2);
}
