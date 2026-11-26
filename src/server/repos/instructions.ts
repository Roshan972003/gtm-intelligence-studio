import { and, asc, desc, eq, like } from "drizzle-orm";
import { auditLogs, instructionDrafts, instructionVersions } from "@/db/schema";
import { InstructionSnapshotSchema, InstructionVersionSchema, type AuditEntry, type InstructionState, type InstructionVersion } from "@/lib/instructions/types";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";

const PREFIX = "instruction.";
const auditKey = (e: AuditEntry) => `${e.at}|${e.action}|${e.detail}`;

async function load(q: Q, ws: string, lock: boolean): Promise<InstructionState> {
  const draftQ = q.select().from(instructionDrafts).where(eq(instructionDrafts.workspaceId, ws));
  const [d] = lock ? await draftQ.for("update") : await draftQ;
  if (!d) throw new Error("Workspace has no instruction draft row");
  const vers = await q.select().from(instructionVersions).where(eq(instructionVersions.workspaceId, ws)).orderBy(asc(instructionVersions.number));
  const audit = await q.select().from(auditLogs).where(and(eq(auditLogs.workspaceId, ws), like(auditLogs.action, `${PREFIX}%`))).orderBy(desc(auditLogs.createdAt)).limit(200);
  const snapshot = InstructionSnapshotSchema.parse({ fields: d.fields, blocks: d.blocks });
  return {
    revision: d.revision, draft: snapshot, draftUpdatedAt: d.updatedAt.toISOString(),
    versions: vers.map((v) => InstructionVersionSchema.parse({ id: v.id, number: v.number, publishedAt: v.publishedAt.toISOString(), note: v.note, contentHash: v.contentHash, snapshot: v.snapshot })),
    audit: audit.reverse().map((a) => ({ at: a.createdAt.toISOString(), action: a.action.slice(PREFIX.length), detail: String((a.detail as { detail?: string } | null)?.detail ?? "") })),
  };
}

export const readState = (c: Ctx) => load(c.db, c.ws, false);

/** Transactional read-modify-write. The draft row is locked FOR UPDATE so concurrent saves serialise and revision checks stay correct. */
export function mutate<T>(c: Ctx, fn: (s: InstructionState) => { state: InstructionState; result: T } | Promise<{ state: InstructionState; result: T }>): Promise<T> {
  return c.db.transaction(async (tx) => {
    const before = await load(tx, c.ws, true);
    const { state, result } = await fn(before);
    await persist(tx, c.ws, before, state);
    return result;
  });
}

export async function persist(q: Q, ws: string, before: InstructionState, after: InstructionState) {
  if (after.revision !== before.revision || JSON.stringify(after.draft) !== JSON.stringify(before.draft)) {
    await q.update(instructionDrafts).set({ fields: after.draft.fields, blocks: after.draft.blocks, revision: after.revision, updatedAt: new Date(after.draftUpdatedAt) }).where(eq(instructionDrafts.workspaceId, ws));
  }
  const known = new Set(before.versions.map((v) => v.id));
  for (const v of after.versions.filter((x: InstructionVersion) => !known.has(x.id))) {
    await q.insert(instructionVersions).values({ id: v.id, workspaceId: ws, number: v.number, note: v.note, contentHash: v.contentHash, snapshot: v.snapshot, publishedAt: new Date(v.publishedAt) });
  }
  const seen = new Set(before.audit.map(auditKey));
  for (const e of after.audit.filter((x) => !seen.has(auditKey(x)))) {
    await q.insert(auditLogs).values({ workspaceId: ws, action: `${PREFIX}${e.action}`, entity: "instructions", detail: { detail: e.detail }, createdAt: new Date(e.at) });
  }
}
