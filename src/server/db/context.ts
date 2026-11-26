import "server-only";
import { eq } from "drizzle-orm";
import { instructionDrafts, workspaces, workspaceSettings } from "@/db/schema";
import { getDb, type Db, type Q } from "./client";
import { importLegacyInstructions } from "../legacy-import";

/** Everything a service needs. `ws` scopes EVERY query; `actor` is recorded on events. */
export type Ctx = { db: Db; ws: string; actor: string };

export async function ensureWorkspace(db: Q, slug = "default", name = "My workspace"): Promise<string> {
  await db.insert(workspaces).values({ slug, name }).onConflictDoNothing({ target: workspaces.slug });
  const [w] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, slug));
  await db.insert(workspaceSettings).values({ workspaceId: w.id }).onConflictDoNothing();
  await db.insert(instructionDrafts).values({ workspaceId: w.id }).onConflictDoNothing();
  return w.id;
}

/** Per-request context. Phase 2 is single-user/single-workspace; Phase 9 resolves ws+actor from the authenticated session. */
export function getContext(): Promise<Ctx> {
  const key = globalThis as typeof globalThis & { __gtmCtx?: Promise<Ctx>; __gtmCtxDb?: Db };
  return (async () => {
    const db = await getDb();
    if (!key.__gtmCtx || key.__gtmCtxDb !== db) {
      key.__gtmCtxDb = db;
      key.__gtmCtx = (async () => {
        const ws = await ensureWorkspace(db);
        const c = { db, ws, actor: "local-user" };
        if (!process.env.DATABASE_URL) await importLegacyInstructions(c); // local mode only; production uses the CLI
        return c;
      })();
      key.__gtmCtx.catch(() => { key.__gtmCtx = undefined; });
    }
    return key.__gtmCtx;
  })();
}

/** Test hook: forget the cached context (after truncating tables / swapping the db). */
export function resetContextCache() { (globalThis as { __gtmCtx?: unknown }).__gtmCtx = undefined; }
