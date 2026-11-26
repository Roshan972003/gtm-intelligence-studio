import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { InstructionStateSchema, type InstructionState } from "@/lib/instructions/types";

/** Phase 1 stored instructions in `.data/instructions.json`. This module only READS it (for the importer); it never writes or deletes it. */
export const legacyFile = () => path.join(process.env.GTM_DATA_DIR ?? path.join(process.cwd(), ".data"), "instructions.json");

export type LegacyRead = { status: "missing" } | { status: "corrupt"; hash: string } | { status: "ok"; state: InstructionState; hash: string };

export async function readLegacy(file = legacyFile()): Promise<LegacyRead> {
  let raw: string;
  try { raw = await fs.readFile(/*turbopackIgnore: true*/ file, "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return { status: "missing" }; throw e; }
  const hash = createHash("sha256").update(raw).digest("hex");
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { status: "corrupt", hash }; }
  const parsed = InstructionStateSchema.safeParse(json);
  return parsed.success ? { status: "ok", state: parsed.data, hash } : { status: "corrupt", hash };
}
