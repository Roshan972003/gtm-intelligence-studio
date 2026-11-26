import { and, eq, ne } from "drizzle-orm";
import { fieldFacts, researchFindings } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { logEvent } from "../services/activity";
import { setVerification } from "../services/provenance";

const own = (c: Ctx, id: string) => and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.id, id));
export async function getFinding(c: Ctx, id: string) { const [f] = await c.db.select().from(researchFindings).where(own(c, id)); if (!f) throw new DomainError("not_found", "Finding not found"); return f; }

async function mirror(c: Ctx, f: Awaited<ReturnType<typeof getFinding>>, v: "verified" | "unverified" | "disputed") {
  if (!f.field) return;
  const entityType = f.scope === "prospect" ? "prospect" : "company"; const entityId = f.scope === "prospect" ? f.prospectId : f.companyId; if (!entityId) return;
  const facts = await c.db.select().from(fieldFacts).where(and(eq(fieldFacts.workspaceId, c.ws), eq(fieldFacts.entityType, entityType), eq(fieldFacts.entityId, entityId), eq(fieldFacts.field, f.field)));
  for (const x of facts) if (JSON.stringify(x.value) === JSON.stringify(f.claim)) await setVerification(c, x.id, v);
}

/** A person (never the AI) marks a source-backed finding as independently verified. Records who and when. Rejected-by-verification claims cannot be verified. */
export async function verifyFinding(c: Ctx, id: string) {
  const f = await getFinding(c, id);
  if (f.status === "rejected") throw new DomainError("conflict", "This claim was rejected by automated verification (excerpt not supported). Re-extract or add evidence instead of verifying it.");
  await c.db.transaction(async (tx) => {
    await tx.update(researchFindings).set({ verification: "verified", verifiedBy: c.actor, verifiedAt: new Date(), updatedAt: new Date() }).where(own(c, id));
    await logEvent(tx, c, { entityType: "company", entityId: f.companyId, companyId: f.companyId, type: "finding.verified", summary: "Research finding verified by a person", meta: { findingId: id, category: f.category, simulated: f.simulated } });
  });
  await mirror(c, f, "verified");
}
/** Rejected findings disappear from intelligence, analyses and personalisation but are retained (with who/when) for audit. */
export async function rejectFinding(c: Ctx, id: string, reason?: string) {
  const f = await getFinding(c, id);
  await c.db.transaction(async (tx) => {
    await tx.update(researchFindings).set({ verification: "rejected", verifiedBy: c.actor, verifiedAt: new Date(), reasons: [...((f.reasons as string[]) ?? []), `manually_rejected${reason ? `: ${reason.slice(0, 160)}` : ""}`], preferred: false, updatedAt: new Date() }).where(own(c, id));
    await logEvent(tx, c, { entityType: "company", entityId: f.companyId, companyId: f.companyId, type: "finding.rejected", summary: "Research finding rejected by a person", meta: { findingId: id, category: f.category } });
  });
  await mirror(c, f, "disputed");
}
export async function restoreFinding(c: Ctx, id: string) {
  const f = await getFinding(c, id);
  await c.db.transaction(async (tx) => {
    await tx.update(researchFindings).set({ verification: "unverified", verifiedBy: null, verifiedAt: null, updatedAt: new Date() }).where(own(c, id));
    await logEvent(tx, c, { entityType: "company", entityId: f.companyId, companyId: f.companyId, type: "finding.restored", summary: "Finding returned to unverified", meta: { findingId: id } });
  });
}

/** Pick the preferred claim in a conflict group. Contradicting findings stay visible; nothing is deleted. */
export async function resolveFindingConflict(c: Ctx, id: string) {
  const f = await getFinding(c, id);
  if (!f.conflictGroup) throw new DomainError("validation", "This finding is not part of a conflict.");
  await c.db.transaction(async (tx) => {
    await tx.update(researchFindings).set({ preferred: false, updatedAt: new Date() }).where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, f.companyId), eq(researchFindings.conflictGroup, f.conflictGroup!), ne(researchFindings.id, id)));
    await tx.update(researchFindings).set({ preferred: true, updatedAt: new Date() }).where(own(c, id));
    await logEvent(tx, c, { entityType: "company", entityId: f.companyId, companyId: f.companyId, type: "conflict.resolved", summary: "Preferred value chosen between conflicting findings (others kept)", meta: { findingId: id, group: f.conflictGroup } });
  });
}

/** Provenance-store conflicts (e.g. a research value that contradicts what you entered): choose which fact is current; the others are retained as non-current evidence. */
export async function resolveFactConflict(c: Ctx, factId: string) {
  const [f] = await c.db.select().from(fieldFacts).where(and(eq(fieldFacts.workspaceId, c.ws), eq(fieldFacts.id, factId)));
  if (!f) throw new DomainError("not_found", "Fact not found");
  await c.db.transaction(async (tx) => {
    await tx.update(fieldFacts).set({ isCurrent: false, updatedAt: new Date() }).where(and(eq(fieldFacts.workspaceId, c.ws), eq(fieldFacts.entityType, f.entityType), eq(fieldFacts.entityId, f.entityId), eq(fieldFacts.field, f.field), ne(fieldFacts.id, factId)));
    await tx.update(fieldFacts).set({ isCurrent: true, stance: "supports", updatedAt: new Date() }).where(eq(fieldFacts.id, factId));
    await logEvent(tx, c, { entityType: f.entityType as "company" | "prospect", entityId: f.entityId, companyId: f.entityType === "company" ? f.entityId : null, type: "conflict.resolved", summary: "Preferred fact chosen (other evidence retained)", meta: { factId, field: f.field } });
  });
}
