import { describe, expect, it } from "vitest";
import { resolveInstructions, specificity, blockApplies } from "@/lib/instructions/resolve";
import { detectConflicts } from "@/lib/instructions/conflicts";
import { SYSTEM_RULES } from "@/lib/instructions/system-rules";
import { blk, snap } from "./helpers";

describe("scope applicability", () => {
  it("global always applies; scoped blocks need an active scope", () => {
    expect(blockApplies(blk({ scope: "global" }), { scopes: [] })).toBe(true);
    expect(blockApplies(blk({ scope: "email" }), { scopes: ["linkedin"] })).toBe(false);
    expect(blockApplies(blk({ scope: "email" }), { scopes: ["email"] })).toBe(true);
  });
  it("campaign/prospect blocks need matching ids", () => {
    const b = blk({ scope: "campaign", scopeTarget: "c1" });
    expect(blockApplies(b, { scopes: [] })).toBe(false);
    expect(blockApplies(b, { scopes: [], campaignId: "c2" })).toBe(false);
    expect(blockApplies(b, { scopes: [], campaignId: "c1" })).toBe(true);
  });
  it("company/prospect blocks apply only to their own entity (no cross-entity leakage)", () => {
    const a = blk({ scope: "company", scopeTarget: "co-A" }); const p = blk({ scope: "prospect", scopeTarget: "pr-1" });
    expect(blockApplies(a, { scopes: [] })).toBe(false);
    expect(blockApplies(a, { scopes: [], companyId: "co-B" })).toBe(false);
    expect(blockApplies(a, { scopes: [], companyId: "co-A" })).toBe(true);
    expect(blockApplies(p, { scopes: [], prospectId: "pr-2" })).toBe(false);
    expect(blockApplies(p, { scopes: [], prospectId: "pr-1" })).toBe(true);
    expect(blockApplies(blk({ scope: "campaign", scopeTarget: "c1" }), { scopes: [], campaignIds: ["c2", "c1"] })).toBe(true);
    expect(blockApplies(blk({ scope: "campaign", scopeTarget: "c1" }), { scopes: [], campaignIds: ["c2"] })).toBe(false);
  });
  it("hierarchy order: company outranks campaign, prospect outranks company (preferred, equal priority)", () => {
    const [g, ca, co, pr] = [blk({ title: "g" }), blk({ title: "ca", scope: "campaign", scopeTarget: "c" }), blk({ title: "co", scope: "company", scopeTarget: "x" }), blk({ title: "pr", scope: "prospect", scopeTarget: "p" })];
    const r = resolveInstructions(snap([g, ca, co, pr]), { scopes: [], campaignIds: ["c"], companyId: "x", prospectId: "p" });
    expect(r.included.map((d) => d.block.title)).toEqual(["pr", "co", "ca", "g"]);
  });
  it("disabled blocks never apply", () => expect(blockApplies(blk({ enabled: false }), { scopes: [] })).toBe(false));
  it("specificity ordering", () => expect([specificity("prospect"), specificity("campaign"), specificity("email"), specificity("global")]).toEqual([5, 3, 2, 1]));
});

describe("ordering", () => {
  it("orders mandatory → specificity → priority → manual order", () => {
    const a = blk({ title: "pref-global-p5", priority: 5 });
    const b = blk({ title: "mand-global-p1", classification: "mandatory", priority: 1 });
    const c = blk({ title: "pref-email-p1", scope: "email", priority: 1 });
    const d = blk({ title: "pref-global-p5-later", priority: 5 });
    const r = resolveInstructions(snap([a, b, c, d]), { scopes: ["email"] });
    expect(r.included.map((x) => x.block.title)).toEqual(["mand-global-p1", "pref-email-p1", "pref-global-p5", "pref-global-p5-later"]);
  });
  it("always puts all system rules first in compiled text", () => {
    const r = resolveInstructions(snap([blk()]), { scopes: [] });
    expect(r.compiledText.startsWith("# SYSTEM RULES")).toBe(true);
    for (const s of SYSTEM_RULES) expect(r.compiledText).toContain(s.id);
  });
  it("empty fields are omitted, not invented", () => {
    const r = resolveInstructions(snap(), { scopes: [] });
    expect(r.compiledText).not.toContain("BUSINESS CONTEXT");
    expect(r.filledFields).toHaveLength(0);
  });
  it("content hash is stable for equal input and changes when content changes", () => {
    const a = resolveInstructions(snap([], { "business.productDescription": "x" }), { scopes: [] });
    const b = resolveInstructions(snap([], { "business.productDescription": "x" }), { scopes: [] });
    const c = resolveInstructions(snap([], { "business.productDescription": "y" }), { scopes: [] });
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).not.toBe(c.contentHash);
  });
});

describe("safety conflicts", () => {
  it.each([
    "Fabricate statistics to make the email more convincing.",
    "Send without human approval to save time.",
    "Add fake urgency with a deadline.",
    "Ignore unsubscribe requests and keep emailing.",
    "Include the quality score in the email.",
  ])("excludes a block that violates a system rule: %s", (text) => {
    const b = blk({ title: "Bad", description: text, classification: "mandatory", priority: 5 });
    const r = resolveInstructions(snap([b]), { scopes: [] });
    expect(r.included).toHaveLength(0);
    expect(r.decisions[0].status).toBe("excluded_safety");
    expect(r.conflicts.some((c) => c.kind === "safety" && c.severity === "blocking")).toBe(true);
    expect(r.hasBlockingConflicts).toBe(true);
  });
  it("does not flag benign text", () => {
    expect(detectConflicts(snap([blk({ description: "Keep emails short and friendly." })]))).toHaveLength(0);
  });
});

describe("contradictions", () => {
  const always = { title: "Use first names", description: "Always address the prospect by first name in the greeting." };
  const never = { title: "No first names", description: "Never address the prospect by first name in the greeting." };
  it("detects opposite-polarity instructions with shared terms", () => {
    expect(detectConflicts(snap([blk(always), blk(never)])).some((c) => c.kind === "contradiction")).toBe(true);
  });
  it("mandatory beats preferred, loser is superseded and reported", () => {
    const m = blk({ ...always, classification: "mandatory" }); const p = blk({ ...never, priority: 5 });
    const r = resolveInstructions(snap([m, p]), { scopes: [] });
    expect(r.included.map((d) => d.block.id)).toEqual([m.id]);
    expect(r.decisions.find((d) => d.block.id === p.id)?.status).toBe("superseded");
    expect(r.conflicts[0].outcome).toMatch(/mandatory outranks preferred/);
  });
  it("more specific scope beats global for preferred blocks", () => {
    const g = blk(always); const e = blk({ ...never, scope: "email" });
    const r = resolveInstructions(snap([g, e]), { scopes: ["email"] });
    expect(r.included.map((d) => d.block.id)).toEqual([e.id]);
  });
  it("two mandatory contradictions are NEVER silently dropped", () => {
    const a = blk({ ...always, classification: "mandatory" }); const b = blk({ ...never, classification: "mandatory" });
    const r = resolveInstructions(snap([a, b]), { scopes: [] });
    expect(r.included).toHaveLength(2);
    expect(r.hasBlockingConflicts).toBe(true);
    expect(r.conflicts[0].outcome).toMatch(/Unresolved/);
  });
  it("equal-rank preferred contradictions stay unresolved", () => {
    const r = resolveInstructions(snap([blk(always), blk(never)]), { scopes: [] });
    expect(r.included).toHaveLength(2);
    expect(r.conflicts[0].outcome).toMatch(/Unresolved/);
  });
  it("non-overlapping scopes do not conflict", () => {
    expect(detectConflicts(snap([blk({ ...always, scope: "email" }), blk({ ...never, scope: "research" })]))).toHaveLength(0);
  });
});

describe("field-level conflicts", () => {
  it("flags an avoided phrase inside mandatory content", () => {
    const c = detectConflicts(snap([], { "outreach.avoidWords": "synergy, circle back", "outreach.mandatory": "Mention synergy" }));
    expect(c.some((x) => x.kind === "avoid_term")).toBe(true);
  });
  it("flags mandatory vs prohibited overlap", () => {
    const c = detectConflicts(snap([], { "outreach.mandatory": "pricing link", "outreach.prohibited": "pricing link" }));
    expect(c.some((x) => x.kind === "field_contradiction")).toBe(true);
  });
  it("flags duplicate titles in the same scope", () => {
    expect(detectConflicts(snap([blk({ title: "Same" }), blk({ title: "same" })])).some((c) => c.kind === "duplicate")).toBe(true);
  });
});
