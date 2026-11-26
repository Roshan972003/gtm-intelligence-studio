// Local database backup: tar.gz of the PGlite data directory (default .data). STOP THE DEV SERVER FIRST so the files are consistent.
// Usage: npm run db:backup            -> backups/gtm-<timestamp>.tar.gz
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

const dir = process.env.GTM_DATA_DIR || ".data";
if (!existsSync(dir)) { console.error(`Nothing to back up: ${dir} does not exist.`); process.exit(1); }
mkdirSync("backups", { recursive: true });
const out = path.join("backups", `gtm-${new Date().toISOString().replace(/[:.]/g, "-")}.tar.gz`);
execFileSync("tar", ["-czf", out, "-C", path.dirname(path.resolve(dir)), path.basename(dir)], { stdio: "inherit" });
console.log(`Backup written: ${out}\nKeep it somewhere safe. Restore with: npm run db:restore -- ${out}`);
