import { and, eq } from "drizzle-orm";
import { fieldFacts } from "@/db/schema";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";
import type { Origin } from "@/lib/crm/types";

type EntityType = "company" | "prospect";
export type FactInput = {
  field: string; value: unknown; origin: Origin; stance?: "supports" | "contradicts";
  sourceUrl?: string | null; sourceNote?: string | null; evidenceExcerpt?: string | null; confidence?: "unknown" | "low" | "medium" | "high";
};
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Add a fact for a field. Rules (spec §16):
 *  - a fact is never marked verified here; `verification` starts "unverified"
 *  - history is kept: a changed value from the same origin supersedes (is_current=false), it is not deleted
 *  - if a VERIFIED current fact with a different value exists, the new fact is stored as a contradicting, non-current fact
 *    for human review and NEVER replaces the verified one (this is what future research agents must use)
 */
export async function addFact(q: Q, c: Ctx, entityType: EntityType, entityId: string, f: FactInput, mode: "user" | "research" = "user"): Promise<{ conflict: boolean; factId: string }> {
  const current = await q.select().from(fieldFacts).where(and(eq(fieldFacts.workspaceId, c.ws), eq(fieldFacts.entityType, entityType), eq(fieldFacts.entityId, entityId), eq(fieldFacts.field, f.field), eq(fieldFacts.isCurrent, true)));
  const verified = current.find((x) => x.verification === "verified" && !same(x.value, f.value));
  const base = { workspaceId: c.ws, entityType, entityId, field: f.field, value: f.value ?? null, origin: f.origin, sourceUrl: f.sourceUrl ?? null, sourceNote: f.sourceNote ?? null, evidenceExcerpt: f.evidenceExcerpt ?? null, confidence: f.confidence ?? "unknown" };
  // research writes never supersede ANY existing current fact with a different value (user-provided, imported or verified): the newcomer is kept as contradicting evidence for review
  const differing = mode === "research" ? current.find((x) => x.stance === "supports" && !same(x.value, f.value)) : undefined;
  if (verified || differing) {
    const [r] = await q.insert(fieldFacts).values({ ...base, stance: "contradicts", isCurrent: false }).returning({ id: fieldFacts.id });
    return { conflict: true, factId: r.id };
  }
  if (current.some((x) => same(x.value, f.value) && x.origin === f.origin && x.stance === (f.stance ?? "supports"))) return { conflict: false, factId: current[0].id };
  for (const x of current.filter((y) => y.stance === "supports" && (f.stance ?? "supports") === "supports" && !same(y.value, f.value))) await q.update(fieldFacts).set({ isCurrent: false, updatedAt: new Date() }).where(eq(fieldFacts.id, x.id));
  const [r] = await q.insert(fieldFacts).values({ ...base, stance: f.stance ?? "supports" }).returning({ id: fieldFacts.id });
  return { conflict: false, factId: r.id };
}

export async function recordFacts(q: Q, c: Ctx, entityType: EntityType, entityId: string, values: Record<string, unknown>, origin: Origin, sourceNote?: string) {
  for (const [field, value] of Object.entries(values)) {
    if (value === undefined || value === null || (Array.isArray(value) && !value.length) || value === "") continue;
    await addFact(q, c, entityType, entityId, { field, value, origin, sourceNote: sourceNote ?? null });
  }
}

export async function setVerification(c: Ctx, factId: string, verification: "unverified" | "verified" | "disputed") {
  await c.db.update(fieldFacts).set({ verification, updatedAt: new Date() }).where(and(eq(fieldFacts.workspaceId, c.ws), eq(fieldFacts.id, factId)));
}

export type FieldInfo = { origin: Origin; verification: string; sourceNote: string | null; sourceUrl: string | null; updatedAt: Date; conflicts: number };
/** field → provenance of its current fact (+ number of contradicting facts awaiting review). */
export async function getFieldInfo(c: Ctx, entityType: EntityType, entityId: string): Promise<Record<string, FieldInfo>> {
  const rows = await c.db.select().from(fieldFacts).where(and(eq(fieldFacts.workspaceId, c.ws), eq(fieldFacts.entityType, entityType), eq(fieldFacts.entityId, entityId)));
  const out: Record<string, FieldInfo> = {};
  for (const r of rows) {
    const cur = out[r.field] ?? { origin: "unknown" as Origin, verification: "unverified", sourceNote: null, sourceUrl: null, updatedAt: new Date(0), conflicts: 0 };
    if (r.stance === "contradicts" && !r.isCurrent) cur.conflicts++;
    else if (r.isCurrent && r.updatedAt >= cur.updatedAt) Object.assign(cur, { origin: r.origin as Origin, verification: r.verification, sourceNote: r.sourceNote, sourceUrl: r.sourceUrl, updatedAt: r.updatedAt });
    out[r.field] = cur;
  }
  return out;
}
export const listFacts = (c: Ctx, entityType: EntityType, entityId: string) => c.db.select().from(fieldFacts).where(and(eq(fieldFacts.workspaceId, c.ws), eq(fieldFacts.entityType, entityType), eq(fieldFacts.entityId, entityId)));
