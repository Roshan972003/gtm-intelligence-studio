import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { apiCache, companies } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { rateLimit } from "../services/rate-limit";
import { createCompany } from "../services/companies";
import { normalizeDomain } from "@/lib/crm/normalize";

/** Serper (Google Search API): POST https://google.serper.dev/search, header X-API-KEY, JSON body {q, num, gl, hl}; results in `organic[] {title, link, snippet}`. 1 credit per search. */
const URL_ = "https://google.serper.dev/search"; type F = typeof fetch;
/** Sites that are directories, social networks, media or reference pages – never "the company's own site". */
const NOT_COMPANY = /(^|\.)(linkedin|facebook|instagram|twitter|x|youtube|tiktok|pinterest|reddit|quora|medium|substack|wikipedia|crunchbase|g2|capterra|trustpilot|glassdoor|indeed|zoominfo|apollo|clutch|goodfirms|producthunt|techcrunch|forbes|bloomberg|businessinsider|wired|cbinsights|owler|dnb|yelp|github|gitlab|stackoverflow|amazon|google|bing|yahoo|apple|play\.google)\.[a-z.]+$/i;
const key = (env: NodeJS.ProcessEnv) => { if (!env.SERPER_API_KEY) throw new DomainError("validation", "SERPER_API_KEY is not set on the server. Add it to .env.local and restart."); return env.SERPER_API_KEY; };

export const CompanySearchInput = z.object({ query: z.string().trim().min(3, "Describe the companies to find (at least 3 characters)").max(200), country: z.string().trim().length(2).optional(), num: z.number().int().min(5).max(20).default(10), page: z.number().int().min(1).max(5).default(1), refresh: z.boolean().optional() });
export type CompanyCandidate = { domain: string; name: string; url: string; snippet: string; status: "new" | "in_crm"; companyId: string | null };
const nameFrom = (title: string, domain: string) => { const t = title.split(/\s[|\-–—:·]\s/)[0].trim(); return t.length >= 2 && t.length <= 60 ? t : domain.split(".")[0].replace(/^./, (x) => x.toUpperCase()); };

export async function testSerper(env: NodeJS.ProcessEnv = process.env) { return { configured: Boolean(env.SERPER_API_KEY) }; }   // Serper has no free key-check call; the first search is the test (1 credit)

/** Find companies from a plain-language query. One Serper credit per fresh search; identical searches are cached for 24 h. Results are public web hits, labelled unverified. */
export async function findCompanies(c: Ctx, raw: unknown, env: NodeJS.ProcessEnv = process.env, f: F = fetch): Promise<{ candidates: CompanyCandidate[]; cached: boolean; creditsUsed: number }> {
  rateLimit(`serper:${c.ws}`, 20, 60_000); const i = CompanySearchInput.parse(raw); const k = key(env); const ck = `serper:${createHash("sha256").update(JSON.stringify([i.query.toLowerCase(), i.country ?? "", i.num, i.page])).digest("hex").slice(0, 32)}`;
  let organic: { title?: string; link?: string; snippet?: string }[] | null = null; let cached = false;
  if (!i.refresh) { const [h] = await c.db.select().from(apiCache).where(and(eq(apiCache.key, ck), eq(apiCache.workspaceId, c.ws))); if (h && (!h.expiresAt || h.expiresAt.getTime() > Date.now())) { organic = h.value as typeof organic; cached = true; } }
  if (!organic) {
    const res = await f(URL_, { method: "POST", headers: { "X-API-KEY": k, "content-type": "application/json" }, body: JSON.stringify({ q: i.query, num: i.num, page: i.page, ...(i.country ? { gl: i.country.toLowerCase() } : {}) }), signal: AbortSignal.timeout(20_000) });
    if (res.status === 401 || res.status === 403) throw new DomainError("validation", "Serper rejected the API key (check SERPER_API_KEY).");
    if (res.status === 429) throw new DomainError("rate_limited", "Serper rate limit or out of credits.");
    if (!res.ok) throw new DomainError("validation", `Serper returned ${res.status}.`);
    organic = ((await res.json()) as { organic?: typeof organic }).organic ?? [];
    await c.db.insert(apiCache).values({ key: ck, workspaceId: c.ws, value: organic, expiresAt: new Date(Date.now() + 86_400_000) }).onConflictDoUpdate({ target: apiCache.key, set: { value: organic, expiresAt: new Date(Date.now() + 86_400_000) } });
  }
  const seen = new Map<string, CompanyCandidate>();
  for (const r of organic ?? []) { let host: string | null = null; try { host = r.link ? new URL(r.link).hostname.toLowerCase().replace(/^www\./, "") : null; } catch { host = null; } const d = host ? normalizeDomain(host) : null; if (!d || NOT_COMPANY.test(d) || seen.has(d)) continue; seen.set(d, { domain: d, name: nameFrom(r.title ?? "", d), url: `https://${d}`, snippet: String(r.snippet ?? "").slice(0, 240), status: "new", companyId: null }); }
  const known = seen.size ? await c.db.select({ id: companies.id, d: companies.domain }).from(companies).where(and(eq(companies.workspaceId, c.ws), inArray(companies.domain, [...seen.keys()]))) : [];
  for (const k2 of known) { const x = seen.get(k2.d ?? ""); if (x) { x.status = "in_crm"; x.companyId = k2.id; } }
  return { candidates: [...seen.values()], cached, creditsUsed: cached ? 0 : 1 };
}

/** Add selected candidates as companies (unverified, from a web search). Existing domains are reused, never duplicated. */
export async function addCompanies(c: Ctx, items: { domain: string; name: string }[]) {
  const out: { domain: string; result: "created" | "existing" | "error"; companyId?: string; message?: string }[] = [];
  for (const it of items.slice(0, 20)) {
    try { const co = await createCompany(c, { name: it.name, website: `https://${it.domain}` }, { origin: "public_source", sourceNote: "Found by web search (Serper) – unverified" }); out.push({ domain: it.domain, result: "created", companyId: co.id }); }
    catch (e) { if (e instanceof DomainError && e.code === "duplicate" && e.extra.existingId) out.push({ domain: it.domain, result: "existing", companyId: e.extra.existingId }); else out.push({ domain: it.domain, result: "error", message: e instanceof Error ? e.message.slice(0, 120) : "failed" }); }
  }
  return out;
}
