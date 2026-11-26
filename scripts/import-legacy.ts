/** `npm run db:import-legacy [-- path/to/instructions.json]` – safe, repeatable import of Phase 1 JSON instructions. */
import { getDb } from "../src/server/db/client";
import { ensureWorkspace } from "../src/server/db/context";
import { importLegacyInstructions } from "../src/server/legacy-import";

const db = await getDb();
const ws = await ensureWorkspace(db);
const result = await importLegacyInstructions({ db, ws, actor: "cli" }, process.argv[2]);
console.log(JSON.stringify(result, null, 2));
process.exit(0);
