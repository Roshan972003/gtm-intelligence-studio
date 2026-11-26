// Restore a backup made by db:backup. The current data directory is MOVED aside (never deleted) to <dir>.before-restore-<timestamp>. STOP THE DEV SERVER FIRST.
// Usage: npm run db:restore -- backups/gtm-<timestamp>.tar.gz
import { execFileSync } from "node:child_process";
import { existsSync, renameSync } from "node:fs";
import path from "node:path";

const file = process.argv[2]; const dir = process.env.GTM_DATA_DIR || ".data";
if (!file || !existsSync(file)) { console.error("Usage: npm run db:restore -- <backup.tar.gz>"); process.exit(1); }
const parent = path.dirname(path.resolve(dir)); const name = path.basename(dir);
if (existsSync(dir)) { const aside = `${dir}.before-restore-${Date.now()}`; renameSync(dir, aside); console.log(`Existing data moved to ${aside}`); }
execFileSync("tar", ["-xzf", file, "-C", parent], { stdio: "inherit" });
if (!existsSync(path.join(parent, name))) { console.error(`The archive did not contain a "${name}" folder.`); process.exit(1); }
console.log(`Restored into ${dir}. Start the app and check your data.`);
