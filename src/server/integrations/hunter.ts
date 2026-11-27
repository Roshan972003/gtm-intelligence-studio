import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { apiCache, companies, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { rateLimit } from "../services/rate-limit";
import { createProspect } from "../services/prospects";
import { activeSuppressionsFor } from "../services/suppression";
import { emailDomain, normalizeEmail } from "@/lib/crm/normalize";

/**
 * Hunter (verified against hunter.io/api-documentation/v2): auth via `X-API-KEY`; GET /v2/account is free; GET /v2/domain-search (domain, department, seniority junior|senior|executive,
 * type=personal, limit ≤100 – a Free plan allows limit+offset ≤ 10, required_field). A domain search costs 1 credit and only when it returns at least one result. Emails come back WITH the people,
 * so there is no separate "reveal" step: searching is the paid step, adding a contact is free.
 */
const BASE = "https://api.hunter.io/v2"; type F = typeof fetch;
export const DEPARTMENTS = ["executive", "it", "finance", "management", "sales", "legal", "support", "hr", "marketing", "communication", "education", "design", "health", "operations", "product", "research", "consulting", "administrative", "procurement"] as const;
export const SENIORITY = ["junior", "senior", "executive"] as const;
const key = (env: NodeJS.ProcessEnv) => { if (!env.HUNTER_API_KEY) throw new DomainError("validation", "HUNTER_API_KEY is not set on the server. Add it to .env.local and restart."); return env.HUNTER_API_KEY; };
async function get(path: string, q: URLSearchParams, env: NodeJS.ProcessEnv, f: F) {
  const res = await f(`${BASE}${path}?${q}`, { headers: { "X-API-KEY": key(env) }, signal: AbortSignal.timeout(25_000) });
  if (res.status === 401) throw new DomainError("validation", "Hunter rejected the API key (check HUNTER_API_KEY).");
  if (res.status === 429) throw new DomainError("rate_limited", "Hunter usage limit reached for your plan.");
  if (res.status === 403) throw new DomainError("rate_limited", "Hunter rate limit reached. Retry in a minute.");
  if (!res.ok) { const j = (await res.json().catch(() => ({}))) as { errors?: { details?: string }[] }; throw new DomainError("validation", `Hunter: ${String(j.errors?.[0]?.details ?? res.status).slice(0, 160)}`); }
  return (await res.json()) as { data?: Record<string, unknown>; meta?: Record<string, unknown> };
}

/** Free: shows the plan and remaining searches. */
export async function testHunter(env: NodeJS.ProcessEnv = process.env, f: F = fetch) {
  if (!env.HUNTER_API_KEY) return { configured: false, ok: false, message: "HUNTER_API_KEY is not set.", searchesLeft: null as number | null };
  try { const d = (await get("/account", new URLSearchParams(), env, f)).data as { plan_name?: string; requests?: { searches?: { used?: number; available?: number } } }; const s = d?.requests?.searches; return { configured: true, ok: true, message: `Connected${d?.plan_name ? ` (${d.plan_name} plan)` : ""}.`, searchesLeft: s?.available !== undefined && s.used !== undefined ? s.available - s.used : null }; }
  catch (e) { return { configured: true, ok: false, message: e instanceof Error ? e.message : "Connection failed", searchesLeft: null }; }
}

export const SearchInput = z.object({ companyId: z.string().uuid().optional(), domain: z.string().trim().max(200).optional(), department: z.enum(DEPARTMENTS).optional(), seniority: z.enum(SENIORITY).optional(), limit: z.number().int().min(1).max(10).default(10), refresh: z.boolean().optional() });
export type HunterPerson = { email: string; firstName: string | null; lastName: string | null; position: string | null; seniority: string | null; department: string | null; linkedin: string | null; confidence: number | null; verification: string | null; status: "new" | "in_crm" };
type Raw = { email: string; firstName: string | null; lastName: string | null; position: string | null; seniority: string | null; department: string | null; linkedin: string | null; confidence: number | null; verification: string | null };

const normDomain = (s: string) => s.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
const cacheKey = (ws: string, d: string, i: { department?: string; seniority?: string; limit: number }) => `hunter:${createHash("sha256").update(JSON.stringify([ws, d, i.department ?? "", i.seniority ?? "", i.limit])).digest("hex").slice(0, 32)}`;
/** Cost preview: 1 credit unless an identical search was made in the last 7 days (then 0). */
export async function previewSearch(c: Ctx, raw: unknown) { const i = SearchInput.parse(raw); const d = await resolveDomain(c, i); const [h] = await c.db.select().from(apiCache).where(and(eq(apiCache.key, cacheKey(c.ws, d.domain, i)), eq(apiCache.workspaceId, c.ws))); return { domain: d.domain, maxCredits: h && !i.refresh && (!h.expiresAt || h.expiresAt > new Date()) ? 0 : 1 }; }
async function resolveDomain(c: Ctx, i: z.infer<typeof SearchInput>) {
  let domain = normDomain(i.domain ?? ""); const companyId = i.companyId ?? null;
  if (companyId) { const [co] = await c.db.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, companyId))); if (!co) throw new DomainError("not_found", "Company not found"); domain = domain || co.domain || ""; }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) throw new DomainError("validation", "Enter a company domain (for example linear.app) or pick a company that has one.");
  return { domain, companyId };
}
async function flag(c: Ctx, list: Raw[]): Promise<HunterPerson[]> { const out: HunterPerson[] = []; for (const p of list) { const [k] = await c.db.select({ id: prospects.id }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.emailNormalized, normalizeEmail(p.email) ?? ""))); out.push({ ...p, status: k ? "in_crm" : "new" }); } return out; }

/** Search people at a domain (the paid step: 1 Hunter credit, 0 when cached). Only personal addresses with a full name are kept. Results are cached 7 days. */
export async function searchContacts(c: Ctx, raw: unknown, env: NodeJS.ProcessEnv = process.env, f: F = fetch) {
  rateLimit(`hunter:${c.ws}`, 20, 60_000); const i = SearchInput.parse(raw); key(env); const d = await resolveDomain(c, i); const ck = cacheKey(c.ws, d.domain, i);
  const [h] = await c.db.select().from(apiCache).where(and(eq(apiCache.key, ck), eq(apiCache.workspaceId, c.ws))); let people: Raw[] | null = null; let cached = false; let organization: string | null = null;
  if (h && !i.refresh && (!h.expiresAt || h.expiresAt > new Date())) { const v = h.value as { people: Raw[]; organization: string | null }; people = v.people; organization = v.organization; cached = true; }
  if (!people) {
    const q = new URLSearchParams({ domain: d.domain, limit: String(i.limit), type: "personal", required_field: "full_name" }); if (i.department) q.set("department", i.department); if (i.seniority) q.set("seniority", i.seniority);
    const j = await get("/domain-search", q, env, f); const emails = ((j.data?.emails as Record<string, unknown>[] | undefined) ?? []); organization = (j.data?.organization as string | null) ?? null;
    people = emails.filter((e) => typeof e.value === "string" && e.type !== "generic").map((e) => ({ email: String(e.value), firstName: (e.first_name as string) ?? null, lastName: (e.last_name as string) ?? null, position: (e.position as string) ?? null, seniority: (e.seniority as string) ?? null, department: (e.department as string) ?? null, linkedin: (e.linkedin as string) ?? null, confidence: typeof e.confidence === "number" ? e.confidence : null, verification: ((e.verification as { status?: string } | null)?.status) ?? null }));
    await c.db.insert(apiCache).values({ key: ck, workspaceId: c.ws, value: { people, organization }, expiresAt: new Date(Date.now() + 7 * 86_400_000) }).onConflictDoUpdate({ target: apiCache.key, set: { value: { people, organization }, expiresAt: new Date(Date.now() + 7 * 86_400_000) } });
  }
  return { domain: d.domain, organization, cached, creditsUsed: cached || !people.length ? 0 : 1, people: await flag(c, people) };
}

export type AddOutcome = { email: string; result: "created" | "existing" | "suppressed" | "error"; prospectId?: string; message?: string };
/** Add selected people. The data comes from the server-side cached search (never from the browser). Free. Suppressed addresses are refused; existing contacts are reused. */
export async function addContacts(c: Ctx, raw: { domain: string; emails: string[]; companyId?: string | null; department?: string; seniority?: string; limit?: number }): Promise<AddOutcome[]> {
  const i = SearchInput.parse({ domain: raw.domain, companyId: raw.companyId ?? undefined, department: raw.department, seniority: raw.seniority, limit: raw.limit ?? 10 }); const d = await resolveDomain(c, i);
  const [h] = await c.db.select().from(apiCache).where(and(eq(apiCache.key, cacheKey(c.ws, d.domain, i)), eq(apiCache.workspaceId, c.ws))); if (!h) throw new DomainError("validation", "Search again first – these results are no longer stored.");
  const people = (h.value as { people: Raw[] }).people; const out: AddOutcome[] = [];
  let companyId = d.companyId; if (!companyId) { const [co] = await c.db.select({ id: companies.id }).from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.domain, d.domain))); companyId = co?.id ?? null; }
  for (const em of [...new Set(raw.emails.map((x) => normalizeEmail(x)).filter(Boolean) as string[])].slice(0, 25)) {
    const p = people.find((x) => normalizeEmail(x.email) === em); if (!p) { out.push({ email: em, result: "error", message: "Not in the search results." }); continue; }
    try {
      const [dupe] = await c.db.select({ id: prospects.id }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.emailNormalized, em))); if (dupe) { out.push({ email: em, result: "existing", prospectId: dupe.id }); continue; }
      if ((await activeSuppressionsFor(c.db, c, { email: em, companyId, domain: emailDomain(em) })).length) { out.push({ email: em, result: "suppressed", message: "On the suppression list – not added." }); continue; }
      const row = await createProspect(c, { firstName: p.firstName ?? undefined, lastName: p.lastName ?? undefined, email: em, designation: p.position ?? undefined, department: p.department ?? undefined, linkedinUrl: p.linkedin ?? undefined, companyId: companyId ?? undefined }, { origin: "imported", sourceNote: `Hunter domain search (email ${p.verification ?? "status unknown"}, confidence ${p.confidence ?? "n/a"}) – not verified by you` });
      out.push({ email: em, result: "created", prospectId: row.id });
    } catch (e) { out.push({ email: em, result: "error", message: e instanceof Error ? e.message.slice(0, 120) : "failed" }); }
  }
  return out;
}
