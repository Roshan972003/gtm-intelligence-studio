import { and, eq, inArray } from "drizzle-orm";
import { companies, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { normalizeTags } from "@/lib/crm/normalize";
import { logEvent } from "./activity";

type T = "company" | "prospect";
/** Bulk add/remove tags on records of one type. Tag values are never written to the activity log (counts only). */
export async function bulkTags(c: Ctx, type: T, ids: string[], o: { add?: string[]; remove?: string[] }) {
  const add = normalizeTags(o.add ?? []); const remove = new Set((o.remove ?? []).map((t) => t.toLowerCase()));
  if (!ids.length || (!add.length && !remove.size)) return 0;
  const table = type === "company" ? companies : prospects;
  return c.db.transaction(async (tx) => {
    const rows = await tx.select({ id: table.id, tags: table.tags }).from(table).where(and(eq(table.workspaceId, c.ws), inArray(table.id, ids)));
    let n = 0;
    for (const r of rows) {
      const next = normalizeTags([...r.tags.filter((t) => !remove.has(t.toLowerCase())), ...add]);
      if (JSON.stringify(next) === JSON.stringify(r.tags)) continue;
      await tx.update(table).set({ tags: next, updatedAt: new Date() }).where(eq(table.id, r.id)); n++;
      await logEvent(tx, c, { entityType: type, entityId: r.id, companyId: type === "company" ? r.id : null, type: "tags.changed", summary: "Tags changed", meta: { added: add.length, removed: remove.size } });
    }
    return n;
  });
}
