import { and, eq, isNull } from "drizzle-orm";
import { companies, duplicateDismissals, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { normalizeName, similarity } from "@/lib/crm/normalize";

export type DupPair = { a: { id: string; name: string; sub: string | null }; b: { id: string; name: string; sub: string | null }; score: number; reasons: string[] };
const pairKey = (x: string, y: string) => (x < y ? [x, y] : [y, x]) as [string, string];

/** Review candidates only. Nothing here merges anything; identical definitive identities cannot exist (unique aliases). */
export async function findPotentialDuplicates(c: Ctx, type: "company" | "prospect", limit = 100): Promise<DupPair[]> {
  const dismissed = new Set((await c.db.select().from(duplicateDismissals).where(and(eq(duplicateDismissals.workspaceId, c.ws), eq(duplicateDismissals.entityType, type)))).map((d) => pairKey(d.aId, d.bId).join("|")));
  const out: DupPair[] = [];
  if (type === "company") {
    const rows = await c.db.select({ id: companies.id, name: companies.name, nn: companies.nameNormalized, domain: companies.domain }).from(companies).where(and(eq(companies.workspaceId, c.ws), isNull(companies.mergedIntoId), isNull(companies.archivedAt))).limit(5000);
    const buckets = new Map<string, typeof rows>();
    for (const r of rows) { const k = r.nn.slice(0, 3); buckets.set(k, [...(buckets.get(k) ?? []), r]); }
    for (const list of buckets.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const x = list[i], y = list[j]; const s = x.nn === y.nn ? 1 : similarity(x.nn, y.nn);
      if (s >= 0.88 && !dismissed.has(pairKey(x.id, y.id).join("|"))) out.push({ a: { id: x.id, name: x.name, sub: x.domain }, b: { id: y.id, name: y.name, sub: y.domain }, score: Math.round(s * 100) / 100, reasons: [x.nn === y.nn ? "Same normalised name" : "Very similar name", x.domain && y.domain ? "Different domains" : "Domain missing on one record"] });
    }
  } else {
    const rows = await c.db.select({ id: prospects.id, name: prospects.displayName, email: prospects.email, designation: prospects.designation, companyId: prospects.companyId }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), isNull(prospects.mergedIntoId), isNull(prospects.archivedAt))).limit(5000);
    const byCo = new Map<string, typeof rows>();
    for (const r of rows) { if (!r.name) continue; const k = r.companyId ?? `n:${normalizeName(r.name).split(" ").slice(-1)[0]}`; byCo.set(k, [...(byCo.get(k) ?? []), r]); }
    for (const [k, list] of byCo) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const x = list[i], y = list[j]; const s = similarity(x.name!, y.name!);
      if (s >= 0.88 && !dismissed.has(pairKey(x.id, y.id).join("|"))) out.push({ a: { id: x.id, name: x.name!, sub: x.designation ?? x.email }, b: { id: y.id, name: y.name!, sub: y.designation ?? y.email }, score: Math.round(s * 100) / 100, reasons: [k.startsWith("n:") ? "Same name, different/no company" : "Same company, similar name", "Different email/LinkedIn identities – NOT auto-merged"] });
    }
  }
  return out.sort((p, q) => q.score - p.score).slice(0, limit);
}
export async function dismissDuplicate(c: Ctx, type: "company" | "prospect", x: string, y: string) {
  const [a, b] = pairKey(x, y);
  await c.db.insert(duplicateDismissals).values({ workspaceId: c.ws, entityType: type, aId: a, bId: b }).onConflictDoNothing();
}
