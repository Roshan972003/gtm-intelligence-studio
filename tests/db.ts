import { sql } from "drizzle-orm";
import { createLocalDb, setDbForTests, type Db } from "@/server/db/client";
import { ensureWorkspace, resetContextCache, type Ctx } from "@/server/db/context";

/** One in-memory PGlite (real Postgres, real migrations) per test file. */
export async function testDb(): Promise<Db> {
  const db = await createLocalDb();
  setDbForTests(db);
  return db;
}

/** Wipe every table and return a context for a fresh default workspace. */
export async function resetDb(db: Db, slug = "default"): Promise<Ctx> {
  const res = (await db.execute(sql`select tablename from pg_tables where schemaname = 'public'`)) as unknown as { tablename: string }[] | { rows: { tablename: string }[] };
  const names = (Array.isArray(res) ? res : res.rows).map((r) => `"${r.tablename}"`).join(", ");
  await db.execute(sql.raw(`TRUNCATE TABLE ${names} RESTART IDENTITY CASCADE`));
  resetContextCache();
  return { db, ws: await ensureWorkspace(db, slug), actor: "test" };
}

/** A second, isolated workspace in the same database. */
export async function otherWorkspace(db: Db): Promise<Ctx> {
  return { db, ws: await ensureWorkspace(db, "other", "Other"), actor: "test" };
}
