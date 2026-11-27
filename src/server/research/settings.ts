import { eq } from "drizzle-orm";
import { z } from "zod";
import { workspaceSettings } from "@/db/schema";
import type { Ctx } from "../db/context";

/** Conservative starting defaults (spec §8) – user-adjustable, not business rules. Bounds keep a typo from becoming an unbounded crawl. */
export const ResearchSettingsSchema = z.object({
  quickMaxPages: z.number().int().min(1).max(10).default(3),
  deepMaxPages: z.number().int().min(1).max(30).default(10),
  maxRedirects: z.number().int().min(0).max(10).default(5),
  maxFetchAttempts: z.number().int().min(1).max(40).default(12),
  perDomainConcurrency: z.number().int().min(1).max(4).default(2),
  globalConcurrency: z.number().int().min(1).max(8).default(4),
  maxCharsPerSource: z.number().int().min(2_000).max(60_000).default(15_000),
  maxAiCallsPerRun: z.number().int().min(1).max(4).default(2),
  maxOutputTokens: z.number().int().min(512).max(32_000).default(8_000),
  fetchTimeoutMs: z.number().int().min(2_000).max(30_000).default(10_000),
  maxResponseBytes: z.number().int().min(100_000).max(5_000_000).default(2_000_000),
  aiTimeoutMs: z.number().int().min(5_000).max(180_000).default(60_000),
  /** days after which each evidence category is considered stale */
  freshnessDays: z.object({ company: z.number().int().min(1).max(730).default(60), marketing: z.number().int().min(1).max(730).default(45), signals: z.number().int().min(1).max(365).default(14), prospect: z.number().int().min(1).max(730).default(90) }).default({ company: 60, marketing: 45, signals: 14, prospect: 90 }),
  cacheEnabled: z.boolean().default(true),
  respectRobots: z.boolean().default(true),
  searchProvider: z.enum(["none", "brave"]).default("none"),
  /** Optional: one extra Gemini call with Google Search grounding to FIND public pages; they are then fetched and verified like any other source. Off by default. */
  groundedDiscovery: z.boolean().default(false),
});
export type ResearchSettings = z.infer<typeof ResearchSettingsSchema>;
export const DEFAULT_RESEARCH_SETTINGS: ResearchSettings = ResearchSettingsSchema.parse({});

export async function getResearchSettings(c: Ctx): Promise<ResearchSettings> {
  const [r] = await c.db.select({ extra: workspaceSettings.extra }).from(workspaceSettings).where(eq(workspaceSettings.workspaceId, c.ws));
  const parsed = ResearchSettingsSchema.safeParse((r?.extra as { research?: unknown } | null)?.research ?? {});
  return parsed.success ? parsed.data : DEFAULT_RESEARCH_SETTINGS;
}
export async function saveResearchSettings(c: Ctx, patch: unknown): Promise<ResearchSettings> {
  const cur = await getResearchSettings(c);
  const next = ResearchSettingsSchema.parse({ ...cur, ...(patch as object), freshnessDays: { ...cur.freshnessDays, ...((patch as { freshnessDays?: object })?.freshnessDays ?? {}) } });
  const [r] = await c.db.select({ extra: workspaceSettings.extra }).from(workspaceSettings).where(eq(workspaceSettings.workspaceId, c.ws));
  await c.db.update(workspaceSettings).set({ extra: { ...((r?.extra as object) ?? {}), research: next }, updatedAt: new Date() }).where(eq(workspaceSettings.workspaceId, c.ws));
  return next;
}
