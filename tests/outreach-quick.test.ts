import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { companies, prospects, researchJobs } from "@/db/schema";
import { startQuickOutreach } from "@/server/outreach/quick";
import { createCompany } from "@/server/services/companies";
import { suppressProspect } from "@/server/services/suppression";
import { ctxOf } from "./crm-helpers";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const go = (o: object = {}) => startQuickOutreach(c, { company: "acme-fixture.test", email: "jane@acme-fixture.test", ...o }, { background: false });

describe("Home quick workflow (contact → research job → generation)", () => {
  it("creates the company and contact once, queues ONE research job, and reuses everything on a repeat", async () => {
    const r = await go({ name: "Jane Doe", context: "Met at a meetup." }); if (r.status !== "started") throw new Error(r.status);
    expect(r).toMatchObject({ existing: false }); expect(r.researchJobId).toBeTruthy();
    const r2 = await go(); if (r2.status !== "started") throw new Error(); expect(r2).toMatchObject({ existing: true, prospectId: r.prospectId, researchJobId: r.researchJobId });   // no duplicate contact, no duplicate research run
    expect(await db.select().from(companies)).toHaveLength(1); expect(await db.select().from(prospects)).toHaveLength(1); expect(await db.select().from(researchJobs)).toHaveLength(1);
    const [p] = await db.select().from(prospects).where(eq(prospects.id, r.prospectId)); expect(p.professionalContext).toBe("Met at a meetup.");
  });
  it("a similar existing company asks the user instead of guessing; the choice is honoured", async () => {
    const co = await createCompany(c, { name: "Acme Analytics" }); const a = await go({ company: "Acme Analytic" }); expect(a.status).toBe("needs_company_decision");
    const b = await go({ company: "Acme Analytic", companyChoice: { mode: "link", companyId: co.id } }); if (b.status !== "started") throw new Error(); expect((await db.select().from(prospects))[0].companyId).toBe(co.id);
  });
  it("validates input and never bypasses suppression (a suppressed contact is refused)", async () => {
    await expect(go({ email: "not-an-email" })).rejects.toThrow(); const r = await go(); if (r.status !== "started") throw new Error(); await suppressProspect(c, r.prospectId, { reason: "asked to stop" });
    await expect(go()).rejects.toThrow(/suppression list/); expect(await db.select().from(prospects)).toHaveLength(1);   // the existing gate refuses; nothing is generated
  });
});
