import { eq } from "drizzle-orm";
import { z } from "zod";
import { workspaceSettings } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DEFAULT_GENERIC_PHRASES } from "@/lib/outreach/checks";
import { DEFAULT_WEIGHTS } from "@/lib/outreach/score";

/** Outreach settings (workspace_settings.extra.outreach). Conservative defaults; every limit is user-adjustable and bounded. */
export const OutreachSettingsSchema = z.object({
  variations: z.number().int().min(1).max(6).default(3),
  qualityThreshold: z.number().int().min(50).max(100).default(90),
  /** hard ceiling on AI calls for one standard package (generate + critique + optional refine + optional re-evaluate) */
  maxAiCallsPerPackage: z.number().int().min(2).max(8).default(4),
  autoRefine: z.boolean().default(true),
  maxRefineRounds: z.number().int().min(0).max(2).default(1),
  linkedinConnectionChars: z.number().int().min(50).max(1000).default(300),
  linkedinMessageChars: z.number().int().min(100).max(8000).default(1000),
  maxEmailWords: z.number().int().min(40).max(400).default(140),
  /** contact policy: at most this many emails per person in total (first + follow-ups), at least this many days apart */
  maxSendsPerContact: z.number().int().min(1).max(5).default(2),
  minDaysBetweenSends: z.number().int().min(0).max(30).default(5),
  minEmailWords: z.number().int().min(5).max(100).default(25),
  batchLimit: z.number().int().min(1).max(50).default(10),
  maxOutputTokens: z.number().int().min(1000).max(32_000).default(10_000),
  aiTimeoutMs: z.number().int().min(10_000).max(240_000).default(90_000),
  allowPurchaseIntentQuestions: z.boolean().default(false),
  genericPhrases: z.array(z.string().trim().min(2).max(120)).max(60).default(DEFAULT_GENERIC_PHRASES),
  weights: z.object({ factual: z.number().min(0).max(40).default(20), relevance: z.number().min(0).max(40).default(20), tone: z.number().min(0).max(40).default(15), ease: z.number().min(0).max(40).default(15), discovery: z.number().min(0).max(40).default(15), clarity: z.number().min(0).max(40).default(10), subject: z.number().min(0).max(40).default(5) }).default(DEFAULT_WEIGHTS),
});
export type OutreachSettings = z.infer<typeof OutreachSettingsSchema>;
export const DEFAULT_OUTREACH_SETTINGS: OutreachSettings = OutreachSettingsSchema.parse({});

export async function getOutreachSettings(c: Ctx): Promise<OutreachSettings> {
  const [r] = await c.db.select({ extra: workspaceSettings.extra }).from(workspaceSettings).where(eq(workspaceSettings.workspaceId, c.ws));
  const p = OutreachSettingsSchema.safeParse((r?.extra as { outreach?: unknown } | null)?.outreach ?? {});
  return p.success ? p.data : DEFAULT_OUTREACH_SETTINGS;
}
export async function saveOutreachSettings(c: Ctx, patch: unknown): Promise<OutreachSettings> {
  const cur = await getOutreachSettings(c);
  const next = OutreachSettingsSchema.parse({ ...cur, ...(patch as object), weights: { ...cur.weights, ...((patch as { weights?: object })?.weights ?? {}) } });
  const [r] = await c.db.select({ extra: workspaceSettings.extra }).from(workspaceSettings).where(eq(workspaceSettings.workspaceId, c.ws));
  await c.db.update(workspaceSettings).set({ extra: { ...((r?.extra as object) ?? {}), outreach: next }, updatedAt: new Date() }).where(eq(workspaceSettings.workspaceId, c.ws));
  return next;
}
