import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { background } from "../background";
import { generationJobItems, researchJobs } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { rateLimit } from "../services/rate-limit";
import { quickAdd } from "../services/quick-add";
import { getProspect, updateProspect } from "../services/prospects";
import { createJob, defaultJobDeps, runJob, ACTIVE_STATUSES } from "../research/jobs";
import { createGenerationJob, defaultGenerationDeps, runGenerationJob, ITEM_ACTIVE } from "./jobs";
import type { AssetKind } from "@/lib/outreach/schemas";

const T = (n: number) => z.string().trim().max(n).optional();
export const QuickInput = z.object({
  company: z.string().trim().min(2, "Enter a company name or website").max(300), email: z.string().trim().email("Enter a valid email address").max(320),
  name: T(200), linkedinUrl: T(500), context: T(5000), temporaryInstructions: T(2000),
  /** set when the user resolved a "similar company" prompt */
  companyChoice: z.object({ mode: z.enum(["link", "new"]), companyId: z.string().uuid().optional() }).optional(),
});
export type QuickResult =
  | { status: "started"; prospectId: string; existing: boolean; researchJobId: string | null; researchCached: boolean }
  | { status: "needs_company_decision"; similar: { id: string; name: string; domain: string | null }[] };

const looksLikeSite = (s: string) => /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(s) && !/\s/.test(s);
const nameFromSite = (s: string) => { const h = s.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0].split(".")[0]; return h.charAt(0).toUpperCase() + h.slice(1); };

/**
 * One-step workflow: add/reuse the contact → research (cached / de-duplicated by the research engine) → generate drafts.
 * It only chains EXISTING services, so every budget, safety gate (suppression, instruction conflicts, evidence eligibility) and cache still applies.
 * Returns immediately; research and generation continue in this process and their REAL progress is persisted in their job tables.
 */
export async function startQuickOutreach(c: Ctx, raw: unknown, o: { background?: boolean } = {}): Promise<QuickResult> {
  rateLimit(`quickgen:${c.ws}`, 15, 60_000);
  const i = QuickInput.parse(raw); const site = looksLikeSite(i.company);
  const r = await quickAdd(c, { channel: "email", companyName: site ? nameFromSite(i.company) : i.company, website: site ? i.company : undefined, email: i.email, name: i.name, linkedinUrl: i.linkedinUrl, notes: i.context, companyChoice: i.companyChoice ?? { mode: "auto" } });
  if (r.status === "needs_company_decision") return { status: "needs_company_decision", similar: r.similar.map((s) => ({ id: s.id, name: s.name, domain: s.domain ?? null })) };
  if (r.status === "error") throw new DomainError("validation", r.message);
  const prospectId = r.status === "created" ? r.prospectId : r.existingId; const existing = r.status === "duplicate";
  const p = await getProspect(c, prospectId);
  if (!p.companyId) throw new DomainError("validation", "That contact has no company to research. Add a company first.");
  if (i.context && !p.professionalContext) await updateProspect(c, prospectId, { professionalContext: i.context }).catch(() => undefined);   // user-supplied context (labelled unverified downstream)

  let researchJobId: string | null = null; let researchCached = false;
  try { const j = await createJob(c, { companyId: p.companyId, mode: "quick" }); researchJobId = j.job.id; researchCached = j.cached; }
  catch (e) { if (e instanceof DomainError && e.code === "duplicate" && e.extra.existingId) researchJobId = e.extra.existingId; else if (!(e instanceof DomainError && e.code === "conflict")) throw e; }
  const kinds: AssetKind[] = p.linkedinCanonical ? ["email", "linkedin_dm"] : ["email"];
  const config = { kinds, temporaryInstructions: i.temporaryInstructions ?? null };
  if (o.background !== false) background(async () => {
    try {
      if (researchJobId && !researchCached) { const [j] = await c.db.select({ s: researchJobs.status }).from(researchJobs).where(eq(researchJobs.id, researchJobId)); if (j && (ACTIVE_STATUSES as readonly string[]).includes(j.s)) await runJob(c, researchJobId, await defaultJobDeps(c)); }
      const active = await c.db.select({ id: generationJobItems.id }).from(generationJobItems).where(and(eq(generationJobItems.workspaceId, c.ws), eq(generationJobItems.prospectId, prospectId), inArray(generationJobItems.status, [...ITEM_ACTIVE])));
      if (active.length) return;                                    // never start a duplicate generation
      const job = await createGenerationJob(c, { prospectIds: [prospectId], config, kind: "package" });
      if (job.status === "queued") await runGenerationJob(c, job.id, await defaultGenerationDeps(c));
    } catch (e) { console.error("[quick-outreach]", e instanceof Error ? e.message.slice(0, 200) : "error"); }
  });
  return { status: "started", prospectId, existing, researchJobId, researchCached };
}
