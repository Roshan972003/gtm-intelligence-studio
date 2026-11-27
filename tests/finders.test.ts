import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addCompanies, findCompanies, testSearch } from "@/server/integrations/serper";
import { addContacts, previewSearch, searchContacts, testHunter } from "@/server/integrations/hunter";
import { companies, prospects } from "@/db/schema";
import { createCompany } from "@/server/services/companies";
import { createProspect } from "@/server/services/prospects";
import { suppressEmailValue } from "@/server/services/suppression";
import { ctxOf } from "./crm-helpers";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const ENV = { SERPER_API_KEY: "serper-test", HUNTER_API_KEY: "hunter-test" } as unknown as NodeJS.ProcessEnv;
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
const mock = (route: (u: URL, call: Call) => Response) => { const calls: Call[] = []; const f = (async (url: string | URL, init?: RequestInit) => { const u = new URL(String(url)); const call = { url: String(url), method: init?.method ?? "GET", headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)), body: init?.body ? String(init.body) : undefined }; calls.push(call); return route(u, call); }) as typeof fetch; return { f, calls }; };

describe("Serper: find companies", () => {
  const organic = [{ title: "Acme Mail – Email automation for retail", link: "https://www.acmemail.test/", snippet: "Automate campaigns" }, { title: "Acme Mail pricing", link: "https://acmemail.test/pricing", snippet: "dup domain" }, { title: "Top 10 tools | G2", link: "https://www.g2.com/categories/x", snippet: "directory" }, { title: "Acme on LinkedIn", link: "https://www.linkedin.com/company/acme", snippet: "social" }, { title: "Beta Brand", link: "https://beta-brand.test", snippet: "Another" }];
  const serper = () => mock(() => json({ organic }));
  it("uses the documented request, keeps only company sites (no directories/social), de-duplicates domains and flags known companies", async () => {
    await createCompany(c, { name: "Beta Brand", website: "https://beta-brand.test" }); const { f, calls } = serper();
    const r = await findCompanies(c, { query: "email automation retail", country: "us" }, ENV, f);
    expect(calls[0]).toMatchObject({ url: "https://google.serper.dev/search", method: "POST" }); expect(calls[0].headers["X-API-KEY"]).toBe("serper-test"); expect(JSON.parse(calls[0].body!)).toMatchObject({ q: "email automation retail", gl: "us" });
    expect(r.candidates.map((x) => [x.domain, x.name, x.status])).toEqual([["acmemail.test", "Acme Mail", "new"], ["beta-brand.test", "Beta Brand", "in_crm"]]); expect(r.creditsUsed).toBe(1);
  });
  it("caches identical searches (no second credit) until refreshed, and needs a key", async () => {
    const { f, calls } = serper(); await findCompanies(c, { query: "email automation retail" }, ENV, f); const again = await findCompanies(c, { query: "Email Automation Retail" }, ENV, f); expect(again).toMatchObject({ cached: true, creditsUsed: 0 }); expect(calls).toHaveLength(1);
    await findCompanies(c, { query: "email automation retail", refresh: true }, ENV, f); expect(calls).toHaveLength(2); await expect(findCompanies(c, { query: "email automation retail" }, {} as NodeJS.ProcessEnv, f)).rejects.toThrow(/No search key/);
    await expect(findCompanies(c, { query: "x" }, ENV, f)).rejects.toThrow(); await expect(findCompanies(c, { query: "valid query here", refresh: true }, ENV, mock(() => json({}, 401)).f)).rejects.toThrow(/rejected/);
  });
  it("works with SerpApi when only that key is set (GET search.json, organic_results) and keeps the same filtering", async () => {
    const m = mock(() => json({ organic_results: organic })); const r = await findCompanies(c, { query: "email automation retail", country: "us" }, { SERPAPI_API_KEY: "sa-test" } as unknown as NodeJS.ProcessEnv, m.f);
    const u = new URL(m.calls[0].url); expect(u.origin + u.pathname).toBe("https://serpapi.com/search.json"); expect(m.calls[0].method).toBe("GET"); expect(u.searchParams.get("engine")).toBe("google"); expect(u.searchParams.get("api_key")).toBe("sa-test"); expect(u.searchParams.get("gl")).toBe("us");
    expect(r.candidates.map((x) => x.domain)).toEqual(["acmemail.test", "beta-brand.test"]); expect(await testSearch({ SERPAPI_API_KEY: "k" } as unknown as NodeJS.ProcessEnv, mock(() => json({ plan_name: "Free", total_searches_left: 240 })).f)).toMatchObject({ ok: true, message: expect.stringContaining("240") });
  });
  it("adds selected companies once and reuses existing ones", async () => {
    const a = await addCompanies(c, [{ domain: "acmemail.test", name: "Acme Mail" }]); expect(a[0].result).toBe("created"); const b = await addCompanies(c, [{ domain: "acmemail.test", name: "Acme Mail Inc" }]); expect(b[0]).toMatchObject({ result: "existing", companyId: a[0].companyId }); expect(await db.select().from(companies)).toHaveLength(1);
  });
});

describe("Hunter: find contacts", () => {
  const emails = [{ value: "ana@acme-co.test", type: "personal", first_name: "Ana", last_name: "Pereira", position: "VP Marketing", seniority: "executive", department: "marketing", linkedin: null, confidence: 94, verification: { status: "valid" } }, { value: "info@acme-co.test", type: "generic", first_name: null, last_name: null }, { value: "bo@acme-co.test", type: "personal", first_name: "Bo", last_name: "Li", position: "Growth Lead", seniority: "senior", department: "marketing", confidence: 80, verification: { status: "accept_all" } }];
  const hunter = () => mock((u) => (u.pathname.endsWith("/account") ? json({ data: { plan_name: "Free", requests: { searches: { used: 3, available: 25 } } } }) : json({ data: { organization: "Acme", emails } })));
  it("uses the documented request, drops generic/unnamed addresses and caches the paid search for 7 days", async () => {
    const co = await createCompany(c, { name: "Acme Co", website: "https://acme-co.test" }); const { f, calls } = hunter();
    expect((await previewSearch(c, { companyId: co.id, department: "marketing" })).maxCredits).toBe(1);
    const r = await searchContacts(c, { companyId: co.id, department: "marketing" }, ENV, f); const u = new URL(calls[0].url); expect(u.pathname).toBe("/v2/domain-search"); expect(calls[0].headers["X-API-KEY"]).toBe("hunter-test"); expect(u.searchParams.get("domain")).toBe("acme-co.test"); expect(u.searchParams.get("department")).toBe("marketing"); expect(u.searchParams.get("type")).toBe("personal"); expect(Number(u.searchParams.get("limit"))).toBeLessThanOrEqual(10);
    expect(r.people.map((p) => p.email)).toEqual(["ana@acme-co.test", "bo@acme-co.test"]); expect(r.creditsUsed).toBe(1);
    const again = await searchContacts(c, { companyId: co.id, department: "marketing" }, ENV, f); expect(again).toMatchObject({ cached: true, creditsUsed: 0 }); expect(calls).toHaveLength(1); expect((await previewSearch(c, { companyId: co.id, department: "marketing" })).maxCredits).toBe(0);
    await expect(searchContacts(c, { domain: "not a domain" }, ENV, f)).rejects.toThrow(/domain/); await expect(searchContacts(c, { companyId: co.id }, {} as NodeJS.ProcessEnv, f)).rejects.toThrow(/HUNTER_API_KEY/);
  });
  it("adds only people from the stored search, free, once; refuses suppressed addresses and never duplicates", async () => {
    const co = await createCompany(c, { name: "Acme Co", website: "https://acme-co.test" }); const { f, calls } = hunter();
    await expect(addContacts(c, { domain: "acme-co.test", emails: ["ana@acme-co.test"], companyId: co.id })).rejects.toThrow(/Search again/);
    await searchContacts(c, { companyId: co.id }, ENV, f); await suppressEmailValue(c, "bo@acme-co.test", { reason: "asked to stop" });
    const out = await addContacts(c, { domain: "acme-co.test", emails: ["ana@acme-co.test", "bo@acme-co.test", "stranger@acme-co.test"], companyId: co.id });
    expect(out.map((o) => [o.email, o.result])).toEqual([["ana@acme-co.test", "created"], ["bo@acme-co.test", "suppressed"], ["stranger@acme-co.test", "error"]]); expect(calls).toHaveLength(1);   // adding made no Hunter call
    const [p] = await db.select().from(prospects); expect(p).toMatchObject({ emailNormalized: "ana@acme-co.test", companyId: co.id, designation: "VP Marketing" }); expect(p.sourceNote).toMatch(/Hunter.*valid.*not verified by you/);
    expect((await addContacts(c, { domain: "acme-co.test", emails: ["ana@acme-co.test"], companyId: co.id }))[0].result).toBe("existing"); expect(await db.select().from(prospects)).toHaveLength(1);
  });
  it("the account check is free and reports searches left; a bad key is explained", async () => {
    expect(await testHunter(ENV, hunter().f)).toMatchObject({ ok: true, searchesLeft: 22, message: expect.stringContaining("Free") }); expect(await testHunter({} as NodeJS.ProcessEnv)).toMatchObject({ configured: false });
    expect((await testHunter(ENV, mock(() => json({}, 401)).f)).message).toMatch(/rejected/); void createProspect;
  });
});
