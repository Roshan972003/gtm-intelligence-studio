import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { companies, prospects, suppressionList } from "@/db/schema";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";
import { emailDomain, normalizeDomain, normalizeEmail } from "@/lib/crm/normalize";
import { DomainError } from "./errors";
import { logEvent } from "./activity";
import { run } from "./util";

export type SuppressionRow = typeof suppressionList.$inferSelect;
const active = (c: Ctx) => and(eq(suppressionList.workspaceId, c.ws), isNull(suppressionList.liftedAt));

/** Active restrictions that apply to a (possible) contact. Used by eligibility, imports, quick add. */
export async function activeSuppressionsFor(q: Q, c: Ctx, t: { email?: string | null; prospectId?: string | null; companyId?: string | null; domain?: string | null }): Promise<SuppressionRow[]> {
  const email = normalizeEmail(t.email ?? null);
  const dom = t.domain ?? (email ? emailDomain(email) : null);
  const conds = [
    email ? and(eq(suppressionList.kind, "email"), eq(suppressionList.value, email)) : undefined,
    dom ? and(eq(suppressionList.kind, "domain"), eq(suppressionList.value, dom)) : undefined,
    t.prospectId ? eq(suppressionList.prospectId, t.prospectId) : undefined,
    t.companyId ? eq(suppressionList.companyId, t.companyId) : undefined,
  ].filter(Boolean);
  if (!conds.length) return [];
  return q.select().from(suppressionList).where(and(active(c), or(...(conds as never[]))));
}

export type Eligibility = { eligible: boolean; reasons: string[] };
/** The single gate future generation/sending MUST call. Suppression always wins; campaigns, merges and imports cannot change it. */
export async function contactEligibility(c: Ctx, prospectId: string, q: Q = c.db): Promise<Eligibility> {
  const [p] = await q.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, prospectId)));
  if (!p) throw new DomainError("not_found", "Prospect not found");
  const [co] = p.companyId ? await q.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, p.companyId))) : [];
  const reasons: string[] = [];
  const sups = await activeSuppressionsFor(q, c, { email: p.emailNormalized, prospectId, companyId: p.companyId, domain: p.emailNormalized ? emailDomain(p.emailNormalized) : co?.domain });
  for (const s of sups) reasons.push(`Suppressed (${s.kind}): ${s.reason}`);
  if (co?.domain) { const d = (await activeSuppressionsFor(q, c, { domain: co.domain })).filter((s) => !sups.some((x) => x.id === s.id)); for (const s of d) reasons.push(`Suppressed (domain): ${s.reason}`); }
  if (p.archivedAt) reasons.push("Record is archived");
  if (p.mergedIntoId) reasons.push("Record was merged into another prospect");
  if (!p.emailNormalized && !p.linkedinCanonical) reasons.push("No contact channel");
  return { eligible: reasons.length === 0, reasons };
}

const reasonOk = (s: string) => { const r = s.trim(); if (r.length < 3) throw new DomainError("validation", "A reason is required (at least 3 characters)."); return r.slice(0, 500); };

export async function suppressProspect(c: Ctx, prospectId: string, o: { reason: string; source?: string }, q?: Q) {
  const reason = reasonOk(o.reason);
  return run(c, q, async (tx) => {
    const [p] = await tx.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, prospectId))).for("update");
    if (!p) throw new DomainError("not_found", "Prospect not found");
    const source = o.source ?? "manual";
    await tx.insert(suppressionList).values({ workspaceId: c.ws, kind: "prospect", prospectId, reason, source, previousStatus: p.engagementStatus === "suppressed" ? null : p.engagementStatus, createdBy: c.actor }).onConflictDoNothing();
    if (p.emailNormalized) await tx.insert(suppressionList).values({ workspaceId: c.ws, kind: "email", value: p.emailNormalized, reason, source, createdBy: c.actor }).onConflictDoNothing();
    await tx.update(prospects).set({ engagementStatus: "suppressed", statusChangedAt: new Date(), statusSource: "suppression", updatedAt: new Date() }).where(eq(prospects.id, prospectId));
    await logEvent(tx, c, { entityType: "prospect", entityId: prospectId, companyId: p.companyId, type: "contact.suppressed", summary: "Contact suppressed (do not contact)", meta: { source, reasonLength: reason.length } });
  });
}

export async function suppressEmailValue(c: Ctx, email: string, o: { reason: string; source?: string }) {
  const e = normalizeEmail(email); if (!e) throw new DomainError("validation", "Invalid email address");
  const reason = reasonOk(o.reason);
  await c.db.transaction(async (tx) => {
    await tx.insert(suppressionList).values({ workspaceId: c.ws, kind: "email", value: e, reason, source: o.source ?? "manual", createdBy: c.actor }).onConflictDoNothing();
    const matches = await tx.select({ id: prospects.id, companyId: prospects.companyId }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.emailNormalized, e), isNull(prospects.mergedIntoId)));
    for (const m of matches) await suppressProspect(c, m.id, { reason, source: o.source }, tx);
    await logEvent(tx, c, { entityType: "workspace", type: "contact.suppressed", summary: "Email address added to the suppression list", meta: { kind: "email" } });
  });
}
export async function suppressDomain(c: Ctx, domainInput: string, o: { reason: string; source?: string }) {
  const d = normalizeDomain(domainInput); if (!d) throw new DomainError("validation", "Invalid domain");
  const reason = reasonOk(o.reason);
  await c.db.transaction(async (tx) => {
    await tx.insert(suppressionList).values({ workspaceId: c.ws, kind: "domain", value: d, reason, source: o.source ?? "manual", createdBy: c.actor }).onConflictDoNothing();
    await logEvent(tx, c, { entityType: "workspace", type: "contact.suppressed", summary: "Domain added to the suppression list", meta: { kind: "domain" } });
  });
}
export async function suppressCompany(c: Ctx, companyId: string, o: { reason: string; source?: string }) {
  const reason = reasonOk(o.reason);
  await c.db.transaction(async (tx) => {
    const [co] = await tx.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, companyId)));
    if (!co) throw new DomainError("not_found", "Company not found");
    await tx.insert(suppressionList).values({ workspaceId: c.ws, kind: "company", companyId, reason, source: o.source ?? "manual", createdBy: c.actor }).onConflictDoNothing();
    await logEvent(tx, c, { entityType: "company", entityId: companyId, companyId, type: "contact.suppressed", summary: "Company suppressed – no contact with anyone at this company", meta: { kind: "company" } });
  });
}

/**
 * Explicit, audited lifting. Requires a note; there is no automatic path. Lifts every active restriction tied to the prospect
 * (record + its email). Restores the previous engagement status only if nothing else still suppresses them.
 */
export async function liftProspectSuppression(c: Ctx, prospectId: string, note: string) {
  const n = reasonOk(note);
  await c.db.transaction(async (tx) => {
    const [p] = await tx.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, prospectId))).for("update");
    if (!p) throw new DomainError("not_found", "Prospect not found");
    const mine = await tx.select().from(suppressionList).where(and(active(c), or(eq(suppressionList.prospectId, prospectId), p.emailNormalized ? and(eq(suppressionList.kind, "email"), eq(suppressionList.value, p.emailNormalized)) : sql`false`)));
    if (!mine.length) throw new DomainError("not_found", "No active suppression for this prospect.");
    const prev = mine.find((m) => m.previousStatus)?.previousStatus ?? "not_contacted";
    await tx.update(suppressionList).set({ liftedAt: new Date(), liftedBy: c.actor, liftNote: n }).where(inArray(suppressionList.id, mine.map((m) => m.id)));
    const still = await activeSuppressionsFor(tx, c, { email: p.emailNormalized, prospectId, companyId: p.companyId });
    if (!still.length) await tx.update(prospects).set({ engagementStatus: prev, statusChangedAt: new Date(), statusSource: "suppression_lifted", updatedAt: new Date() }).where(eq(prospects.id, prospectId));
    await logEvent(tx, c, { entityType: "prospect", entityId: prospectId, companyId: p.companyId, type: "suppression.lifted", summary: still.length ? "Suppression lifted (other restrictions still apply)" : "Suppression lifted explicitly", meta: { restrictionsLifted: mine.length, stillRestricted: still.length } });
  });
}
export async function liftSuppressionRow(c: Ctx, id: string, note: string) {
  const n = reasonOk(note);
  await c.db.transaction(async (tx) => {
    const [row] = await tx.select().from(suppressionList).where(and(active(c), eq(suppressionList.id, id)));
    if (!row) throw new DomainError("not_found", "Suppression entry not found or already lifted.");
    if (row.prospectId) return liftProspectSuppression({ ...c, db: tx as never }, row.prospectId, n);
    await tx.update(suppressionList).set({ liftedAt: new Date(), liftedBy: c.actor, liftNote: n }).where(eq(suppressionList.id, id));
    await logEvent(tx, c, { entityType: row.companyId ? "company" : "workspace", entityId: row.companyId, companyId: row.companyId, type: "suppression.lifted", summary: `Suppression lifted (${row.kind})`, meta: { kind: row.kind } });
  });
}

export async function listSuppressions(c: Ctx, o: { includeLifted?: boolean } = {}) {
  return c.db.select({ s: suppressionList, prospectName: prospects.displayName, companyName: companies.name })
    .from(suppressionList).leftJoin(prospects, eq(prospects.id, suppressionList.prospectId)).leftJoin(companies, eq(companies.id, suppressionList.companyId))
    .where(and(eq(suppressionList.workspaceId, c.ws), o.includeLifted ? undefined : isNull(suppressionList.liftedAt))).orderBy(desc(suppressionList.createdAt)).limit(500);
}
