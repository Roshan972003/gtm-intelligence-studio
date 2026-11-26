import { and, asc, eq } from "drizzle-orm";
import { savedViews } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "./errors";

export type ViewConfig = { params: string; columns?: string[] };
export const listViews = (c: Ctx, type: "company" | "prospect") => c.db.select().from(savedViews).where(and(eq(savedViews.workspaceId, c.ws), eq(savedViews.entityType, type))).orderBy(asc(savedViews.name));
export async function saveView(c: Ctx, type: "company" | "prospect", name: string, config: ViewConfig) {
  const n = name.trim().slice(0, 80); if (!n) throw new DomainError("validation", "Name the view.");
  const [r] = await c.db.insert(savedViews).values({ workspaceId: c.ws, entityType: type, name: n, config: { params: String(config.params).slice(0, 2000), columns: (config.columns ?? []).slice(0, 40) } }).onConflictDoNothing().returning();
  if (!r) throw new DomainError("duplicate", "A view with this name already exists.");
  return r;
}
export async function deleteView(c: Ctx, id: string) { await c.db.delete(savedViews).where(and(eq(savedViews.workspaceId, c.ws), eq(savedViews.id, id))); }
