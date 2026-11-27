import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addMessage, accountContext, listThreads } from "@/server/conversations/service";
import { quickSearch } from "@/server/services/search";
import { readability } from "@/lib/outreach/readability";
import { INTENT_TABS } from "@/lib/discovery/classify";
import { createCompany } from "@/server/services/companies";
import { createProspect } from "@/server/services/prospects";
import { setProspectsArchived } from "@/server/services/prospects";
import { suppressProspect } from "@/server/services/suppression";
import { otherWorkspace } from "./db";
import { ctxOf } from "./crm-helpers";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });

describe("composer readability", () => {
  it("rates plain short sentences easy and dense jargon harder, and ignores URLs", () => {
    const easy = readability("How do you plan campaigns today? I'm just trying to learn. A line is plenty."); const dense = readability("Operationalising multichannel orchestration necessitates comprehensive interdepartmental synchronisation methodologies throughout organisational hierarchies.");
    expect(easy.label).toMatch(/easy/); expect(dense.label).toBe("dense"); expect(dense.grade).toBeGreaterThan(easy.grade); expect(readability("").words).toBe(0); expect(readability("see https://example.com/some/very/long/path/that/should/not/count").words).toBe(2);
  });
});

describe("command-bar search", () => {
  it("finds active prospects and companies in this workspace only, hides archived ones, and ignores very short queries", async () => {
    const co = await createCompany(c, { name: "Northwind Labs", website: "https://northwind-labs.test" }); const p = await createProspect(c, { firstName: "Nora", lastName: "Wind", email: "nora@northwind-labs.test", designation: "Head of Growth", companyId: co.id });
    const other = await otherWorkspace(db); await createCompany(other, { name: "Northwind Elsewhere", website: "https://elsewhere.test" });
    const r = await quickSearch(c, "north"); expect(r.companies.map((x) => x.name)).toEqual(["Northwind Labs"]); expect(r.prospects.map((x) => x.id)).toEqual([p.id]);   // the match comes via the company name; the other workspace is invisible
    expect((await quickSearch(c, "Nora")).prospects[0]).toMatchObject({ name: "Nora Wind", role: "Head of Growth", company: "Northwind Labs" }); expect(await quickSearch(c, "n")).toEqual({ prospects: [], companies: [] });
    await setProspectsArchived(c, [p.id], true); expect((await quickSearch(c, "Nora")).prospects).toHaveLength(0);
  });
});

describe("inbox intent grouping and account context", () => {
  it("reports the latest response class per thread, maps classes to intent tabs, and shows account context", async () => {
    const co = await createCompany(c, { name: "Acme Fixture", industry: "Retail" }); const p = await createProspect(c, { firstName: "Ana", displayName: "Ana P", email: "ana@acme-fixture.test", designation: "VP Marketing", companyId: co.id });
    const at = new Date(Date.now() - 86_400_000); await addMessage(c, { prospectId: p.id, channel: "email", kind: "sent", body: "hello", occurredAt: new Date(at.getTime() - 3600_000) });
    await addMessage(c, { prospectId: p.id, channel: "email", kind: "reply", body: "We would happily try a pilot.", occurredAt: at }, { responseClass: "pilot_interest", classSource: "ai" });
    const t = (await listThreads(c))[0]; expect(t.cls).toBe("pilot_interest"); const tab = INTENT_TABS.find((x) => (x.classes as readonly string[]).includes(t.cls!))!; expect(tab.key).toBe("interested");
    const ctx = await accountContext(c, p.id); expect(ctx).toMatchObject({ role: "VP Marketing", sends: 1, eligible: true, company: { name: "Acme Fixture" } });
    await suppressProspect(c, p.id, { reason: "asked to stop" }); expect((await accountContext(c, p.id))).toMatchObject({ eligible: false });
    expect(INTENT_TABS.flatMap((x) => x.classes).filter((k, i, a) => a.indexOf(k) !== i)).toEqual([]);   // every class belongs to exactly one tab
  });
});
