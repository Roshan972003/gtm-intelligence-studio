import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { apolloPeople, companies, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { rateLimit } from "../services/rate-limit";
import { createProspect } from "../services/prospects";
import { activeSuppressionsFor } from "../services/suppression";
import { normalizeEmail, emailDomain } from "@/lib/crm/normalize";

/**
 * Apollo contracts (verified against docs.apollo.io): auth header `x-api-key`; GET /auth/health; POST /mixed_people/api_search (0 credits, query-string params,
 * returns NO emails); POST /people/match (1 credit per email, +8 per mobile – phone and waterfall are never requested here).
 * `api_search` has no department filter, so a department is added as a keyword.
 */
const BASE = "https://api.apollo.io/api/v1";
export const SENIORITIES = ["owner", "founder", "c_suite", "partner", "vp", "head", "director", "manager", "senior", "entry", "intern"] as const;
type F = typeof fetch;
const key = (env: NodeJS.ProcessEnv) => { if (!env.APOLLO_API_KEY) throw new DomainError("validation", "APOLLO_API_KEY is not set on the server. Add it to .env.local and restart."); return env.APOLLO_API_KEY; };

async function call(path: string, o: { method: "GET" | "POST"; query?: URLSearchParams; body?: unknown }, env: NodeJS.ProcessEnv, f: F): Promise<unknown> {
  const url = `${BASE}${path}${o.query?.size ? `?${o.query}` : ""}`;
  const res = await f(url, { method: o.method, headers: { "x-api-key": key(env), "content-type": "application/json", "cache-control": "no-cache" }, body: o.body ? JSON.stringify(o.body) : undefined, signal: AbortSignal.timeout(20_000) });
  if (res.status === 401) throw new DomainError("validation", "Apollo rejected the API key (check APOLLO_API_KEY).");
  if (res.status === 403) { const j = (await res.json().catch(() => ({}))) as { error?: string }; throw new DomainError("validation", `Apollo denied this endpoint: ${String(j.error ?? "your plan may not include API access").slice(0, 200)}`); }
  if (res.status === 429) throw new DomainError("rate_limited", `Apollo rate limit reached. Retry in ${res.headers.get("retry-after") ?? "a minute"}s.`);
  if (!res.ok) throw new DomainError("validation", `Apollo returned ${res.status}.`);
  return res.json();
}

export async function testApollo(env: NodeJS.ProcessEnv = process.env, f: F = fetch): Promise<{ configured: boolean; ok: boolean; message: string }> {
  if (!env.APOLLO_API_KEY) return { configured: false, ok: false, message: "APOLLO_API_KEY is not set." };
  try { const j = (await call("/auth/health", { method: "GET" }, env, f)) as { healthy?: boolean; is_logged_in?: boolean }; return j.healthy && j.is_logged_in ? { configured: true, ok: true, message: "Connected." } : { configured: true, ok: false, message: "Apollo says the key is not healthy/logged in." }; }
  catch (e) { return { configured: true, ok: false, message: e instanceof Error ? e.message : "Connection failed" }; }
}

export const SearchInput = z.object({ companyId: z.string().uuid().optional(), domain: z.string().trim().max(200).optional(), titles: z.array(z.string().trim().min(2).max(80)).max(10).default([]), seniorities: z.array(z.enum(SENIORITIES)).max(11).default([]), department: z.string().trim().max(80).optional(), page: z.number().int().min(1).max(50).default(1), perPage: z.number().int().min(1).max(25).default(10) });
export type ApolloHit = { apolloId: string; firstName: string | null; lastNameObfuscated: string | null; title: string | null; organization: string | null; hasEmail: boolean; status: "new" | "revealed" | "in_crm"; prospectId: string | null; emailStatus: string | null };

/** Search (0 credits). Results never include emails. Known people are flagged so they are not revealed (and charged) twice. */
export async function searchPeople(c: Ctx, raw: unknown, env: NodeJS.ProcessEnv = process.env, f: F = fetch): Promise<{ total: number; hits: ApolloHit[]; domain: string }> {
  rateLimit(`apollo-search:${c.ws}`, 30, 60_000); const i = SearchInput.parse(raw);
  let domain = (i.domain ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0]; const companyId = i.companyId ?? null;
  if (companyId) { const [co] = await c.db.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, companyId))); if (!co) throw new DomainError("not_found", "Company not found"); domain = domain || co.domain || ""; }
  if (!domain) throw new DomainError("validation", "Enter a company domain (for example linear.app) or pick a company that has one.");
  const q = new URLSearchParams(); q.append("q_organization_domains_list[]", domain);
  for (const t of i.titles) q.append("person_titles[]", t); for (const s of i.seniorities) q.append("person_seniorities[]", s);
  if (i.department) q.set("q_keywords", i.department); q.set("page", String(i.page)); q.set("per_page", String(i.perPage));
  const j = (await call("/mixed_people/api_search", { method: "POST", query: q }, env, f)) as { total_entries?: number; people?: { id: string; first_name?: string; last_name_obfuscated?: string; title?: string | null; has_email?: boolean; organization?: { name?: string } }[] };
  const people = (j.people ?? []).filter((p) => p?.id); const hits: ApolloHit[] = [];
  for (const p of people) {
    const [known] = await c.db.select().from(apolloPeople).where(and(eq(apolloPeople.workspaceId, c.ws), eq(apolloPeople.apolloId, p.id)));
    if (!known) await c.db.insert(apolloPeople).values({ workspaceId: c.ws, apolloId: p.id, companyId, firstName: p.first_name ?? null, lastNameObfuscated: p.last_name_obfuscated ?? null, title: p.title ?? null, organizationName: p.organization?.name ?? null, hasEmail: p.has_email ?? null }).onConflictDoNothing();
    hits.push({ apolloId: p.id, firstName: p.first_name ?? null, lastNameObfuscated: p.last_name_obfuscated ?? null, title: p.title ?? null, organization: p.organization?.name ?? null, hasEmail: p.has_email ?? false, status: known?.prospectId ? "in_crm" : known?.revealedAt ? "revealed" : "new", prospectId: known?.prospectId ?? null, emailStatus: known?.emailStatus ?? null });
  }
  return { total: j.total_entries ?? hits.length, hits, domain };
}

/** Credits that WOULD be used: 1 per not-yet-revealed person (email only; phone/waterfall disabled). An upper bound – Apollo charges only when data is found. */
export async function estimateReveal(c: Ctx, apolloIds: string[]) {
  const ids = [...new Set(apolloIds)].slice(0, 25); let fresh = 0; for (const id of ids) { const [k] = await c.db.select().from(apolloPeople).where(and(eq(apolloPeople.workspaceId, c.ws), eq(apolloPeople.apolloId, id))); if (!k?.revealedAt) fresh++; }
  return { selected: ids.length, alreadyRevealed: ids.length - fresh, maxCredits: fresh };
}

export type RevealOutcome = { apolloId: string; result: "created" | "existing" | "no_email" | "suppressed" | "error"; prospectId?: string; emailStatus?: string | null; message?: string };
/** Reveal business emails for SELECTED people only, one at a time. Requires `confirmMaxCredits` >= the estimate (explicit credit confirmation). */
export async function revealSelected(c: Ctx, raw: { apolloIds: string[]; companyId?: string | null; confirmMaxCredits: number }, env: NodeJS.ProcessEnv = process.env, f: F = fetch): Promise<{ outcomes: RevealOutcome[]; creditsMax: number }> {
  key(env); rateLimit(`apollo-reveal:${c.ws}`, 10, 60_000); const est = await estimateReveal(c, raw.apolloIds);
  if (!est.selected) throw new DomainError("validation", "Select at least one person.");
  if (raw.confirmMaxCredits < est.maxCredits) throw new DomainError("validation", `Confirm the credit usage first: up to ${est.maxCredits} credit(s).`);
  const outcomes: RevealOutcome[] = [];
  for (const apolloId of [...new Set(raw.apolloIds)].slice(0, 25)) {
    try {
      const [k] = await c.db.select().from(apolloPeople).where(and(eq(apolloPeople.workspaceId, c.ws), eq(apolloPeople.apolloId, apolloId)));
      if (!k) { outcomes.push({ apolloId, result: "error", message: "Search for this person first." }); continue; }
      if (k.prospectId) { outcomes.push({ apolloId, result: "existing", prospectId: k.prospectId, emailStatus: k.emailStatus }); continue; }   // cached: no second credit
      const q = new URLSearchParams({ id: apolloId, reveal_personal_emails: "false", reveal_phone_number: "false", run_waterfall_email: "false", run_waterfall_phone: "false" });
      const j = (await call("/people/match", { method: "POST", query: q }, env, f)) as { person?: { email?: string | null; email_status?: string | null; first_name?: string; last_name?: string; title?: string; seniority?: string; linkedin_url?: string | null; city?: string; country?: string; departments?: string[]; organization?: { primary_domain?: string } } | null };
      const p = j.person; const email = normalizeEmail(p?.email ?? null);
      await c.db.update(apolloPeople).set({ revealedAt: new Date(), emailStatus: p?.email_status ?? null, enrichment: p ? { title: p.title, seniority: p.seniority, departments: p.departments, emailStatus: p.email_status ?? null } : null, companyId: raw.companyId ?? k.companyId }).where(eq(apolloPeople.id, k.id));
      if (!p || !email || /^email_not_unlocked/i.test(p.email ?? "")) { outcomes.push({ apolloId, result: "no_email", emailStatus: p?.email_status ?? null }); continue; }
      const sup = await activeSuppressionsFor(c.db, c, { email, companyId: raw.companyId ?? k.companyId, domain: emailDomain(email) });
      if (sup.length) { outcomes.push({ apolloId, result: "suppressed", message: "On the suppression list – not added." }); continue; }
      const [dupe] = await c.db.select({ id: prospects.id }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.emailNormalized, email)));
      let prospectId = dupe?.id; let created = false;
      if (!prospectId) { const row = await createProspect(c, { firstName: p.first_name, lastName: p.last_name, email, designation: p.title, seniority: ({ owner: "founder", founder: "founder", c_suite: "c_level", vp: "vp", head: "director", director: "director", manager: "manager", senior: "individual_contributor", entry: "individual_contributor", intern: "individual_contributor", partner: "other" } as Record<string, string>)[p.seniority ?? ""], department: p.departments?.[0], location: [p.city, p.country].filter(Boolean).join(", ") || undefined, linkedinUrl: p.linkedin_url || undefined, companyId: raw.companyId ?? k.companyId ?? undefined }, { origin: "imported", sourceNote: "Apollo people enrichment" }); prospectId = row.id; created = true; }
      await c.db.update(apolloPeople).set({ prospectId }).where(eq(apolloPeople.id, k.id));
      outcomes.push({ apolloId, result: created ? "created" : "existing", prospectId, emailStatus: p.email_status ?? null });
    } catch (e) { outcomes.push({ apolloId, result: "error", message: e instanceof Error ? e.message : "failed" }); if (e instanceof DomainError && e.code === "rate_limited") break; }
  }
  return { outcomes, creditsMax: est.maxCredits };
}
