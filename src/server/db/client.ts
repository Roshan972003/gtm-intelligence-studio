import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Anything that can run queries: the db itself or an open transaction. */
export type Q = Db | Tx;

export class ConfigError extends Error {}

export type DbMode = "postgres" | "local" | "memory";
export function resolveDbMode(env: NodeJS.ProcessEnv = process.env): DbMode {
  if (env.GTM_DEPLOYMENT === "production" && !env.DATABASE_URL) {
    // ADR-0006: production must never silently fall back to a local file database.
    throw new ConfigError("GTM_DEPLOYMENT=production requires DATABASE_URL. Refusing to fall back to local storage.");
  }
  if (env.DATABASE_URL) return "postgres";
  return env.GTM_DB === "memory" ? "memory" : "local";
}

const migrationsFolder = () => path.join(process.cwd(), "src", "db", "migrations");

/** Create a PGlite-backed Db (real Postgres in WASM). dir undefined = in-memory. Migrations are applied automatically. */
export async function createLocalDb(dir?: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  if (dir) mkdirSync(dir, { recursive: true }); // fresh clones have no .data folder yet
  const client = dir ? new PGlite(dir) : new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: migrationsFolder() });
  return db as unknown as Db;
}

async function createPostgresDb(url: string): Promise<Db> {
  const { Pool, neonConfig } = await import("@neondatabase/serverless");
  const { drizzle } = await import("drizzle-orm/neon-serverless");
  if (typeof WebSocket !== "undefined") neonConfig.webSocketConstructor = WebSocket as never;
  // Transactions require the pooled WebSocket driver (neon-http cannot do interactive transactions).
  const pool = new Pool({ connectionString: url }); pool.on("error", () => undefined); // an idle connection dropped by Neon must not crash or poison the process
  return drizzle(pool, { schema }) as unknown as Db;
}

type G = typeof globalThis & { __gtmDb?: Promise<Db> };

/** Singleton per process (survives Next dev HMR). In production the schema is applied with `npm run db:migrate`, never implicitly. */
export function getDb(): Promise<Db> {
  const g = globalThis as G;
  if (!g.__gtmDb) {
    g.__gtmDb = (async () => {
      const mode = resolveDbMode();
      if (mode === "postgres") return createPostgresDb(process.env.DATABASE_URL!);
      const dataDir = process.env.GTM_DATA_DIR ?? path.join(process.cwd(), ".data");
      return createLocalDb(mode === "memory" ? undefined : path.join(dataDir, "pglite"));
    })();
    g.__gtmDb.catch(() => { g.__gtmDb = undefined; });
  }
  return g.__gtmDb;
}
/** Test hook: drop the cached singleton. */
export function setDbForTests(db: Db | undefined) { (globalThis as G).__gtmDb = db ? Promise.resolve(db) : undefined; }

export { sql };
