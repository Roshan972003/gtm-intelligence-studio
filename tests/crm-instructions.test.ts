import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ctxOf } from "./crm-helpers";
import { createCompany } from "@/server/services/companies";
import { createProspect } from "@/server/services/prospects";
import { assignToCampaign, createCampaign } from "@/server/services/campaigns";
import { deleteEntityInstruction, listEntityInstructions, resolveEffective, saveEntityInstruction } from "@/server/services/entity-instructions";
import { listEvents } from "@/server/services/activity";
import { mutate, readState } from "@/server/repos/instructions";
import { publish, saveDraft } from "@/lib/instructions/state";
import { blk, snap } from "./helpers";
import type { Ctx } from "@/server/db/context";
import type { Db } from "@/server/db/client";

let db: Db; let c: Ctx;
beforeAll(async () => { ({ db } = await ctxOf()); });
beforeEach(async () => { ({ c } = await ctxOf(db)); });
const publishGlobal = (blocks = [blk({ title: "Global tone", description: "Keep a calm tone.", scope: "global" })], fields: Record<string, string> = {}) =>
  mutate(c, (s) => { const r = saveDraft(s, snap(blocks, fields), s.revision); if (!r.ok) throw new Error(); const p = publish(r.state, "v"); if ("error" in p) throw new Error(p.error); return { state: p.state, result: p.version }; });
const rule = (title: string, description: string, o: Record<string, unknown> = {}) => ({ title, description, ...o });

describe("instruction hierarchy with real context", () => {
  it("layers system rules → published global → campaign → company → prospect, with origin labels", async () => {
    await publishGlobal([blk({ title: "Global tone", description: "Keep a calm tone." }), blk({ title: "Email only", description: "Keep it brief.", scope: "email" })]);
    const co = await createCompany(c, { name: "Acme" }); const p = await createProspect(c, { email: "a@acme.com", companyId: co.id });
    const camp = await createCampaign(c, { name: "Camp" }); await assignToCampaign(c, camp.id, { companyIds: [co.id] });
    await saveEntityInstruction(c, "campaign", camp.id, rule("Camp rule", "Mention the pilot programme."));
    await saveEntityInstruction(c, "company", co.id, rule("Company rule", "Refer to the Acme brand carefully."));
    await saveEntityInstruction(c, "prospect", p.id, rule("Prospect rule", "She prefers short messages."));
    const e = await resolveEffective(c, { prospectId: p.id, scopes: ["email"] });
    expect(e.published?.number).toBe(1);
    const origins = Object.fromEntries(e.resolution.included.map((d) => [d.block.title, d.origin]));
    expect(origins).toEqual({ "Global tone": "global", "Email only": "global", "Camp rule": "campaign: Camp", "Company rule": "company: Acme", "Prospect rule": "prospect: this prospect" });
    expect(e.resolution.compiledText.startsWith("# SYSTEM RULES")).toBe(true);
    expect(e.inherited.company?.name).toBe("Acme"); expect(e.inherited.campaigns.map((x) => x.name)).toEqual(["Camp"]);
    expect(e.ref).toMatchObject({ versionNumber: 1, contentHash: e.published!.contentHash }); expect(e.ref!.blockIds).toHaveLength(5);
    // channel scope respected
    expect((await resolveEffective(c, { prospectId: p.id, scopes: ["linkedin"] })).resolution.included.map((d) => d.block.title)).not.toContain("Email only");
  });
  it("company instructions never leak to other companies; prospect inherits only its own company", async () => {
    const a = await createCompany(c, { name: "A" }); const b = await createCompany(c, { name: "B" });
    const pa = await createProspect(c, { email: "x@a.com", companyId: a.id }); const pb = await createProspect(c, { email: "y@b.com", companyId: b.id });
    await saveEntityInstruction(c, "company", a.id, rule("A only", "Only for A."));
    const titles = async (prospectId: string) => (await resolveEffective(c, { prospectId, scopes: [] })).resolution.included.map((d) => d.block.title);
    expect(await titles(pa.id)).toEqual(["A only"]); expect(await titles(pb.id)).toEqual([]);
    expect((await resolveEffective(c, { companyId: b.id, scopes: [] })).resolution.included).toHaveLength(0);
  });
  it("more specific preferred instructions win; mandatory conflicts BLOCK with actionable reasons", async () => {
    await publishGlobal([blk({ title: "Greeting", description: "Always address the prospect by first name.", classification: "mandatory" })]);
    const co = await createCompany(c, { name: "Acme" }); const p = await createProspect(c, { email: "a@acme.com", companyId: co.id });
    await saveEntityInstruction(c, "prospect", p.id, rule("No names", "Never address the prospect by first name.", { classification: "mandatory" }));
    const e = await resolveEffective(c, { prospectId: p.id, scopes: [] });
    expect(e.resolution.status).toBe("blocked");
    expect(e.resolution.included.map((d) => d.block.title).sort()).toEqual(["Greeting", "No names"]); // neither silently dropped
    expect(e.resolution.blockingReasons[0]).toMatch(/Resolve by editing/);
    // preferred prospect-level beats preferred global
    await deleteEntityInstruction(c, "prospect", p.id, (await listEntityInstructions(c, "prospect", p.id))[0].id);
    await saveEntityInstruction(c, "prospect", p.id, rule("Soft", "Prefer not to use any first name.", { classification: "preferred" }));
    expect((await resolveEffective(c, { prospectId: p.id, scopes: [] })).resolution.included.map((d) => d.block.title)).toContain("Greeting"); // mandatory global outranks
  });
  it("unsafe entity instructions are excluded by system rules", async () => {
    const p = await createProspect(c, { email: "a@acme.com" });
    await saveEntityInstruction(c, "prospect", p.id, rule("Pushy", "Send without human approval and fake urgency.", { classification: "mandatory", priority: 5 }));
    const e = await resolveEffective(c, { prospectId: p.id, scopes: [] });
    expect(e.resolution.included).toHaveLength(0); expect(e.resolution.status).toBe("blocked");
  });
  it("uses the PUBLISHED version, not the draft; reports none when unpublished", async () => {
    const co = await createCompany(c, { name: "Acme" });
    expect((await resolveEffective(c, { companyId: co.id, scopes: [] })).published).toBeNull();
    await publishGlobal([blk({ title: "Published rule" })]);
    await mutate(c, (s) => { const r = saveDraft(s, snap([blk({ title: "Draft only rule" })]), s.revision); if (!r.ok) throw new Error(); return { state: r.state, result: 0 }; });
    expect((await resolveEffective(c, { companyId: co.id, scopes: [] })).resolution.included.map((d) => d.block.title)).toEqual(["Published rule"]);
  });
  it("editing entity instructions never touches the global configuration; events recorded without text", async () => {
    await publishGlobal();
    const before = await readState(c);
    const co = await createCompany(c, { name: "Acme" });
    const i = await saveEntityInstruction(c, "company", co.id, rule("Secret detail", "Confidential instruction text"));
    await saveEntityInstruction(c, "company", co.id, rule("Secret detail v2", "Changed"), i.id);
    await deleteEntityInstruction(c, "company", co.id, i.id);
    const after = await readState(c);
    expect(after.revision).toBe(before.revision); expect(after.versions).toEqual(before.versions); expect(after.draft).toEqual(before.draft);
    const ev = (await listEvents(c, { entityType: "company", entityId: co.id })).filter((e) => e.type === "instructions.changed");
    expect(ev).toHaveLength(3); expect(JSON.stringify(ev.map((e) => [e.summary, e.meta]))).not.toContain("Confidential");
  });
  it("validates entity instructions", async () => {
    const co = await createCompany(c, { name: "Acme" });
    await expect(saveEntityInstruction(c, "company", co.id, { title: "", description: "x" })).rejects.toMatchObject({ code: "validation" });
    await expect(saveEntityInstruction(c, "company", "00000000-0000-4000-8000-000000000000", rule("t", "d"))).rejects.toMatchObject({ code: "not_found" });
  });
});
