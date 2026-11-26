import { and, asc, eq, inArray } from "drizzle-orm";
import { campaignCompanies, campaignProspects, campaigns, companies, entityInstructions, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { CATEGORIES, type InstructionBlock, type ResolutionContext, type Scope } from "@/lib/instructions/types";
import { resolveInstructions, buildInstructionRef, type ExtraBlock, type Resolution } from "@/lib/instructions/resolve";
import { emptySnapshot, latestVersion } from "@/lib/instructions/state";
import { readState } from "../repos/instructions";
import { DomainError } from "./errors";
import { logEvent } from "./activity";
import { z } from "zod";

export type EntityKind = "campaign" | "company" | "prospect";
export type EntityInstruction = typeof entityInstructions.$inferSelect;
const Input = z.object({ title: z.string().trim().min(1, "Title is required").max(200), description: z.string().trim().min(1, "Describe the instruction").max(8000), category: z.enum(CATEGORIES).default("other"), priority: z.number().int().min(1).max(5).default(3), enabled: z.boolean().default(true), classification: z.enum(["mandatory", "preferred"]).default("preferred") });

async function assertEntity(c: Ctx, kind: EntityKind, id: string) {
  const t = kind === "campaign" ? campaigns : kind === "company" ? companies : prospects;
  const [r] = await c.db.select({ id: t.id }).from(t).where(and(eq(t.workspaceId, c.ws), eq(t.id, id)));
  if (!r) throw new DomainError("not_found", `${kind} not found`);
}
export const listEntityInstructions = (c: Ctx, kind: EntityKind, id: string) => c.db.select().from(entityInstructions).where(and(eq(entityInstructions.workspaceId, c.ws), eq(entityInstructions.entityType, kind), eq(entityInstructions.entityId, id))).orderBy(asc(entityInstructions.position), asc(entityInstructions.createdAt));

/** Writes ONLY entity_instructions. The global (versioned) configuration is never touched. */
export async function saveEntityInstruction(c: Ctx, kind: EntityKind, entityId: string, raw: unknown, instructionId?: string) {
  const r = Input.safeParse(raw);
  if (!r.success) throw new DomainError("validation", r.error.issues[0]?.message ?? "Invalid instruction", { fieldErrors: Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])) });
  await assertEntity(c, kind, entityId);
  return c.db.transaction(async (tx) => {
    let row: EntityInstruction;
    if (instructionId) {
      [row] = await tx.update(entityInstructions).set({ ...r.data, updatedAt: new Date() }).where(and(eq(entityInstructions.workspaceId, c.ws), eq(entityInstructions.id, instructionId), eq(entityInstructions.entityType, kind), eq(entityInstructions.entityId, entityId))).returning();
      if (!row) throw new DomainError("not_found", "Instruction not found");
    } else {
      const n = (await tx.select({ id: entityInstructions.id }).from(entityInstructions).where(and(eq(entityInstructions.workspaceId, c.ws), eq(entityInstructions.entityType, kind), eq(entityInstructions.entityId, entityId)))).length;
      [row] = await tx.insert(entityInstructions).values({ workspaceId: c.ws, entityType: kind, entityId, position: n, ...r.data }).returning();
    }
    await logEvent(tx, c, { entityType: kind, entityId, companyId: kind === "company" ? entityId : null, type: "instructions.changed", summary: instructionId ? "Instruction updated" : "Instruction added", meta: { instructionId: row.id, classification: row.classification } });
    return row;
  });
}
export async function deleteEntityInstruction(c: Ctx, kind: EntityKind, entityId: string, instructionId: string) {
  await c.db.transaction(async (tx) => {
    const d = await tx.delete(entityInstructions).where(and(eq(entityInstructions.workspaceId, c.ws), eq(entityInstructions.id, instructionId), eq(entityInstructions.entityType, kind), eq(entityInstructions.entityId, entityId))).returning({ id: entityInstructions.id });
    if (!d.length) throw new DomainError("not_found", "Instruction not found");
    await logEvent(tx, c, { entityType: kind, entityId, companyId: kind === "company" ? entityId : null, type: "instructions.changed", summary: "Instruction deleted" });
  });
}

const toBlock = (e: EntityInstruction, scope: Scope): InstructionBlock => ({ id: `ei:${e.id}`, title: e.title, description: e.description, category: e.category as never, scope, scopeTarget: e.entityId, priority: e.priority, enabled: e.enabled, classification: e.classification as never, createdAt: e.createdAt.toISOString(), updatedAt: e.updatedAt.toISOString() });

export type Effective = {
  resolution: Resolution;
  /** the published global version this was resolved against; null = nothing published, so only entity instructions apply */
  published: { id: string; number: number; contentHash: string; publishedAt: string } | null;
  context: ResolutionContext;
  /** ready to be stored with a generated message (null when no version is published) */
  ref: ReturnType<typeof buildInstructionRef> | null;
  inherited: { campaigns: { id: string; name: string }[]; company: { id: string; name: string } | null };
};

/**
 * Deterministic resolution for a real context. Layers: system rules → PUBLISHED global instructions (+ structured fields) → channel scopes →
 * campaign(s) the prospect/company belongs to → company → prospect. Prospects inherit their company's instructions and campaigns.
 * Entity instructions are looked up by id, so company A's instructions can never leak into company B.
 */
export async function resolveEffective(c: Ctx, o: { companyId?: string | null; prospectId?: string | null; campaignId?: string | null; scopes: Scope[]; /** extra one-off blocks (e.g. temporary generation instructions) – never persisted */ extraBlocks?: ExtraBlock[]; /** EXPLICIT draft-testing: resolve against the unpublished draft instead of the published version. Result has `published: null`. */ useDraft?: boolean }): Promise<Effective> {
  let companyId = o.companyId ?? null; const campaignIds = new Set<string>(o.campaignId ? [o.campaignId] : []);
  if (o.prospectId) {
    const [p] = await c.db.select({ companyId: prospects.companyId }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, o.prospectId)));
    if (!p) throw new DomainError("not_found", "Prospect not found");
    companyId = p.companyId ?? companyId;
    for (const r of await c.db.select({ id: campaignProspects.campaignId }).from(campaignProspects).where(and(eq(campaignProspects.workspaceId, c.ws), eq(campaignProspects.prospectId, o.prospectId)))) campaignIds.add(r.id);
  }
  if (companyId) for (const r of await c.db.select({ id: campaignCompanies.campaignId }).from(campaignCompanies).where(and(eq(campaignCompanies.workspaceId, c.ws), eq(campaignCompanies.companyId, companyId)))) campaignIds.add(r.id);

  const camps = campaignIds.size ? await c.db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(and(eq(campaigns.workspaceId, c.ws), inArray(campaigns.id, [...campaignIds]))) : [];
  const co = companyId ? (await c.db.select({ id: companies.id, name: companies.name }).from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, companyId))))[0] ?? null : null;
  const [pr] = o.prospectId ? await c.db.select({ id: prospects.id, name: prospects.displayName }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, o.prospectId))) : [];

  const extra: ExtraBlock[] = [];
  const load = async (kind: EntityKind, ids: string[], scope: Scope, label: (id: string) => string) => {
    if (!ids.length) return;
    for (const e of await c.db.select().from(entityInstructions).where(and(eq(entityInstructions.workspaceId, c.ws), eq(entityInstructions.entityType, kind), inArray(entityInstructions.entityId, ids))).orderBy(asc(entityInstructions.position))) extra.push({ block: toBlock(e, scope), origin: label(e.entityId) });
  };
  await load("campaign", camps.map((x) => x.id), "campaign", (id) => `campaign: ${camps.find((x) => x.id === id)?.name}`);
  if (co) await load("company", [co.id], "company", () => `company: ${co.name}`);
  if (pr) await load("prospect", [pr.id], "prospect", () => `prospect: ${pr.name ?? "this prospect"}`);

  const state = await readState(c);
  const v = o.useDraft ? undefined : latestVersion(state);
  extra.push(...(o.extraBlocks ?? []));
  const ctx: ResolutionContext = { scopes: o.scopes, campaignIds: camps.map((x) => x.id), companyId: co?.id, prospectId: pr?.id };
  const resolution = resolveInstructions(o.useDraft ? state.draft : v?.snapshot ?? emptySnapshot(), ctx, extra);
  return { resolution, published: v ? { id: v.id, number: v.number, contentHash: v.contentHash, publishedAt: v.publishedAt } : null, context: ctx, ref: v ? buildInstructionRef(v, resolution) : null, inherited: { campaigns: camps, company: co } };
}
