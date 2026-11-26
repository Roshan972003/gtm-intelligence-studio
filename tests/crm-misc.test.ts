import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ctxOf } from "./crm-helpers";
import { createLocalDb, resolveDbMode, ConfigError } from "@/server/db/client";
import { createCompany, listCompanies } from "@/server/services/companies";
import { createProspect } from "@/server/services/prospects";
import { exportCompaniesCsv, exportProspectsCsv, exportCampaignMembersCsv, exportProfileJson } from "@/server/services/export";
import { quickAdd, quickAddLookup } from "@/server/services/quick-add";
import { createCampaign } from "@/server/services/campaigns";
import { suppressProspect } from "@/server/services/suppression";
import { overviewStats } from "@/server/services/dashboard";
import { saveView, listViews, deleteView } from "@/server/services/views";
import { rateLimit, resetRateLimits } from "@/server/services/rate-limit";
import { createFieldDef } from "@/server/services/custom-fields";
import { parseCompanyQuery, parseProspectQuery } from "@/lib/crm/list-query";
import { ensureWorkspace } from "@/server/db/context";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); resetRateLimits(); });

describe("export safety", () => {
  it("neutralises formulas from stored data, honours filters, flags suppression", async () => {
    await createCompany(c, { name: "=HYPERLINK(\"http://evil\")", website: "evil.com", tags: ["x"] });
    await createCompany(c, { name: "Normal", website: "normal.com" });
    const p = await createProspect(c, { email: "a@normal.com", displayName: "+cmd|' /C calc'!A0" }); await suppressProspect(c, p.id, { reason: "stop" });
    const co = await exportCompaniesCsv(c, parseCompanyQuery({ tag: "x" }));
    expect(co.count).toBe(1); expect(co.csv).toContain("'=HYPERLINK"); expect(co.csv).not.toMatch(/(^|,)=HYPERLINK/m);
    const pr = await exportProspectsCsv(c, parseProspectQuery({}));
    expect(pr.csv).toContain("'+cmd"); expect(pr.csv.split("\r\n")[1]).toContain("true"); // suppressed flag present
    expect((await exportProspectsCsv(c, parseProspectQuery({ suppressed: "no" }))).count).toBe(0);
  });
  it("campaign membership and individual profile exports", async () => {
    const camp = await createCampaign(c, { name: "C" }); const p = await createProspect(c, { email: "a@a.com" });
    const { assignToCampaign } = await import("@/server/services/campaigns"); await assignToCampaign(c, camp.id, { prospectIds: [p.id] });
    expect((await exportCampaignMembersCsv(c, camp.id)).count).toBe(1);
    const json = JSON.parse(await exportProfileJson(c, "prospect", p.id)); expect(json.record.id).toBe(p.id); expect(json.activity.length).toBeGreaterThan(0);
  });
  it("includes typed custom field columns", async () => {
    await createFieldDef(c, { entityType: "company", label: "Budget", fieldType: "number" });
    await createCompany(c, { name: "A" }, { custom: { budget: 5 } });
    const { csv } = await exportCompaniesCsv(c, parseCompanyQuery({})); expect(csv).toContain("custom:Budget"); expect(csv.split("\r\n")[1]).toContain("5");
  });
});

describe("quick add", () => {
  it("creates company + prospect in one transaction; preserves raw notes as the source note; email-only and LinkedIn-only", async () => {
    const raw = "Met at conference. They run a D2C brand, seem unhappy with agencies.";
    const r = await quickAdd(c, { channel: "email", companyName: "Acme", website: "acme.com", email: "jane@acme.com", name: "Jane Doe", designation: "CMO", notes: raw });
    expect(r).toMatchObject({ status: "created", companyCreated: true });
    if (r.status !== "created") throw new Error();
    const { getProspect } = await import("@/server/services/prospects"); const { getCompany } = await import("@/server/services/companies");
    expect((await getProspect(c, r.prospectId)).sourceNote).toBe(raw); expect((await getCompany(c, r.companyId!)).sourceNote).toBe(raw);
    expect((await quickAdd(c, { channel: "linkedin", linkedinUrl: "linkedin.com/in/li-only" })).status).toBe("created");
  });
  it("only requires what the channel needs", async () => {
    expect(await quickAdd(c, { channel: "email", email: "a@b.com" })).toMatchObject({ status: "error", fieldErrors: { companyName: expect.any(String) } });
    expect(await quickAdd(c, { channel: "email", companyName: "X" })).toMatchObject({ status: "error", fieldErrors: { email: expect.any(String) } });
    expect(await quickAdd(c, { channel: "linkedin" })).toMatchObject({ status: "error", fieldErrors: { linkedinUrl: expect.any(String) } });
  });
  it("links an existing company by domain; asks before using a similar-name company; detects duplicate prospects; rolls back fully on failure", async () => {
    const co = await createCompany(c, { name: "Acme Analytics", website: "acme-analytics.com" });
    const linked = await quickAdd(c, { channel: "email", companyName: "Whatever", website: "https://www.acme-analytics.com", email: "a@acme-analytics.com" });
    expect(linked).toMatchObject({ status: "created", companyId: co.id, linkedExistingCompany: true });
    const similar = await quickAdd(c, { channel: "email", companyName: "Acme Analytic", email: "b@acme-analytic.com" });
    expect(similar.status).toBe("needs_company_decision");
    expect((await listCompanies(c, parseCompanyQuery({}))).total).toBe(1);
    expect(await quickAdd(c, { channel: "email", companyName: "Acme Analytic", email: "b@acme-analytic.com", companyChoice: { mode: "new" } })).toMatchObject({ status: "created", companyCreated: true });
    const dup = await quickAdd(c, { channel: "email", companyName: "Brand New Co", website: "brandnew.com", email: "B@acme-analytic.com" });
    expect(dup.status).toBe("duplicate");
    expect((await listCompanies(c, parseCompanyQuery({ q: "brand new" }))).total).toBe(0); // company creation rolled back with the failed prospect
  });
  it("lookup is read-only and reports definitive/similar matches", async () => {
    await createCompany(c, { name: "Acme", website: "acme.com" }); await createProspect(c, { email: "a@acme.com" });
    const r = await quickAddLookup(c, { companyName: "Acme", website: "acme.com", email: "a@acme.com" });
    expect(r.company?.definitive?.name).toBe("Acme"); expect(r.prospect?.definitive?.reason).toBe("email");
  });
  it("rate limits bursts", async () => {
    expect(() => { for (let i = 0; i < 5; i++) rateLimit("k", 3, 1000, 0); }).toThrow(/Too many requests/);
    rateLimit("k2", 3, 1000, 0); rateLimit("k2", 3, 1000, 5000);
  });
});

describe("dashboard and saved views", () => {
  it("shows only real persisted numbers", async () => {
    let s = await overviewStats(c); expect(s).toMatchObject({ companies: 0, prospects: 0, withEmail: 0, suppressed: 0, researchReady: 0 });
    const co = await createCompany(c, { name: "Acme", website: "acme.com", industry: "x", description: "d", sizeRange: "1-10", headquarters: "NYC" });
    await createProspect(c, { email: "a@acme.com", displayName: "A", designation: "CMO", companyId: co.id, outreachReason: "r", discoveryObjectives: "o", notes: "n" });
    await createProspect(c, { linkedinUrl: "linkedin.com/in/bb-test" });
    const p3 = await createProspect(c, { email: "z@z.com" }); await suppressProspect(c, p3.id, { reason: "stop" });
    s = await overviewStats(c);
    expect(s).toMatchObject({ companies: 1, prospects: 3, withEmail: 2, withLinkedin: 1, suppressed: 1, researchReady: 1, needsInfo: 2 });
    expect(s.recentActivity.length).toBeGreaterThan(0); expect(s.recentCompanies[0].name).toBe("Acme");
  });
  it("saved views CRUD with unique names", async () => {
    await saveView(c, "company", "Hot SaaS", { params: "industry=SaaS&priority=high" });
    await expect(saveView(c, "company", "hot saas", { params: "" })).rejects.toMatchObject({ code: "duplicate" });
    const [v] = await listViews(c, "company"); expect(v.config).toMatchObject({ params: "industry=SaaS&priority=high" });
    await deleteView(c, v.id); expect(await listViews(c, "company")).toHaveLength(0);
  });
});

describe("persistence & deployment guards", () => {
  let dir: string;
  afterAll(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });
  it("local PGlite on disk survives close + reopen (restart) with constraints intact", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "gtm-pg-"));
    const d1 = await createLocalDb(dir); const w = await ensureWorkspace(d1);
    const ctx1 = { db: d1, ws: w, actor: "t" };
    await createCompany(ctx1, { name: "Persisted", website: "persisted.com" });
    await (d1 as unknown as { $client: { close(): Promise<void> } }).$client.close();
    const d2 = await createLocalDb(dir); const ctx2 = { db: d2, ws: await ensureWorkspace(d2), actor: "t" };
    expect(ctx2.ws).toBe(w);
    expect((await listCompanies(ctx2, parseCompanyQuery({}))).rows.map((r) => r.name)).toEqual(["Persisted"]);
    await expect(createCompany(ctx2, { name: "Dup", website: "persisted.com" })).rejects.toMatchObject({ code: "duplicate" });
    await (d2 as unknown as { $client: { close(): Promise<void> } }).$client.close();
  });
  it("starts from a clean checkout: creates missing parent directories for the local database", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "gtm-fresh-")); const nested = path.join(root, "a", "b", "pglite");
    const d = await createLocalDb(nested); expect((await ensureWorkspace(d)).length).toBeGreaterThan(10);
    await (d as unknown as { $client: { close(): Promise<void> } }).$client.close(); await rm(root, { recursive: true, force: true });
  });
  it("production mode refuses to fall back to local storage", () => {
    expect(() => resolveDbMode({ GTM_DEPLOYMENT: "production" } as never)).toThrow(ConfigError);
    expect(resolveDbMode({ GTM_DEPLOYMENT: "production", DATABASE_URL: "postgres://x" } as never)).toBe("postgres");
    expect(resolveDbMode({} as never)).toBe("local"); expect(resolveDbMode({ GTM_DB: "memory" } as never)).toBe("memory");
  });
});
