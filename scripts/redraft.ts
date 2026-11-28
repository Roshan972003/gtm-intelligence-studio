/**
 * Re-researches (with grounded recent-news discovery) and redrafts the existing prospects' emails. Drafts only; nothing is sent. No Hunter credits.
 * DOMAINS="a.com,b.com" node --conditions=react-server --import tsx scripts/redraft.ts
 */
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { ensureWorkspace } from "@/server/db/context";
import { companies, outreachDraftVersions, outreachDrafts, prospects } from "@/db/schema";
import { createJob, runJob, defaultJobDeps } from "@/server/research/jobs";
import { saveResearchSettings } from "@/server/research/settings";
import { createGenerationJob, defaultGenerationDeps, runGenerationJob } from "@/server/outreach/jobs";
import { archiveDraft } from "@/server/outreach/drafts";

process.on("uncaughtException", (e) => console.log(JSON.stringify({ netError: String(e?.message ?? e).slice(0, 120) })));
process.on("unhandledRejection", (e) => console.log(JSON.stringify({ netError: String((e as Error)?.message ?? e).slice(0, 120) })));
(async () => {
  const db = await getDb(); const c = { db, ws: await ensureWorkspace(db), actor: "redraft" };
  await saveResearchSettings(c, { groundedDiscovery: true });
  const domains = (process.env.DOMAINS ?? "").split(",").filter(Boolean);
  for (const co of await db.select().from(companies).where(and(eq(companies.workspaceId, c.ws), inArray(companies.domain, domains)))) {
    for (const p of await db.select().from(prospects).where(eq(prospects.companyId, co.id))) {
      try {
        const j = await createJob(c, { companyId: co.id, prospectId: p.id, mode: "refresh" }); if (!j.cached) await runJob(c, j.job.id, await defaultJobDeps(c));
        for (const d of await db.select().from(outreachDrafts).where(eq(outreachDrafts.prospectId, p.id))) if (d.status !== "archived") await archiveDraft(c, d.id).catch(() => undefined);
        const job = await createGenerationJob(c, { prospectIds: [p.id], config: { kinds: ["email"], variations: 4, temporaryInstructions: null }, kind: "package" }); if (job.status === "queued") await runGenerationJob(c, job.id, await defaultGenerationDeps(c));
        const [d] = (await db.select().from(outreachDrafts).where(eq(outreachDrafts.prospectId, p.id))).filter((x) => x.status !== "archived"); const [v] = d ? await db.select().from(outreachDraftVersions).where(eq(outreachDraftVersions.draftId, d.id)) : [];
        const ev = (v?.evaluation ?? {}) as { hardFailures?: { message: string }[] };
        console.log(JSON.stringify({ firm: co.name, contact: p.displayName, status: d?.status, score: v?.score, hard: (ev.hardFailures ?? []).map((h) => h.message.slice(0, 120)), subject: (v as { subject?: string } | undefined)?.subject, body: (v as { body?: string } | undefined)?.body }));
      } catch (e) { console.log(JSON.stringify({ firm: co.name, error: e instanceof Error ? e.message.slice(0, 200) : "error" })); }
    }
  }
  process.exit(0);
})();
