import { and, eq, inArray } from "drizzle-orm";
import { identityAliases } from "@/db/schema";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";
import { DomainError } from "./errors";

export type AliasKind = "domain" | "email" | "linkedin";
export type Alias = { kind: AliasKind; value: string };
type EntityType = "company" | "prospect";

export async function findByAlias(q: Q, c: Ctx, entityType: EntityType, kind: AliasKind, value: string): Promise<string | null> {
  const [r] = await q.select({ id: identityAliases.entityId }).from(identityAliases).where(and(eq(identityAliases.workspaceId, c.ws), eq(identityAliases.entityType, entityType), eq(identityAliases.kind, kind), eq(identityAliases.value, value)));
  return r?.id ?? null;
}

/**
 * Atomically claim definitive identities for an entity. Uses INSERT … ON CONFLICT DO NOTHING against the UNIQUE index, so two
 * concurrent transactions can never both own the same domain/email/linkedin, and the surrounding transaction is NOT aborted.
 * If an identity already belongs to a different entity, throws DomainError("duplicate") carrying that entity's id.
 */
export async function claimAliases(q: Q, c: Ctx, entityType: EntityType, entityId: string, aliases: Alias[]) {
  for (const a of aliases) {
    const inserted = await q.insert(identityAliases).values({ workspaceId: c.ws, entityType, kind: a.kind, value: a.value, entityId }).onConflictDoNothing().returning({ id: identityAliases.id });
    if (inserted.length === 0) {
      const owner = await findByAlias(q, c, entityType, a.kind, a.value);
      if (owner && owner !== entityId) throw new DomainError("duplicate", `A ${entityType} with this ${a.kind} already exists.`, { existingId: owner, existingType: entityType });
    }
  }
}

export async function releaseAliases(q: Q, c: Ctx, entityType: EntityType, entityId: string, kinds?: AliasKind[]) {
  const cond = [eq(identityAliases.workspaceId, c.ws), eq(identityAliases.entityType, entityType), eq(identityAliases.entityId, entityId)];
  if (kinds) cond.push(inArray(identityAliases.kind, kinds));
  await q.delete(identityAliases).where(and(...cond));
}

/** Re-point every alias of `from` to `to` (used by merges) so old identifiers keep resolving to the survivor. */
export async function transferAliases(q: Q, c: Ctx, entityType: EntityType, from: string, to: string) {
  await q.update(identityAliases).set({ entityId: to }).where(and(eq(identityAliases.workspaceId, c.ws), eq(identityAliases.entityType, entityType), eq(identityAliases.entityId, from)));
}
