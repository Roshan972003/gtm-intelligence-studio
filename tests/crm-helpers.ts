import { resetDb, testDb } from "./db";
import type { Db } from "@/server/db/client";

/** `ctxOf()` creates the per-file database; `ctxOf(db)` wipes it and returns a fresh context. */
export async function ctxOf(db?: Db) {
  const d = db ?? (await testDb());
  return { db: d, c: await resetDb(d) };
}
