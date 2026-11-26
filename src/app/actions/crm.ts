"use server";
import { z } from "zod";
import { getContext, type Ctx } from "@/server/db/context";
import { DomainError, isDomainError } from "@/server/services/errors";
import { rateLimit } from "@/server/services/rate-limit";
import * as companies from "@/server/services/companies";
import * as prospects from "@/server/services/prospects";
import * as supp from "@/server/services/suppression";
import * as camps from "@/server/services/campaigns";
import * as bulk from "@/server/services/bulk";
import * as ei from "@/server/services/entity-instructions";
import * as cf from "@/server/services/custom-fields";
import * as views from "@/server/services/views";
import * as merge from "@/server/services/merge";
import * as dups from "@/server/services/duplicates";
import * as imp from "@/server/services/import";
import * as qa from "@/server/services/quick-add";
import { detectMapping, parseCsv, type ImportKind, type Mapping } from "@/lib/crm/csv";
import { FIELD_TYPES } from "@/lib/crm/types";
import type { Scope } from "@/lib/instructions/types";

export type R<T = null> = { ok: true; data: T } | { ok: false; error: string; code: string; fieldErrors?: Record<string, string>; existingId?: string };

async function wrap<T>(fn: (c: Ctx) => Promise<T>): Promise<R<T>> {
  try { return { ok: true, data: await fn(await getContext()) }; }
  catch (e) {
    if (isDomainError(e)) return { ok: false, error: e.message, code: e.code, fieldErrors: e.extra.fieldErrors, existingId: e.extra.existingId };
    console.error("[action]", e instanceof Error ? e.message : "unknown error"); // never log payloads (PII)
    return { ok: false, error: "Something went wrong. Nothing was changed.", code: "internal" };
  }
}
const Id = z.string().uuid(); const Ids = z.array(Id).max(5000);
const guard = <T>(schema: z.ZodType<T>, v: unknown): T => { const r = schema.safeParse(v); if (!r.success) throw new DomainError("validation", "Invalid request"); return r.data; };
const mut = (c: Ctx) => rateLimit(`mut:${c.ws}`, 600, 60_000);

/* quick add */
export const quickAddLookupAction = async (f: Parameters<typeof qa.quickAddLookup>[1]) => wrap((c) => qa.quickAddLookup(c, f));
export const quickAddAction = async (input: qa.QuickAddInput) => wrap(async (c) => qa.quickAdd(c, input));
export const companyOptionsAction = async (search: string) => wrap((c) => companies.companyOptions(c, String(search).slice(0, 100)));
export const campaignOptionsAction = async () => wrap(async (c) => (await camps.listCampaigns(c)).filter((x) => x.status !== "archived").map((x) => ({ id: x.id, name: x.name })));

/* companies */
export const updateCompanyAction = async (id: string, patch: unknown, custom?: Record<string, unknown>) => wrap(async (c) => { mut(c); const r = await companies.updateCompany(c, guard(Id, id), patch, { custom }); return { changed: r.changed }; });
export const archiveCompaniesAction = async (ids: string[], archived: boolean) => wrap(async (c) => { mut(c); return companies.setCompaniesArchived(c, guard(Ids, ids), !!archived); });
export const deleteCompanyAction = async (id: string, confirmName: string) => wrap(async (c) => { await companies.deleteCompanyPermanently(c, guard(Id, id), String(confirmName)); return null; });
export const createCompanyAction = async (input: unknown) => wrap(async (c) => { mut(c); return (await companies.createCompany(c, input, { eventOrigin: "manual" })).id; });

/* prospects */
export const updateProspectAction = async (id: string, patch: unknown, custom?: Record<string, unknown>) => wrap(async (c) => { mut(c); const r = await prospects.updateProspect(c, guard(Id, id), patch, { custom }); return { changed: r.changed }; });
export const setStatusAction = async (id: string, to: string, note?: string) => wrap(async (c) => { mut(c); await prospects.setEngagementStatus(c, guard(Id, id), String(to), note); return null; });
export const archiveProspectsAction = async (ids: string[], archived: boolean) => wrap(async (c) => { mut(c); return prospects.setProspectsArchived(c, guard(Ids, ids), !!archived); });
export const deleteProspectAction = async (id: string, confirmText: string) => wrap(async (c) => { await prospects.deleteProspectPermanently(c, guard(Id, id), String(confirmText)); return null; });

/* suppression */
export const suppressProspectAction = async (id: string, reason: string) => wrap(async (c) => { await supp.suppressProspect(c, guard(Id, id), { reason: String(reason) }); return null; });
export const suppressCompanyAction = async (id: string, reason: string) => wrap(async (c) => { await supp.suppressCompany(c, guard(Id, id), { reason: String(reason) }); return null; });
export const suppressDomainAction = async (domain: string, reason: string) => wrap(async (c) => { await supp.suppressDomain(c, String(domain), { reason: String(reason) }); return null; });
export const suppressEmailAction = async (email: string, reason: string) => wrap(async (c) => { await supp.suppressEmailValue(c, String(email), { reason: String(reason) }); return null; });
export const liftProspectSuppressionAction = async (id: string, note: string) => wrap(async (c) => { await supp.liftProspectSuppression(c, guard(Id, id), String(note)); return null; });
export const liftSuppressionRowAction = async (id: string, note: string) => wrap(async (c) => { await supp.liftSuppressionRow(c, guard(Id, id), String(note)); return null; });

/* campaigns & bulk */
export const createCampaignAction = async (input: unknown) => wrap(async (c) => (await camps.createCampaign(c, input)).id);
export const updateCampaignAction = async (id: string, patch: unknown) => wrap(async (c) => { await camps.updateCampaign(c, guard(Id, id), patch); return null; });
export const assignCampaignAction = async (campaignId: string, o: { companyIds?: string[]; prospectIds?: string[] }) => wrap(async (c) => { mut(c); return camps.assignToCampaign(c, guard(Id, campaignId), { companyIds: guard(Ids.optional(), o.companyIds), prospectIds: guard(Ids.optional(), o.prospectIds) }); });
export const unassignCampaignAction = async (campaignId: string, o: { companyIds?: string[]; prospectIds?: string[] }) => wrap(async (c) => { await camps.removeFromCampaign(c, guard(Id, campaignId), { companyIds: guard(Ids.optional(), o.companyIds), prospectIds: guard(Ids.optional(), o.prospectIds) }); return null; });
export const bulkTagsAction = async (type: "company" | "prospect", ids: string[], o: { add?: string[]; remove?: string[] }) => wrap(async (c) => { mut(c); return bulk.bulkTags(c, type === "company" ? "company" : "prospect", guard(Ids, ids), { add: (o.add ?? []).slice(0, 20), remove: (o.remove ?? []).slice(0, 20) }); });

/* instructions (entity level – never touches the global configuration) */
const Kind = z.enum(["campaign", "company", "prospect"]);
export const saveEntityInstructionAction = async (kind: string, entityId: string, input: unknown, instructionId?: string) => wrap(async (c) => { await ei.saveEntityInstruction(c, guard(Kind, kind), guard(Id, entityId), input, instructionId ? guard(Id, instructionId) : undefined); return null; });
export const deleteEntityInstructionAction = async (kind: string, entityId: string, instructionId: string) => wrap(async (c) => { await ei.deleteEntityInstruction(c, guard(Kind, kind), guard(Id, entityId), guard(Id, instructionId)); return null; });
export const resolveEffectiveAction = async (o: { companyId?: string; prospectId?: string; campaignId?: string; scopes: Scope[] }) => wrap(async (c) => {
  const e = await ei.resolveEffective(c, { companyId: o.companyId, prospectId: o.prospectId, campaignId: o.campaignId, scopes: (o.scopes ?? []).slice(0, 8) });
  const { included, decisions, conflicts, status, blockingReasons, contentHash, compiledText } = e.resolution;
  return { published: e.published, inherited: e.inherited, status, blockingReasons, contentHash, compiledText, conflicts: conflicts.map((x) => ({ id: x.id, severity: x.severity, message: x.message, outcome: x.outcome, kind: x.kind })), decisions: decisions.map((d) => ({ id: d.block.id, title: d.block.title || "Untitled", scope: d.block.scope, priority: d.block.priority, classification: d.block.classification, status: d.status, origin: d.origin, rank: d.rank, reason: d.reason })), includedCount: included.length, refBlockIds: e.ref?.blockIds ?? [] };
});

/* custom fields, views */
export const createFieldDefAction = async (i: { entityType: "company" | "prospect"; label: string; fieldType: string; options?: string[] }) => wrap(async (c) => { await cf.createFieldDef(c, { entityType: i.entityType === "company" ? "company" : "prospect", label: String(i.label), fieldType: guard(z.enum(FIELD_TYPES), i.fieldType), options: i.options }); return null; });
export const deleteFieldDefAction = async (id: string) => wrap(async (c) => { await cf.deleteFieldDef(c, guard(Id, id)); return null; });
export const saveViewAction = async (type: "company" | "prospect", name: string, params: string, columns?: string[]) => wrap(async (c) => { await views.saveView(c, type, String(name), { params: String(params), columns }); return null; });
export const deleteViewAction = async (id: string) => wrap(async (c) => { await views.deleteView(c, guard(Id, id)); return null; });

/* merge & duplicates */
const Choices = z.record(z.string(), z.enum(["survivor", "absorbed"]));
export const previewMergeAction = async (type: "company" | "prospect", survivorId: string, absorbedId: string) => wrap(async (c) => { const r = await merge.previewMerge(c, type === "company" ? "company" : "prospect", guard(Id, survivorId), guard(Id, absorbedId)); return { conflicts: r.conflicts.map((x) => ({ key: x.key, survivor: x.survivor === null ? null : String(x.survivor), absorbed: x.absorbed === null ? null : String(x.absorbed) })) }; });
export const mergeAction = async (type: "company" | "prospect", survivorId: string, absorbedId: string, choices: Record<string, string>) => wrap(async (c) => { const ch = guard(Choices, choices); if (type === "company") await merge.mergeCompanies(c, guard(Id, survivorId), guard(Id, absorbedId), ch); else await merge.mergeProspects(c, guard(Id, survivorId), guard(Id, absorbedId), ch); return null; });
export const dismissDuplicateAction = async (type: "company" | "prospect", a: string, b: string) => wrap(async (c) => { await dups.dismissDuplicate(c, type === "company" ? "company" : "prospect", guard(Id, a), guard(Id, b)); return null; });

/* import */
export const detectImportAction = async (csvText: string, kind: ImportKind) => wrap(async (c) => {
  rateLimit(`import:${c.ws}`, 30, 60_000);
  const p = parseCsv(String(csvText));
  if ("error" in p) throw new DomainError("validation", p.error);
  return { headers: p.headers, mapping: detectMapping(p.headers, kind), sample: p.rows.slice(0, 5), rowCount: p.rows.length, warnings: p.warnings };
});
export const createImportAction = async (i: { csvText: string; filename?: string; kind: ImportKind; mode: "skip" | "review"; mapping: Mapping }) => wrap(async (c) => { rateLimit(`import:${c.ws}`, 30, 60_000); return (await imp.createImportBatch(c, i)).id; });
export const setRowResolutionAction = async (batchId: string, rowIds: string[] | "all", resolution: imp.Resolution) => wrap(async (c) => { await imp.setRowResolutions(c, guard(Id, batchId), rowIds === "all" ? "all" : guard(Ids, rowIds), guard(z.enum(["skip", "fill_empty", "create_new", "link_existing"]), resolution)); return null; });
export const commitImportAction = async (batchId: string) => wrap(async (c) => { rateLimit(`import:${c.ws}`, 30, 60_000); return (await imp.commitImportBatch(c, guard(Id, batchId))).counts; });

/* "select all matching filter" for bulk actions (ids only, capped) */
export const listIdsAction = async (type: "company" | "prospect", params: string) => wrap(async (c) => {
  const sp = Object.fromEntries(new URLSearchParams(String(params).slice(0, 4000)));
  const { parseCompanyQuery, parseProspectQuery } = await import("@/lib/crm/list-query");
  return type === "company" ? companies.listCompanyIds(c, parseCompanyQuery(sp), 5000) : prospects.listProspectIds(c, parseProspectQuery(sp), 5000);
});
