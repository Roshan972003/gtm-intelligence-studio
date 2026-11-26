import { and, asc, eq, sql } from "drizzle-orm";
import { companies, customFieldDefs, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { FIELD_TYPES, type FieldType } from "@/lib/crm/types";
import { slugKey } from "@/lib/crm/custom-fields";
import { DomainError } from "./errors";
import { logEvent } from "./activity";

export const listFieldDefs = (c: Ctx, entityType?: "company" | "prospect") => c.db.select().from(customFieldDefs).where(and(eq(customFieldDefs.workspaceId, c.ws), entityType ? eq(customFieldDefs.entityType, entityType) : undefined)).orderBy(asc(customFieldDefs.entityType), asc(customFieldDefs.position), asc(customFieldDefs.label));

export async function createFieldDef(c: Ctx, i: { entityType: "company" | "prospect"; label: string; fieldType: FieldType; options?: string[] }) {
  const label = i.label.trim().slice(0, 80); const key = slugKey(label);
  if (!label || !key) throw new DomainError("validation", "Give the field a name.");
  if (!FIELD_TYPES.includes(i.fieldType)) throw new DomainError("validation", "Unknown field type.");
  const options = [...new Set((i.options ?? []).map((o) => o.trim()).filter(Boolean))].slice(0, 50);
  if (["single_select", "multi_select"].includes(i.fieldType) && options.length < 1) throw new DomainError("validation", "Add at least one option for a select field.");
  const [row] = await c.db.insert(customFieldDefs).values({ workspaceId: c.ws, entityType: i.entityType, key, label, fieldType: i.fieldType, options }).onConflictDoNothing().returning();
  if (!row) throw new DomainError("duplicate", `A ${i.entityType} field named "${label}" already exists.`);
  await logEvent(c.db, c, { entityType: "workspace", type: "custom_fields.changed", summary: `Custom ${i.entityType} field created`, meta: { key } });
  return row;
}
/** Deleting a definition also removes its stored values from records (the value of a field nobody can see or validate has no use). */
export async function deleteFieldDef(c: Ctx, id: string) {
  await c.db.transaction(async (tx) => {
    const [d] = await tx.select().from(customFieldDefs).where(and(eq(customFieldDefs.workspaceId, c.ws), eq(customFieldDefs.id, id)));
    if (!d) throw new DomainError("not_found", "Field not found");
    const t = d.entityType === "company" ? companies : prospects;
    await tx.update(t).set({ custom: sql`${t.custom} - ${d.key}` }).where(eq(t.workspaceId, c.ws));
    await tx.delete(customFieldDefs).where(eq(customFieldDefs.id, id));
    await logEvent(tx, c, { entityType: "workspace", type: "custom_fields.changed", summary: `Custom ${d.entityType} field deleted`, meta: { key: d.key } });
  });
}
