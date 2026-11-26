/** `npm run db:import-legacy [-- path/to/instructions.json]` – safe, repeatable import of Phase 1 JSON instructions. Stop the dev server first (PGlite allows one process). */
import { getDb } from "../src/server/db/client";
import { ensureWorkspace } from "../src/server/db/context";
import { importLegacyInstructions } from "../src/server/legacy-import";

async function main() {
  const db = await getDb();
  const ws = await ensureWorkspace(db);
  console.log(JSON.stringify(await importLegacyInstructions({ db, ws, actor: "cli" }, process.argv[2]), null, 2));
}
main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
