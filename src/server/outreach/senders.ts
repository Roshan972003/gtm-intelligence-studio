import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { senderProfiles } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { logEvent } from "../services/activity";
import type { SenderView } from "@/lib/outreach/checks";

export type SenderRow = typeof senderProfiles.$inferSelect;
const lines = (s: string | string[] | undefined) => (Array.isArray(s) ? s : (s ?? "").split("\n")).map((x) => x.trim()).filter(Boolean).slice(0, 20);
const Input = z.object({
  label: z.string().trim().min(1, "Give the profile a label").max(80), name: z.string().trim().max(120).default(""), email: z.string().trim().max(320).nullish(), designation: z.string().trim().max(160).nullish(), organisation: z.string().trim().max(160).nullish(), affiliation: z.string().trim().max(200).nullish(),
  intro: z.string().trim().max(1000).nullish(), signature: z.string().trim().max(800).nullish(), contactDetails: z.string().trim().max(400).nullish(), profileLinks: z.union([z.string(), z.array(z.string())]).optional(), approvedClaims: z.union([z.string(), z.array(z.string())]).optional(), isDefault: z.boolean().optional(),
});

export const listSenders = (c: Ctx, o: { includeArchived?: boolean } = {}) => c.db.select().from(senderProfiles).where(and(eq(senderProfiles.workspaceId, c.ws), o.includeArchived ? undefined : isNull(senderProfiles.archivedAt))).orderBy(desc(senderProfiles.isDefault), asc(senderProfiles.createdAt));
export async function getSender(c: Ctx, id: string): Promise<SenderRow> { const [s] = await c.db.select().from(senderProfiles).where(and(eq(senderProfiles.workspaceId, c.ws), eq(senderProfiles.id, id))); if (!s) throw new DomainError("not_found", "Sender profile not found"); return s; }

/** Only what the user explicitly configured. Nothing is inferred from other project data. */
export async function saveSender(c: Ctx, raw: unknown, id?: string): Promise<SenderRow> {
  const r = Input.safeParse(raw); if (!r.success) throw new DomainError("validation", r.error.issues[0]?.message ?? "Invalid sender profile");
  const d = r.data; const vals = { label: d.label, name: d.name, email: d.email || null, designation: d.designation || null, organisation: d.organisation || null, affiliation: d.affiliation || null, intro: d.intro || null, signature: d.signature || null, contactDetails: d.contactDetails || null, profileLinks: lines(d.profileLinks), approvedClaims: lines(d.approvedClaims) };
  return c.db.transaction(async (tx) => {
    const existing = await tx.select({ id: senderProfiles.id }).from(senderProfiles).where(and(eq(senderProfiles.workspaceId, c.ws), isNull(senderProfiles.archivedAt)));
    const makeDefault = d.isDefault ?? (existing.length === 0 && !id);
    if (makeDefault) await tx.update(senderProfiles).set({ isDefault: false }).where(eq(senderProfiles.workspaceId, c.ws));
    let row: SenderRow;
    if (id) { [row] = await tx.update(senderProfiles).set({ ...vals, ...(d.isDefault === undefined ? {} : { isDefault: d.isDefault }), updatedAt: new Date() }).where(and(eq(senderProfiles.workspaceId, c.ws), eq(senderProfiles.id, id))).returning(); if (!row) throw new DomainError("not_found", "Sender profile not found"); }
    else [row] = await tx.insert(senderProfiles).values({ workspaceId: c.ws, ...vals, isDefault: makeDefault }).returning();
    await logEvent(tx, c, { entityType: "workspace", entityId: null, type: "sender.saved", summary: id ? "Sender profile updated" : "Sender profile added", meta: { senderId: row.id } });
    return row;
  });
}
export async function archiveSender(c: Ctx, id: string) { await getSender(c, id); await c.db.update(senderProfiles).set({ archivedAt: new Date(), isDefault: false }).where(and(eq(senderProfiles.workspaceId, c.ws), eq(senderProfiles.id, id))); }
export async function defaultSender(c: Ctx): Promise<SenderRow | null> { return (await listSenders(c))[0] ?? null; }

/** Signature block from the profile. An unconfigured sender yields a VISIBLE placeholder – never an invented name. */
export function signatureFor(s: SenderRow | null): { text: string; complete: boolean } {
  if (!s || !s.name.trim()) return { text: "[Sender name not configured]", complete: false };
  const text = s.signature?.trim() || [s.name, [s.designation, s.organisation].filter(Boolean).join(", "), s.contactDetails].filter((x) => x && String(x).trim()).join("\n");
  return { text, complete: true };
}
export const senderView = (s: SenderRow | null): SenderView => (s ? { name: s.name, designation: s.designation, organisation: s.organisation, affiliation: s.affiliation, intro: s.intro, approvedClaims: s.approvedClaims, complete: !!s.name.trim() } : null);
