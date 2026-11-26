import { and, eq, sql } from "drizzle-orm";
import { auditLogs } from "@/db/schema";
import type { Ctx } from "./db/context";
import { readLegacy, legacyFile } from "./legacy-json";
import { persist, readState } from "./repos/instructions";
import type { InstructionState } from "@/lib/instructions/types";

export type LegacyImportResult =
  | { status: "missing" | "already_imported" }
  | { status: "corrupt"; hash: string }
  | { status: "skipped_existing_data"; hash: string }
  | { status: "imported"; versions: number; blocks: number; hash: string };

const MARKER = "legacy.import";

/**
 * Safe, repeatable import of the Phase 1 `instructions.json` file.
 *  - idempotent: a file with the same SHA-256 is never imported twice (marker row in audit_logs)
 *  - never overwrites: if the database already holds drafts/versions the import is skipped and recorded
 *  - never deletes or edits the JSON file; it stays as a backup
 */
export async function importLegacyInstructions(c: Ctx, file = legacyFile()): Promise<LegacyImportResult> {
  const legacy = await readLegacy(file);
  if (legacy.status === "missing") return { status: "missing" };
  const mark = async (action: string, detail: Record<string, unknown>) => {
    await c.db.insert(auditLogs).values({ workspaceId: c.ws, action, entity: "instructions", detail });
  };
  const done = async (hash: string) => (await c.db.select({ n: sql<number>`count(*)::int` }).from(auditLogs).where(and(eq(auditLogs.workspaceId, c.ws), eq(auditLogs.action, MARKER), sql`${auditLogs.detail}->>'hash' = ${hash}`)))[0].n > 0;
  if (await done(legacy.hash)) return { status: "already_imported" };
  if (legacy.status === "corrupt") {
    await mark("legacy.corrupt", { hash: legacy.hash });
    return { status: "corrupt", hash: legacy.hash };
  }
  return c.db.transaction(async (tx) => {
    const current = await readState({ ...c, db: tx as never });
    const hasData = current.versions.length > 0 || current.revision > 0 || current.draft.blocks.length > 0 || Object.keys(current.draft.fields).length > 0;
    if (hasData) {
      await tx.insert(auditLogs).values({ workspaceId: c.ws, action: "legacy.skipped", entity: "instructions", detail: { hash: legacy.hash, reason: "database already contains instruction data" } });
      return { status: "skipped_existing_data" as const, hash: legacy.hash };
    }
    const s = legacy.state;
    const imported: InstructionState = { ...s, audit: [...s.audit] };
    await persist(tx, c.ws, current, imported);
    await tx.insert(auditLogs).values({ workspaceId: c.ws, action: MARKER, entity: "instructions", detail: { hash: legacy.hash, versions: s.versions.length, blocks: s.draft.blocks.length, file } });
    return { status: "imported" as const, versions: s.versions.length, blocks: s.draft.blocks.length, hash: legacy.hash };
  });
}
