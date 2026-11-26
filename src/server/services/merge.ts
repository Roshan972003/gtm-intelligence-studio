import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { activityEvents, campaignCompanies, campaignProspects, companies, entityInstructions, fieldFacts, prospects, suppressionList } from "@/db/schema";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";
import { DomainError } from "./errors";
import { logEvent } from "./activity";
import { transferAliases } from "./identity";
import { companyCompleteness } from "./companies";
import { prospectCompleteness } from "./prospects";
import { normalizeTags } from "@/lib/crm/normalize";

export type Choice = "survivor" | "absorbed";
export type FieldConflict = { key: string; survivor: unknown; absorbed: unknown };
type Row = Record<string, unknown>;
const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0) || (typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length === 0);
const eq2 = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const COMPANY_SCALARS = ["name", "website", "domain", "linkedinUrl", "industry", "subIndustry", "businessModel", "description", "headquarters", "sizeRange", "employeeCount", "stage", "owner", "icpFit", "qualificationStatus"];
const COMPANY_LISTS = ["geographies", "targetSegments", "tags"];
const COMPANY_PROSE = ["notes"];
const PROSPECT_SCALARS = ["firstName", "lastName", "displayName", "email", "linkedinUrl", "designation", "department", "seniority", "location", "companyId", "preferredStyle"];
const PROSPECT_LISTS = ["postsLinks", "questions", "tags"];
const PROSPECT_PROSE = ["roleResponsibilities", "background", "professionalContext", "achievements", "notes", "outreachReason", "personalisationNotes", "discoveryObjectives", "previousInteractions"];
/** "unset"/"unknown"/"none" defaults count as empty so they never create fake conflicts. */
const PRIO = ["none", "low", "medium", "high"];
const higherPriority = (x: unknown, y: unknown) => (PRIO.indexOf(String(y)) > PRIO.indexOf(String(x)) ? y : x);
const DEFAULTISH = new Set(["unset", "unknown", "none", "unreviewed"]);

function mergeFields(s: Row, a: Row, spec: { scalars: string[]; lists: string[]; prose: string[]; sourceNoteInto: string }, choices: Record<string, Choice>) {
  const values: Row = {}; const conflicts: FieldConflict[] = [];
  for (const k of spec.scalars) {
    const sv = DEFAULTISH.has(String(s[k])) ? null : s[k]; const av = DEFAULTISH.has(String(a[k])) ? null : a[k];
    if (empty(sv) && !empty(av)) values[k] = a[k];
    else if (!empty(sv) && !empty(av) && !eq2(sv, av)) { conflicts.push({ key: k, survivor: sv, absorbed: av }); if (choices[k]) values[k] = choices[k] === "absorbed" ? av : sv; }
  }
  for (const k of spec.lists) values[k] = normalizeTags([...((s[k] as string[]) ?? []), ...((a[k] as string[]) ?? [])]);
  for (const k of spec.prose) {
    const sv = (s[k] as string | null) ?? ""; const av = (a[k] as string | null) ?? "";
    if (av && !sv.includes(av)) values[k] = sv ? `${sv}\n\n— merged from duplicate record —\n${av}` : av;
  }
  if (a.sourceNote) values[spec.sourceNoteInto] = [(s[spec.sourceNoteInto] as string) ?? "", `— original source note of merged duplicate —\n${a.sourceNote}`].filter(Boolean).join("\n\n");
  const custom: Row = { ...((a.custom as Row) ?? {}), ...((s.custom as Row) ?? {}) };
  for (const [k, av] of Object.entries((a.custom as Row) ?? {})) {
    const sv = ((s.custom as Row) ?? {})[k];
    if (sv !== undefined && !eq2(sv, av)) { conflicts.push({ key: `custom.${k}`, survivor: sv, absorbed: av }); custom[k] = choices[`custom.${k}`] === "absorbed" ? av : sv; }
  }
  values.custom = custom;
  return { values, conflicts };
}

async function lockPair<T extends typeof companies | typeof prospects>(tx: Q, c: Ctx, t: T, sId: string, aId: string, noun: string) {
  if (sId === aId) throw new DomainError("validation", `Choose two different ${noun}s.`);
  const rows = await tx.select().from(t as typeof companies).where(and(eq(t.workspaceId, c.ws), inArray(t.id, [sId, aId]))).orderBy(t.id).for("update");
  const s = rows.find((r) => r.id === sId); const a = rows.find((r) => r.id === aId);
  if (!s || !a) throw new DomainError("not_found", `${noun} not found`);
  if (s.mergedIntoId || a.mergedIntoId) throw new DomainError("conflict", `One of these ${noun}s was already merged.`);
  return { s: s as unknown as Row, a: a as unknown as Row };
}

export async function previewMerge(c: Ctx, type: "company" | "prospect", survivorId: string, absorbedId: string) {
  return c.db.transaction(async (tx) => {
    const t = type === "company" ? companies : prospects;
    const { s, a } = await lockPair(tx, c, t, survivorId, absorbedId, type);
    const spec = type === "company" ? { scalars: COMPANY_SCALARS, lists: COMPANY_LISTS, prose: COMPANY_PROSE, sourceNoteInto: "notes" } : { scalars: PROSPECT_SCALARS, lists: PROSPECT_LISTS, prose: PROSPECT_PROSE, sourceNoteInto: "notes" };
    return { survivor: s, absorbed: a, conflicts: mergeFields(s, a, spec, {}).conflicts };
  });
}

export async function mergeCompanies(c: Ctx, survivorId: string, absorbedId: string, choices: Record<string, Choice> = {}) {
  return c.db.transaction(async (tx) => {
    const { s, a } = await lockPair(tx, c, companies, survivorId, absorbedId, "company");
    const { values, conflicts } = mergeFields(s, a, { scalars: COMPANY_SCALARS, lists: COMPANY_LISTS, prose: COMPANY_PROSE, sourceNoteInto: "notes" }, choices);
    const open = conflicts.filter((x) => !choices[x.key]);
    if (open.length) throw new DomainError("conflict", `Resolve ${open.length} conflicting field(s) first: ${open.map((x) => x.key).join(", ")}`, { fieldErrors: Object.fromEntries(open.map((x) => [x.key, "Choose a value"])) });
    const marketing: Row = { ...((a.marketing as Row) ?? {}), ...((s.marketing as Row) ?? {}) };
    for (const k of Object.keys((a.marketing as Row) ?? {})) { const x = (s.marketing as Row)?.[k], y = (a.marketing as Row)[k]; if (Array.isArray(x) && Array.isArray(y)) marketing[k] = normalizeTags([...x, ...y]); }
    delete values.sourceNote;
    values.priority = higherPriority(s.priority, a.priority);
    const merged = { ...s, ...values, marketing };
    await transferAliases(tx, c, "company", absorbedId, survivorId);
    await tx.update(prospects).set({ companyId: survivorId }).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.companyId, absorbedId)));
    await tx.execute(sql`insert into campaign_companies (campaign_id, company_id, workspace_id) select campaign_id, ${survivorId}::uuid, workspace_id from campaign_companies where company_id = ${absorbedId}::uuid on conflict do nothing`);
    await tx.delete(campaignCompanies).where(eq(campaignCompanies.companyId, absorbedId));
    await tx.update(entityInstructions).set({ entityId: survivorId }).where(and(eq(entityInstructions.workspaceId, c.ws), eq(entityInstructions.entityType, "company"), eq(entityInstructions.entityId, absorbedId)));
    await repointHistory(tx, c, "company", survivorId, absorbedId);
    // suppression is preserved: transfer the absorbed company's restriction unless the survivor already has one
    const survivorSup = await tx.select({ id: suppressionList.id }).from(suppressionList).where(and(eq(suppressionList.workspaceId, c.ws), eq(suppressionList.companyId, survivorId), isNull(suppressionList.liftedAt)));
    if (!survivorSup.length) await tx.update(suppressionList).set({ companyId: survivorId }).where(and(eq(suppressionList.workspaceId, c.ws), eq(suppressionList.companyId, absorbedId), isNull(suppressionList.liftedAt)));
    const patch = { ...values, marketing, completeness: companyCompleteness(merged), updatedAt: new Date() };
    if (values.name) (patch as Row).nameNormalized = String(values.name).toLowerCase();
    await tx.update(companies).set(patch as never).where(eq(companies.id, survivorId));
    await tx.update(companies).set({ mergedIntoId: survivorId, archivedAt: new Date(), updatedAt: new Date() }).where(eq(companies.id, absorbedId));
    await logEvent(tx, c, { entityType: "company", entityId: survivorId, companyId: survivorId, type: "company.merged", summary: "Duplicate company merged into this record (absorbed record kept as archived)", origin: "merge", meta: { absorbedId, conflictsResolved: conflicts.length } });
    return { survivorId, absorbedId };
  });
}

const STATUS_RANK = ["not_contacted", "outreach_drafted", "awaiting_approval", "contacted", "not_interested", "replied", "discovery_conversation", "interview_scheduled", "pilot_interest"];
export async function mergeProspects(c: Ctx, survivorId: string, absorbedId: string, choices: Record<string, Choice> = {}) {
  return c.db.transaction(async (tx) => {
    const { s, a } = await lockPair(tx, c, prospects, survivorId, absorbedId, "prospect");
    const { values, conflicts } = mergeFields(s, a, { scalars: PROSPECT_SCALARS, lists: PROSPECT_LISTS, prose: PROSPECT_PROSE, sourceNoteInto: "sourceNote" }, choices);
    const open = conflicts.filter((x) => !choices[x.key]);
    if (open.length) throw new DomainError("conflict", `Resolve ${open.length} conflicting field(s) first: ${open.map((x) => x.key).join(", ")}`, { fieldErrors: Object.fromEntries(open.map((x) => [x.key, "Choose a value"])) });
    // keep column pairs consistent with the chosen identifiers
    const em = (values.email ?? s.email) as string | null; const li = (values.linkedinUrl ?? s.linkedinUrl) as string | null;
    const patch: Row = { ...values, emailNormalized: em, linkedinCanonical: li, priority: higherPriority(s.priority, a.priority), preferredChannel: s.preferredChannel === "unset" ? a.preferredChannel : s.preferredChannel };
    if (values.email !== undefined) patch.emailIsShared = values.email === a.email ? a.emailIsShared : s.emailIsShared;
    // engagement: suppression always wins; otherwise the furthest recorded stage
    const sSup = s.engagementStatus === "suppressed"; const aSup = a.engagementStatus === "suppressed";
    if (sSup || aSup) patch.engagementStatus = "suppressed";
    else if (STATUS_RANK.indexOf(a.engagementStatus as string) > STATUS_RANK.indexOf(s.engagementStatus as string)) { patch.engagementStatus = a.engagementStatus; patch.statusSource = "merge"; patch.statusChangedAt = new Date(); }
    await transferAliases(tx, c, "prospect", absorbedId, survivorId);
    await tx.execute(sql`insert into campaign_prospects (campaign_id, prospect_id, workspace_id) select campaign_id, ${survivorId}::uuid, workspace_id from campaign_prospects where prospect_id = ${absorbedId}::uuid on conflict do nothing`);
    await tx.delete(campaignProspects).where(eq(campaignProspects.prospectId, absorbedId));
    await tx.update(entityInstructions).set({ entityId: survivorId }).where(and(eq(entityInstructions.workspaceId, c.ws), eq(entityInstructions.entityType, "prospect"), eq(entityInstructions.entityId, absorbedId)));
    await repointHistory(tx, c, "prospect", survivorId, absorbedId);
    const survivorSup = await tx.select({ id: suppressionList.id }).from(suppressionList).where(and(eq(suppressionList.workspaceId, c.ws), eq(suppressionList.prospectId, survivorId), isNull(suppressionList.liftedAt)));
    if (!survivorSup.length) await tx.update(suppressionList).set({ prospectId: survivorId }).where(and(eq(suppressionList.workspaceId, c.ws), eq(suppressionList.prospectId, absorbedId), isNull(suppressionList.liftedAt)));
    const merged = { ...s, ...patch };
    const [co] = merged.companyId ? await tx.select().from(companies).where(eq(companies.id, merged.companyId as string)) : [];
    await tx.update(prospects).set({ ...patch, completeness: prospectCompleteness(merged, co ?? null), updatedAt: new Date() } as never).where(eq(prospects.id, survivorId));
    await tx.update(prospects).set({ mergedIntoId: survivorId, archivedAt: new Date(), updatedAt: new Date() }).where(eq(prospects.id, absorbedId));
    await logEvent(tx, c, { entityType: "prospect", entityId: survivorId, companyId: merged.companyId as string | null, type: "prospect.merged", summary: "Duplicate prospect merged into this record (absorbed record kept as archived)", origin: "merge", meta: { absorbedId, conflictsResolved: conflicts.length, suppressionPreserved: sSup || aSup } });
    return { survivorId, absorbedId };
  });
}

async function repointHistory(tx: Q, c: Ctx, type: "company" | "prospect", to: string, from: string) {
  await tx.update(activityEvents).set({ entityId: to }).where(and(eq(activityEvents.workspaceId, c.ws), eq(activityEvents.entityType, type), eq(activityEvents.entityId, from)));
  if (type === "company") await tx.update(activityEvents).set({ companyId: to }).where(and(eq(activityEvents.workspaceId, c.ws), eq(activityEvents.companyId, from)));
  await tx.update(fieldFacts).set({ entityId: to }).where(and(eq(fieldFacts.workspaceId, c.ws), eq(fieldFacts.entityType, type), eq(fieldFacts.entityId, from)));
}
