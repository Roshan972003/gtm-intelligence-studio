/**
 * Finds N US accounting firms (web search), a named decision-maker at each (Hunter), researches each firm and writes ONE draft email per firm.
 * Drafts only: nothing is sent. Run with the target DATABASE_URL and provider keys in the environment (see docs). Output: JSON lines on stdout.
 */
import { getDb } from "@/server/db/client";
import { ensureWorkspace } from "@/server/db/context";
import { findCompanies, addCompanies } from "@/server/integrations/serper";
import { searchContacts, type HunterPerson } from "@/server/integrations/hunter";
import { startQuickOutreach } from "@/server/outreach/quick";
import { runJob, defaultJobDeps } from "@/server/research/jobs";
import { createGenerationJob, defaultGenerationDeps, runGenerationJob } from "@/server/outreach/jobs";
import { outreachDraftVersions, outreachDrafts } from "@/db/schema";
import { eq } from "drizzle-orm";

const WANT = Number(process.env.WANT ?? 10); const MAX_HUNTER = Number(process.env.MAX_HUNTER ?? 14);
const QUERIES = (process.env.QUERIES ?? "regional accounting and tax advisory firm multiple offices United States|mid-sized CPA firm offices in several states tax audit advisory|accounting firm private equity backed acquisitions multiple offices US").split("|");
/** Not our ICP (largest national firms, directories, associations, software vendors, media). */
const SKIP = /(kpmg|deloitte|pwc|ey\.com|bdo|rsmus|grantthornton|bakertilly|crowe|cbiz|forvis|cliftonlarsonallen|claconnect|aicpa|cpa\.com|irs\.gov|accountingtoday|cpapracticeadvisor|journalofaccountancy|investopedia|nerdwallet|bankrate|quickbooks|intuit|xero|taxdome|karbon|wolterskluwer|thomsonreuters|bill\.com|upwork|indeed|glassdoor|usnews|bloomberg|\.gov$|\.edu$|\.org$)/i;
const TITLE_RANK: [RegExp, number][] = [[/managing (partner|principal|director)/i, 1], [/\b(chief marketing|cmo)\b/i, 2], [/\b(vp|vice president).{0,12}marketing/i, 3], [/director.{0,12}marketing|marketing director/i, 4], [/head of (growth|marketing)|growth/i, 5], [/\b(coo|chief operating)\b/i, 6], [/operating partner/i, 7], [/\b(ceo|chief executive|president|founder|managing)\b/i, 8], [/partner|principal/i, 9], [/marketing/i, 10]];
const rank = (p: HunterPerson) => (TITLE_RANK.find(([re]) => re.test(p.position ?? ""))?.[1] ?? 99);
const log = (o: object) => console.log(JSON.stringify(o));

(async () => {
  const db = await getDb(); const c = { db, ws: await ensureWorkspace(db), actor: "find-and-draft" };
  const seen = new Set<string>(); const cands: { domain: string; name: string; id?: string }[] = [];
  for (const q of QUERIES) {
    for (const page of [1, 2]) { try { const r = await findCompanies(c, { query: q, country: "us", num: 20, page }); log({ search: q, page, cached: r.cached, results: r.candidates.length });
      for (const x of r.candidates) if (x.status === "new" && !SKIP.test(x.domain) && !seen.has(x.domain)) { seen.add(x.domain); cands.push({ domain: x.domain, name: x.name }); } } catch (e) { log({ searchError: e instanceof Error ? e.message : "failed" }); } }
    if (cands.length >= WANT * 2) break;
  }
  log({ candidates: cands.map((x) => `${x.name} (${x.domain})`) });
  let done = 0; let hunter = 0; const out: object[] = [];
  for (const cand of cands) {
    if (done >= WANT || hunter >= MAX_HUNTER) break;
    try {
      const people = await searchContacts(c, { domain: cand.domain, seniority: "executive", limit: 10 }); hunter += people.creditsUsed;
      const best = people.people.filter((p) => p.firstName && p.lastName && p.verification !== "invalid" && p.status === "new").sort((a, b) => rank(a) - rank(b) || (b.confidence ?? 0) - (a.confidence ?? 0))[0];
      if (!best || rank(best) > 10) { log({ skip: cand.domain, reason: "no named senior contact found" }); continue; }
      const [co] = await addCompanies(c, [{ domain: cand.domain, name: cand.name }]); if (!co.companyId) { log({ skip: cand.domain, reason: co.message ?? "company add failed" }); continue; }
      const r = await startQuickOutreach(c, { company: cand.name, email: best.email, name: `${best.firstName} ${best.lastName}`, context: `${best.position ?? ""} (found via Hunter; email status ${best.verification ?? "unknown"})`.trim(), companyChoice: { mode: "link", companyId: co.companyId } }, { background: false });
      if (r.status !== "started") { log({ skip: cand.domain, reason: r.status }); continue; }
      if (r.researchJobId && !r.researchCached) await runJob(c, r.researchJobId, await defaultJobDeps(c));
      const job = await createGenerationJob(c, { prospectIds: [r.prospectId], config: { kinds: ["email"], variations: 1, temporaryInstructions: null }, kind: "package" });
      if (job.status === "queued") await runGenerationJob(c, job.id, await defaultGenerationDeps(c));
      const [d] = await db.select().from(outreachDrafts).where(eq(outreachDrafts.prospectId, r.prospectId)); const [v] = d ? await db.select().from(outreachDraftVersions).where(eq(outreachDraftVersions.draftId, d.id)) : [];
      const ev = (v?.evaluation ?? {}) as { hardFailures?: { message: string }[]; softWarnings?: { message: string }[] };
      const row = { firm: cand.name, domain: cand.domain, contact: `${best.firstName} ${best.lastName}`, title: best.position, email: best.email, emailStatus: best.verification, prospectId: r.prospectId, draftId: d?.id ?? null, status: d?.status ?? "no draft", score: v?.score ?? null, hard: (ev.hardFailures ?? []).map((h) => h.message), warnings: (ev.softWarnings ?? []).length, subject: v?.subject ?? null, body: v?.body ?? null };
      out.push(row); log({ drafted: row }); done++;
    } catch (e) { log({ error: cand.domain, message: e instanceof Error ? e.message.slice(0, 200) : "failed" }); }
  }
  log({ summary: { drafted: done, hunterCreditsUsed: hunter } }); process.exit(0);
})().catch((e) => { console.error("FAIL", e instanceof Error ? e.message : e); process.exit(1); });
