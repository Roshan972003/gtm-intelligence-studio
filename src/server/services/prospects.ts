import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { companies, discoveryFindings, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";
import { ProspectInputSchema, MANUAL_STATUSES, ENGAGEMENT_LABELS, type Origin, type ProspectInput } from "@/lib/crm/types";
import { buildDisplayName, canonicalLinkedIn, emailDomain, isSharedInbox, normalizeEmail, normalizeName, normalizeTags, normalizeUrl, similarity, splitName } from "@/lib/crm/normalize";
import { prospectChecks, score } from "@/lib/crm/readiness";
import type { ProspectQuery } from "@/lib/crm/list-query";
import { DomainError } from "./errors";
import { logEvent } from "./activity";
import { claimAliases, findByAlias, releaseAliases } from "./identity";
import { recordFacts } from "./provenance";
import { activeSuppressionsFor } from "./suppression";
import { arrayLit, blankToNull, changedKeys, run } from "./util";
import { checkCustom } from "./companies";

export type ProspectRow = typeof prospects.$inferSelect;
type EO = "manual" | "csv_import" | "smart_paste" | "quick_add";
const TRACKED = ["firstName", "lastName", "displayName", "email", "linkedinUrl", "designation", "department", "seniority", "location", "preferredChannel", "roleResponsibilities", "background", "professionalContext", "achievements", "postsLinks", "notes", "outreachReason", "personalisationNotes", "discoveryObjectives", "questions", "preferredStyle", "previousInteractions", "priority", "tags", "companyId"];
const own = (c: Ctx, id: string) => and(eq(prospects.workspaceId, c.ws), eq(prospects.id, id));

function parse(input: unknown, partial: boolean): ProspectInput {
  const r = (partial ? ProspectInputSchema.partial() : ProspectInputSchema).safeParse(input);
  if (!r.success) throw new DomainError("validation", r.error.issues[0]?.message ?? "Invalid prospect", { fieldErrors: Object.fromEntries(r.error.issues.map((i) => [String(i.path[0] ?? "_"), i.message])) });
  return r.data as ProspectInput;
}
function identity(i: ProspectInput) {
  const out: Partial<ProspectRow> = {}; const errors: Record<string, string> = {};
  if (i.email !== undefined) {
    if (i.email === "") { out.email = null; out.emailNormalized = null; out.emailIsShared = false; }
    else { const e = normalizeEmail(i.email); if (e) { out.email = e; out.emailNormalized = e; out.emailIsShared = isSharedInbox(e); } else errors.email = "Not a valid email address"; }
  }
  if (i.linkedinUrl !== undefined) {
    if (i.linkedinUrl === "") { out.linkedinUrl = null; out.linkedinCanonical = null; }
    else { const l = canonicalLinkedIn(i.linkedinUrl, "person"); if (l) { out.linkedinUrl = l; out.linkedinCanonical = l; } else errors.linkedinUrl = "Not a LinkedIn profile URL (linkedin.com/in/…)"; }
  }
  if (i.postsLinks) { const bad = i.postsLinks.find((u) => !normalizeUrl(u)); if (bad) errors.postsLinks = `Invalid link: ${bad.slice(0, 60)}`; else out.postsLinks = i.postsLinks.map((u) => normalizeUrl(u)!); }
  if (Object.keys(errors).length) throw new DomainError("validation", Object.values(errors)[0], { fieldErrors: errors });
  return out;
}
const aliasesOf = (r: { emailNormalized: string | null; emailIsShared: boolean; linkedinCanonical: string | null }) => [
  ...(r.emailNormalized && !r.emailIsShared ? [{ kind: "email" as const, value: r.emailNormalized }] : []), ...(r.linkedinCanonical ? [{ kind: "linkedin" as const, value: r.linkedinCanonical }] : []),
];
const companyRowOf = async (q: Q, c: Ctx, id: string | null) => { if (!id) return null; const [r] = await q.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, id))); if (!r) throw new DomainError("validation", "The selected company does not exist in this workspace.", { fieldErrors: { companyId: "Unknown company" } }); return r; };
export const prospectCompleteness = (p: Record<string, unknown>, co: Record<string, unknown> | null) => score(prospectChecks(p, co));

export type ProspectMatches = {
  definitive: { id: string; name: string | null; archived: boolean; reason: "email" | "linkedin" } | null;
  sharedInbox: boolean; suppressed: string[]; similar: { id: string; name: string | null; designation: string | null; score: number; sameCompany: boolean }[];
};
/** Definitive: normalised email / canonical LinkedIn. Similar: name (+company) similarity – a warning signal only; people are never auto-merged. */
export async function findProspectMatches(c: Ctx, f: { email?: string; linkedinUrl?: string; name?: string; companyId?: string | null }, excludeId?: string, q: Q = c.db): Promise<ProspectMatches> {
  const email = normalizeEmail(f.email); const li = canonicalLinkedIn(f.linkedinUrl, "person");
  let definitive: ProspectMatches["definitive"] = null;
  for (const [kind, value] of [["email", email && !isSharedInbox(email) ? email : null], ["linkedin", li]] as const) {
    if (!value || definitive) continue;
    const id = await findByAlias(q, c, "prospect", kind, value);
    if (id && id !== excludeId) { const [r] = await q.select().from(prospects).where(own(c, id)); if (r) definitive = { id, name: r.displayName, archived: !!r.archivedAt, reason: kind }; }
  }
  const similar: ProspectMatches["similar"] = [];
  const n = normalizeName(f.name);
  if (n.length >= 4) {
    const cand = await q.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), isNull(prospects.mergedIntoId), f.companyId ? eq(prospects.companyId, f.companyId) : ilike(prospects.displayName, `%${n.split(" ").slice(-1)[0]}%`))).limit(200);
    for (const r of cand) {
      if (r.id === excludeId || r.id === definitive?.id) continue;
      const s = similarity(r.displayName ?? "", n);
      if (s >= 0.85) similar.push({ id: r.id, name: r.displayName, designation: r.designation, score: Math.round(s * 100) / 100, sameCompany: !!f.companyId && r.companyId === f.companyId });
    }
    similar.sort((a, b) => b.score - a.score);
  }
  const sup = email || f.companyId ? await activeSuppressionsFor(q, c, { email, companyId: f.companyId, domain: email ? emailDomain(email) : undefined }) : [];
  return { definitive, sharedInbox: !!email && isSharedInbox(email), suppressed: sup.map((s) => s.kind), similar: similar.slice(0, 5) };
}

export async function createProspect(c: Ctx, raw: unknown, o: { origin?: Origin; eventOrigin?: EO; sourceNote?: string; custom?: Record<string, unknown> } = {}, q?: Q): Promise<ProspectRow> {
  const i = parse(raw, false); const idn = identity(i);
  if (!idn.emailNormalized && !idn.linkedinCanonical) throw new DomainError("validation", "A prospect needs an email address or a LinkedIn profile URL.", { fieldErrors: { email: "Provide an email or LinkedIn URL" } });
  return run(c, q, async (tx) => {
    const co = await companyRowOf(tx, c, i.companyId ?? null);
    const sup = await activeSuppressionsFor(tx, c, { email: idn.emailNormalized, companyId: co?.id, domain: idn.emailNormalized ? emailDomain(idn.emailNormalized) : co?.domain });
    if (sup.length) throw new DomainError("suppressed", `This contact is on the suppression list (${sup[0].kind}). Lift the suppression explicitly before adding them.`);
    const v = blankToNull({ ...i }) as ProspectInput;
    const sp = v.displayName && !v.firstName && !v.lastName ? splitName(v.displayName) : null;
    const first = v.firstName ?? sp?.firstName ?? null; const last = v.lastName ?? sp?.lastName ?? null;
    const values = {
      workspaceId: c.ws, companyId: co?.id ?? null, firstName: first, lastName: last, displayName: buildDisplayName(first, last) ?? v.displayName ?? null,
      email: idn.email ?? null, emailNormalized: idn.emailNormalized ?? null, emailIsShared: idn.emailIsShared ?? false, linkedinUrl: idn.linkedinUrl ?? null, linkedinCanonical: idn.linkedinCanonical ?? null,
      designation: v.designation ?? null, department: v.department ?? null, seniority: v.seniority ?? null, location: v.location ?? null,
      preferredChannel: v.preferredChannel && v.preferredChannel !== "unset" ? v.preferredChannel : idn.emailNormalized ? "email" : "linkedin",
      roleResponsibilities: v.roleResponsibilities ?? null, background: v.background ?? null, professionalContext: v.professionalContext ?? null, achievements: v.achievements ?? null, postsLinks: idn.postsLinks ?? [], notes: v.notes ?? null,
      outreachReason: v.outreachReason ?? null, personalisationNotes: v.personalisationNotes ?? null, discoveryObjectives: v.discoveryObjectives ?? null, questions: v.questions ?? [], preferredStyle: v.preferredStyle ?? null, previousInteractions: v.previousInteractions ?? null,
      priority: v.priority ?? "none", tags: normalizeTags(v.tags ?? []), sourceNote: o.sourceNote ?? v.sourceNote ?? null, custom: {} as Record<string, unknown>, statusChangedAt: new Date(), statusSource: "system",
    };
    if (o.custom) values.custom = await checkCustom(c, tx, o.custom, "prospect");
    const [row] = await tx.insert(prospects).values({ ...values, completeness: prospectCompleteness(values, co) }).returning();
    await claimAliases(tx, c, "prospect", row.id, aliasesOf(row));
    await recordFacts(tx, c, "prospect", row.id, Object.fromEntries(TRACKED.map((k) => [k, (row as Record<string, unknown>)[k]])), o.origin ?? "user_provided", o.sourceNote ? "From pasted/imported source note" : undefined);
    await logEvent(tx, c, { entityType: "prospect", entityId: row.id, companyId: row.companyId, type: "prospect.created", summary: "Prospect created", origin: o.eventOrigin ?? "manual", meta: { origin: o.origin ?? "user_provided", channel: row.preferredChannel } });
    if (row.companyId) await logEvent(tx, c, { entityType: "company", entityId: row.companyId, companyId: row.companyId, type: "prospect.created", summary: "Prospect added to this company", origin: o.eventOrigin ?? "manual", meta: { prospectId: row.id } });
    return row;
  });
}

export async function getProspect(c: Ctx, id: string, q: Q = c.db): Promise<ProspectRow> {
  const [r] = await q.select().from(prospects).where(own(c, id));
  if (!r) throw new DomainError("not_found", "Prospect not found");
  return r;
}

export async function updateProspect(c: Ctx, id: string, raw: unknown, o: { origin?: Origin; eventOrigin?: EO; custom?: Record<string, unknown> } = {}, q?: Q): Promise<{ prospect: ProspectRow; changed: string[] }> {
  const i = parse(raw, true); const idn = identity(i);
  return run(c, q, async (tx) => {
    const [before] = await tx.select().from(prospects).where(own(c, id)).for("update");
    if (!before) throw new DomainError("not_found", "Prospect not found");
    const v = blankToNull({ ...i }) as Record<string, unknown>;
    const patch: Record<string, unknown> = { ...v, ...idn };
    delete patch.sourceNote;
    if (v.tags) patch.tags = normalizeTags(v.tags as string[]);
    if ("companyId" in i) await companyRowOf(tx, c, (i.companyId as string | null) ?? null);
    if (patch.firstName !== undefined || patch.lastName !== undefined) patch.displayName = buildDisplayName((patch.firstName ?? before.firstName) as string, (patch.lastName ?? before.lastName) as string) ?? before.displayName;
    else if (patch.displayName && !before.firstName && !before.lastName) { const s = splitName(patch.displayName as string); patch.firstName = s.firstName; patch.lastName = s.lastName; }
    if (o.custom) patch.custom = { ...(before.custom as object), ...(await checkCustom(c, tx, o.custom, "prospect")) };
    const merged = { ...before, ...patch } as ProspectRow;
    if (!merged.emailNormalized && !merged.linkedinCanonical) throw new DomainError("validation", "A prospect must keep at least an email address or a LinkedIn URL.");
    const changed = changedKeys(before, merged, [...TRACKED, "custom"]);
    if (!changed.length) return { prospect: before, changed };
    if (changed.includes("email") && merged.emailNormalized) {
      const sup = await activeSuppressionsFor(tx, c, { email: merged.emailNormalized });
      if (sup.length) throw new DomainError("suppressed", "The new email address is on the suppression list.");
    }
    if (changed.includes("email") || changed.includes("linkedinUrl")) {
      await releaseAliases(tx, c, "prospect", id, ["email", "linkedin"]);
      await claimAliases(tx, c, "prospect", id, aliasesOf(merged));
    }
    const co = await companyRowOf(tx, c, merged.companyId);
    const [row] = await tx.update(prospects).set({ ...patch, completeness: prospectCompleteness(merged, co), updatedAt: new Date() }).where(own(c, id)).returning();
    await recordFacts(tx, c, "prospect", id, Object.fromEntries(changed.filter((k) => k !== "custom").map((k) => [k, (row as Record<string, unknown>)[k]])), o.origin ?? "user_provided");
    await logEvent(tx, c, { entityType: "prospect", entityId: id, companyId: row.companyId, type: changed.every((k) => k === "tags") ? "tags.changed" : "prospect.updated", summary: `Prospect updated: ${changed.join(", ")}`, origin: o.eventOrigin ?? "manual", meta: { fields: changed } });
    return { prospect: row, changed };
  });
}

/** Recompute stored completeness (after a company's identity fields change). */
export async function recomputeCompleteness(q: Q, c: Ctx, f: { companyId: string }) {
  const [co] = await q.select().from(companies).where(eq(companies.id, f.companyId));
  const rows = await q.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.companyId, f.companyId)));
  for (const p of rows) await q.update(prospects).set({ completeness: prospectCompleteness(p, co ?? null) }).where(eq(prospects.id, p.id));
}

/**
 * Phase 2 allows ONLY manually recorded transitions (provenance "manual"). drafted / awaiting approval need Phases 4–5, and
 * `suppressed` can only be set via the audited suppression action.
 */
export async function setEngagementStatus(c: Ctx, id: string, to: string, note?: string) {
  if (!(MANUAL_STATUSES as readonly string[]).includes(to)) throw new DomainError("forbidden", `Status "${ENGAGEMENT_LABELS[to as keyof typeof ENGAGEMENT_LABELS] ?? to}" cannot be set manually in this version.`);
  await c.db.transaction(async (tx) => {
    const [p] = await tx.select().from(prospects).where(own(c, id)).for("update");
    if (!p) throw new DomainError("not_found", "Prospect not found");
    if (p.engagementStatus === "suppressed") throw new DomainError("forbidden", "This contact is suppressed. Lift the suppression explicitly before changing status.");
    if (p.engagementStatus === to) return;
    await tx.update(prospects).set({ engagementStatus: to, statusChangedAt: new Date(), statusSource: "manual", updatedAt: new Date() }).where(own(c, id));
    await logEvent(tx, c, { entityType: "prospect", entityId: id, companyId: p.companyId, type: "prospect.status_changed", summary: `Status recorded manually: ${ENGAGEMENT_LABELS[p.engagementStatus as keyof typeof ENGAGEMENT_LABELS] ?? p.engagementStatus} → ${ENGAGEMENT_LABELS[to as keyof typeof ENGAGEMENT_LABELS]}`, meta: { from: p.engagementStatus, to, provenance: "manual", note: (note ?? "").slice(0, 300) } });
  });
}

export async function setProspectsArchived(c: Ctx, ids: string[], archived: boolean) {
  if (!ids.length) return 0;
  return c.db.transaction(async (tx) => {
    const rows = await tx.update(prospects).set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() }).where(and(eq(prospects.workspaceId, c.ws), inArray(prospects.id, ids), archived ? isNull(prospects.archivedAt) : sql`${prospects.archivedAt} is not null`)).returning({ id: prospects.id, companyId: prospects.companyId });
    for (const r of rows) await logEvent(tx, c, { entityType: "prospect", entityId: r.id, companyId: r.companyId, type: archived ? "prospect.archived" : "prospect.restored", summary: archived ? "Prospect archived (kept, not deleted)" : "Prospect restored" });
    return rows.length;
  });
}

export async function deleteProspectPermanently(c: Ctx, id: string, confirmText: string) {
  await c.db.transaction(async (tx) => {
    const p = await getProspect(c, id, tx);
    if (!p.archivedAt) throw new DomainError("conflict", "Archive the prospect first. Permanent deletion is only available for archived prospects.");
    if (confirmText.trim() !== (p.displayName ?? p.emailNormalized ?? "")) throw new DomainError("validation", "Type the prospect's exact name (or email) to confirm.");
    if (p.engagementStatus === "suppressed") throw new DomainError("conflict", "Suppressed contacts cannot be deleted: the suppression record must be preserved.");
    await tx.delete(discoveryFindings).where(and(eq(discoveryFindings.workspaceId, c.ws), eq(discoveryFindings.prospectId, id)));   // findings derived from this person's conversations (no cascade on this FK)
    await releaseAliases(tx, c, "prospect", id);
    await tx.delete(prospects).where(own(c, id));
    await logEvent(tx, c, { entityType: "prospect", entityId: id, companyId: p.companyId, type: "prospect.deleted", summary: "Prospect permanently deleted" });
  });
}

// qualified explicitly: this fragment is correlated inside a subquery (see companies.ts)
const suppressedSql = sql<boolean>`exists(select 1 from "suppression_list" s where s.workspace_id = "prospects"."workspace_id" and s.lifted_at is null and (s.prospect_id = "prospects"."id" or (s.kind = 'email' and s.value = "prospects"."email_normalized") or (s.kind = 'domain' and s.value in (split_part("prospects"."email_normalized", '@', 2), "companies"."domain")) or (s.kind = 'company' and s.company_id = "prospects"."company_id")))`;

function prospectWhere(c: Ctx, q: ProspectQuery): SQL {
  const w: (SQL | undefined)[] = [eq(prospects.workspaceId, c.ws), isNull(prospects.mergedIntoId)];
  if (q.archived === "active") w.push(isNull(prospects.archivedAt)); else if (q.archived === "archived") w.push(sql`${prospects.archivedAt} is not null`);
  if (q.q) { const like = `%${q.q.replace(/[%_\\]/g, "\\$&")}%`; w.push(or(ilike(prospects.displayName, like), ilike(prospects.email, like), ilike(prospects.designation, like), ilike(companies.name, like), ilike(prospects.linkedinUrl, like))); }
  if (q.company.length) w.push(inArray(prospects.companyId, q.company));
  if (q.industry.length) w.push(inArray(companies.industry, q.industry));
  if (q.businessModel.length) w.push(inArray(companies.businessModel, q.businessModel));
  if (q.size.length) w.push(inArray(companies.sizeRange, q.size));
  if (q.designation) w.push(ilike(prospects.designation, `%${q.designation.replace(/[%_\\]/g, "\\$&")}%`));
  if (q.seniority.length) w.push(inArray(prospects.seniority, q.seniority));
  if (q.geography.length) w.push(or(inArray(prospects.location, q.geography), sql`${companies.geographies} && ${arrayLit(q.geography)}`, inArray(companies.headquarters, q.geography)));
  if (q.tag.length) w.push(sql`${prospects.tags} && ${arrayLit(q.tag)}`);
  if (q.priority.length) w.push(inArray(prospects.priority, q.priority));
  if (q.research.length) w.push(inArray(prospects.researchStatus, q.research));
  if (q.engagement.length) w.push(inArray(prospects.engagementStatus, q.engagement));
  if (q.channel === "email") w.push(sql`${prospects.emailNormalized} is not null`); else if (q.channel === "linkedin") w.push(sql`${prospects.linkedinCanonical} is not null`);
  if (q.completeness.length) w.push(or(...q.completeness.map((b) => (b === "high" ? sql`${prospects.completeness} >= 75` : b === "medium" ? sql`${prospects.completeness} between 40 and 74` : sql`${prospects.completeness} < 40`))));
  if (q.campaign.length) w.push(sql`exists(select 1 from "campaign_prospects" cp where cp.prospect_id = "prospects"."id" and cp.campaign_id = any(${arrayLit(q.campaign, "uuid")}))`);
  if (q.suppressed === "yes") w.push(suppressedSql); else if (q.suppressed === "no") w.push(sql`not ${suppressedSql}`);
  return and(...w)!;
}
const PRIO = sql`case ${prospects.priority} when 'high' then 3 when 'medium' then 2 when 'low' then 1 else 0 end`;
export async function listProspects(c: Ctx, q: ProspectQuery) {
  const where = prospectWhere(c, q); const dir = q.dir === "asc" ? asc : desc;
  const orderBy = { name: dir(sql`lower(coalesce(${prospects.displayName}, ${prospects.email}, ''))`), created: dir(prospects.createdAt), updated: dir(prospects.updatedAt), completeness: dir(prospects.completeness), priority: dir(PRIO), company: dir(sql`coalesce(${companies.nameNormalized}, '')`) }[q.sort];
  const base = c.db.select({ n: sql<number>`count(*)::int` }).from(prospects).leftJoin(companies, eq(companies.id, prospects.companyId)).where(where);
  const [{ n }] = await base;
  const rows = await c.db.select({ p: prospects, companyName: companies.name, companyDomain: companies.domain, industry: companies.industry, suppressed: suppressedSql })
    .from(prospects).leftJoin(companies, eq(companies.id, prospects.companyId)).where(where).orderBy(orderBy, asc(prospects.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  return { rows: rows.map((r) => ({ ...r.p, companyName: r.companyName, companyDomain: r.companyDomain, industry: r.industry, suppressed: r.suppressed })), total: n, page: q.page, pageSize: q.pageSize, pages: Math.max(1, Math.ceil(n / q.pageSize)) };
}
export async function listProspectIds(c: Ctx, q: ProspectQuery, cap = 50_000) {
  return (await c.db.select({ id: prospects.id }).from(prospects).leftJoin(companies, eq(companies.id, prospects.companyId)).where(prospectWhere(c, q)).limit(cap)).map((r) => r.id);
}
export async function companyProspects(c: Ctx, companyId: string) {
  return c.db.select({ p: prospects, suppressed: suppressedSql }).from(prospects).leftJoin(companies, eq(companies.id, prospects.companyId)).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.companyId, companyId), isNull(prospects.mergedIntoId), isNull(prospects.archivedAt))).orderBy(asc(prospects.displayName));
}
export async function prospectFacets(c: Ctx) {
  const rowsOf = (r: unknown) => (Array.isArray(r) ? r : (r as { rows: Record<string, string>[] }).rows) as Record<string, string>[];
  const tags = rowsOf(await c.db.execute(sql`select distinct unnest(tags) as t from prospects where workspace_id = ${c.ws} and merged_into_id is null order by 1 limit 200`)).map((r) => r.t);
  const locs = rowsOf(await c.db.execute(sql`select distinct location as l from prospects where workspace_id = ${c.ws} and location is not null and merged_into_id is null order by 1 limit 200`)).map((r) => r.l);
  return { tags, locations: locs };
}
