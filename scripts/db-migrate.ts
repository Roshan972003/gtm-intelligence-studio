/** `npm run db:migrate` – applies SQL migrations to DATABASE_URL (Neon/Postgres). Local mode migrates automatically on startup. */
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { migrate } from "drizzle-orm/neon-serverless/migrator";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Local mode (PGlite) migrates automatically when the app starts.");
  const pool = new Pool({ connectionString: url });
  await migrate(drizzle(pool), { migrationsFolder: "src/db/migrations" });
  await pool.end();
  console.log("Migrations applied.");
}
main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
