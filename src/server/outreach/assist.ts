import { and, desc, eq, isNull } from "drizzle-orm";
import { copilotMessages, outreachDraftVersions, outreachDrafts } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { rateLimit } from "../services/rate-limit";
import { dbAiStore, getAiProvider } from "../ai/provider";
import type { AiProvider } from "@/lib/ai/provider";
import { runStructured, type AiStore } from "@/lib/ai/run";
import { fingerprint } from "@/lib/instructions/hash";
import "@/lib/outreach/mock-behaviours";
import { copilotPrompts, critiquePrompts, editPrompts } from "@/lib/outreach/prompts";
import { CopilotOutputSchema, CritiqueOutputSchema, EDIT_ACTIONS, EditOutputSchema, type CritiqueItem, type EditAction } from "@/lib/outreach/schemas";
import type { Evaluation } from "@/lib/outreach/score";
import { addVersion, contextForDraft, getDraft, getVersion, type VersionRow } from "./drafts";
import { cacheSaltFor, generatePackage, toGenerateInput, type PackageResult } from "./generate";
import { evaluateText, idsToRefs, refsToIds, withSignature, type StoredClaim } from "./evaluate";
import { getOutreachSettings } from "./settings";
import type { AssetKind } from "@/lib/outreach/schemas";
import { buildContext, type OutreachContext } from "./context";

type Deps = { provider?: AiProvider; store?: AiStore };
const provide = async (c: Ctx, d?: Deps) => { try { return { provider: d?.provider ?? (await getAiProvider(c)), store: d?.store ?? dbAiStore(c) }; } catch (e) { throw new DomainError("validation", e instanceof Error ? e.message : "AI provider unavailable"); } };
const guardRecipient = (ctx: OutreachContext) => { if (ctx.suppressed) throw new DomainError("conflict", "The recipient is suppressed – AI writing assistance is disabled for this prospect."); if (ctx.prospect.archivedAt) throw new DomainError("conflict", "The recipient is archived."); if (ctx.effective.resolution.status === "blocked") throw new DomainError("conflict", `Mandatory instruction conflict: ${ctx.effective.resolution.blockingReasons[0] ?? "resolve it first"}`); };

async function critiqueOne(c: Ctx, ctx: OutreachContext, d: { assetKey: string; channel: string; kind: string; subject: string | null; body: string; claims: StoredClaim[] }, provider: AiProvider, store: AiStore) {
  const s = await getOutreachSettings(c); const g = toGenerateInput(ctx, [], s, "discovery");
  const cp = critiquePrompts({ instructionsText: ctx.instructionText, input: { recipient: g.recipient, company: g.company, sender: g.sender, businessContext: g.businessContext, evidence: g.evidence, primaryQuestion: g.primaryQuestion, discoveryObjectives: g.discoveryObjectives, drafts: [{ assetKey: d.assetKey, channel: d.channel, kind: d.kind, subject: d.subject, body: d.body, claims: idsToRefs(d.claims, ctx) }] } });
  const r = await runStructured({ agent: "outreach.critique", ...cp, schema: CritiqueOutputSchema, maxOutputTokens: s.maxOutputTokens, timeoutMs: s.aiTimeoutMs, cacheSalt: cacheSaltFor(ctx, { strategy: "n/a", assets: [], s, purpose: "crit-one" }) + fingerprint(d.body + (d.subject ?? "")) }, provider, { store });
  return { critique: (r.data.items.find((x) => x.assetKey === d.assetKey) ?? r.data.items[0] ?? null) as CritiqueItem | null, calls: r.cached ? 0 : 1, cached: r.cached };
}

/** Run the independent AI critic on the CURRENT version and refresh its evaluation record (content stays immutable; the evaluation is a re-computable record). */
export async function runCritic(c: Ctx, draftId: string, deps?: Deps) {
  rateLimit(`assist:${c.ws}`, 40, 60_000);
  const d = await getDraft(c, draftId); const v = await getVersion(c, d.currentVersionId!); const { ctx } = await contextForDraft(c, d); guardRecipient(ctx); const { provider, store } = await provide(c, deps); const s = await getOutreachSettings(c);
  const r = await critiqueOne(c, ctx, { assetKey: "current", channel: d.channel, kind: d.kind, subject: v.subject, body: v.body, claims: v.claims as StoredClaim[] }, provider, store);
  const { evaluation } = evaluateText(ctx, s, { kind: d.kind, channel: d.channel as "email" | "linkedin", subject: v.subject, body: v.body, claims: v.claims as StoredClaim[], conditional: d.conditional }, r.critique, { criticSimulated: provider.simulated });
  await c.db.update(outreachDraftVersions).set({ evaluation, score: evaluation.score, blocking: evaluation.blocking }).where(and(eq(outreachDraftVersions.id, v.id), eq(outreachDraftVersions.workspaceId, c.ws)));
  if (d.status !== "approved" && d.status !== "archived" && d.status !== "rejected") await c.db.update(outreachDrafts).set({ status: evaluation.blocking ? "quality_blocked" : d.status === "manually_edited" && !evaluation.blocking ? "manually_edited" : evaluation.status, updatedAt: new Date() }).where(eq(outreachDrafts.id, d.id));
  return { evaluation, aiCalls: r.calls };
}

/* ------------------------------------------------------------------ inline writing assistant ------------------------------------------------------------------ */
export type AiEditInput = { action: EditAction; customInstruction?: string | null; selection?: string | null };
/** Targeted edit. Produces a NEW version (the previous one is kept and recoverable). The result goes through the SAME deterministic checks and an independent AI critique before it is presented. */
export async function aiEditDraft(c: Ctx, draftId: string, i: AiEditInput, deps?: Deps): Promise<{ version: VersionRow; evaluation: Evaluation; changes: string[]; aiCalls: number }> {
  rateLimit(`assist:${c.ws}`, 40, 60_000);
  if (!(EDIT_ACTIONS as readonly string[]).includes(i.action)) throw new DomainError("validation", "Unknown edit action");
  const custom = (i.customInstruction ?? "").trim().slice(0, 600) || null; if (i.action === "custom" && !custom) throw new DomainError("validation", "Describe the change you want.");
  const d = await getDraft(c, draftId); const v = await getVersion(c, d.currentVersionId!); const sel = (i.selection ?? "").trim() || null;
  if (i.action === "rewrite_selection" && !sel) throw new DomainError("validation", "Select the text to rewrite first."); if (sel && !v.body.includes(sel)) throw new DomainError("validation", "The selected text is no longer in the draft.");
  const { ctx } = await contextForDraft(c, d); guardRecipient(ctx); const { provider, store } = await provide(c, deps); const s = await getOutreachSettings(c); const g = toGenerateInput(ctx, [], s, "discovery");
  const claims = v.claims as StoredClaim[];
  const ep = editPrompts({ instructionsText: ctx.instructionText, input: { recipient: g.recipient, company: g.company, sender: g.sender, businessContext: g.businessContext, evidence: g.evidence, primaryQuestion: g.primaryQuestion, discoveryObjectives: g.discoveryObjectives, target: { assetKey: "current", subject: v.subject, body: v.body, claims: idsToRefs(claims, ctx) }, maxChars: d.kind === "linkedin_connection" ? s.linkedinConnectionChars : d.channel === "linkedin" ? s.linkedinMessageChars : null, action: i.action, customInstruction: custom, selection: sel } });
  const r = await runStructured({ agent: "outreach.edit", ...ep, schema: EditOutputSchema, maxOutputTokens: s.maxOutputTokens, timeoutMs: s.aiTimeoutMs, cacheSalt: cacheSaltFor(ctx, { strategy: "n/a", assets: [], s, purpose: "edit" }) + fingerprint(`${v.contentHash}|${i.action}|${custom}|${sel}`) }, provider, { store });
  let calls = r.cached ? 0 : 1;
  const body = d.channel === "email" ? withSignature(r.data.body, ctx.signature.text) : r.data.body.trim(); const subject = d.channel === "email" ? (i.action === "improve_subject" || r.data.subject ? r.data.subject ?? v.subject : v.subject) : null;
  const newClaims = refsToIds(r.data.claims, ctx); const keep = [...newClaims, ...claims.filter((x) => body.includes(x.excerpt))];
  const crit = await critiqueOne(c, ctx, { assetKey: "current", channel: d.channel, kind: d.kind, subject, body, claims: keep }, provider, store).catch(() => ({ critique: null, calls: 0, cached: false })); calls += crit.calls;
  const out = await addVersion(c, draftId, { source: "ai_edit", subject, body, claims: keep, note: `${i.action.replace(/_/g, " ")}${custom ? `: ${custom.slice(0, 120)}` : ""} – ${r.data.changes.join("; ") || "edited"}`, primaryQuestion: r.data.primaryQuestion || null, provider: { id: provider.id, model: r.model, simulated: provider.simulated, promptVersion: ep.promptVersion }, critique: crit.critique });
  return { version: out.version, evaluation: out.evaluation, changes: r.data.changes, aiCalls: calls };
}

/* ------------------------------------------------------------------ additional variations (on demand only) ------------------------------------------------------------------ */
/** One extra email variation: a new generate call (+ critique). Existing openings are passed so the new one must differ. */
export async function addVariation(c: Ctx, prospectId: string, o: { kind?: AssetKind; campaignId?: string | null; senderId?: string | null } = {}, deps?: Deps): Promise<PackageResult> {
  const kind = o.kind ?? "email"; const existing = await c.db.select({ d: outreachDrafts, v: outreachDraftVersions }).from(outreachDrafts).innerJoin(outreachDraftVersions, eq(outreachDraftVersions.id, outreachDrafts.currentVersionId)).where(and(eq(outreachDrafts.workspaceId, c.ws), eq(outreachDrafts.prospectId, prospectId), eq(outreachDrafts.kind, kind), isNull(outreachDrafts.archivedAt)));
  const slot = Math.max(0, ...existing.map((x) => x.d.slot)) + 1; const differ = existing.map((x) => x.v.body.split("\n").filter(Boolean).slice(0, 2).join(" ")).filter(Boolean);
  const origin = existing[0]?.d;
  return generatePackage(c, { prospectId, kinds: [kind], variations: 1, startSlot: kind === "email" ? slot : 1, differFrom: differ, refine: false, campaignId: o.campaignId ?? origin?.campaignId ?? null, senderId: o.senderId ?? origin?.senderId ?? null }, deps);
}

/* ------------------------------------------------------------------ prospect writing copilot ------------------------------------------------------------------ */
export type CopilotRow = typeof copilotMessages.$inferSelect;
export async function copilotHistory(c: Ctx, prospectId: string, limit = 40): Promise<CopilotRow[]> {
  return (await c.db.select().from(copilotMessages).where(and(eq(copilotMessages.workspaceId, c.ws), eq(copilotMessages.prospectId, prospectId))).orderBy(desc(copilotMessages.createdAt)).limit(limit)).reverse();
}

/** Ask the copilot about THIS prospect's draft. History, evidence and instructions are scoped to this prospect only. Proposals change nothing until `applyProposal`. */
export async function copilotAsk(c: Ctx, i: { prospectId: string; draftId?: string | null; question: string }, deps?: Deps): Promise<{ user: CopilotRow; assistant: CopilotRow }> {
  rateLimit(`copilot:${c.ws}`, 30, 60_000);
  const q = i.question.trim().slice(0, 1200); if (q.length < 2) throw new DomainError("validation", "Ask a question.");
  const draft = i.draftId ? await getDraft(c, i.draftId) : null; if (draft && draft.prospectId !== i.prospectId) throw new DomainError("validation", "That draft belongs to another prospect.");
  const v = draft?.currentVersionId ? await getVersion(c, draft.currentVersionId) : null;
  const { provider, store } = await provide(c, deps);
  const { ctx } = draft ? await contextForDraft(c, draft) : { ctx: await buildContext(c, { prospectId: i.prospectId, kinds: ["email"], provider }) };
  guardRecipient(ctx); const s = await getOutreachSettings(c); const g = toGenerateInput(ctx, [], s, "discovery");
  const hist = (await copilotHistory(c, i.prospectId, 10)).map((m) => ({ role: m.role, content: m.content.slice(0, 600) }));
  const ev = v?.evaluation as Evaluation | null;
  const cp = copilotPrompts({ instructionsText: ctx.instructionText, input: { recipient: g.recipient, company: g.company, sender: g.sender, businessContext: g.businessContext, evidence: g.evidence, draft: v && draft ? { subject: v.subject, body: v.body, channel: draft.channel, strategy: v.strategy, rationale: v.rationale, evaluationSummary: ev ? `score ${ev.score}/100 (internal); ${ev.hardFailures.length} hard failure(s); ${ev.softWarnings.length} warning(s)` : null } : null, history: hist, question: q } });
  const [um] = await c.db.insert(copilotMessages).values({ workspaceId: c.ws, prospectId: i.prospectId, draftId: draft?.id ?? null, role: "user", content: q }).returning();
  const r = await runStructured({ agent: "outreach.copilot", ...cp, schema: CopilotOutputSchema, maxOutputTokens: s.maxOutputTokens, timeoutMs: s.aiTimeoutMs, cacheSalt: cacheSaltFor(ctx, { strategy: "n/a", assets: [], s, purpose: "copilot" }) + fingerprint(`${q}|${v?.contentHash}|${hist.length}`) }, provider, { store });
  let proposal: unknown = null;
  if (r.data.proposal && draft && v) {
    const body = draft.channel === "email" ? withSignature(r.data.proposal.body, ctx.signature.text) : r.data.proposal.body.trim(); const subject = draft.channel === "email" ? r.data.proposal.subject ?? v.subject : null;
    const claims = [...refsToIds(r.data.proposal.claims, ctx), ...(v.claims as StoredClaim[]).filter((x) => body.includes(x.excerpt))];
    const { evaluation } = evaluateText(ctx, s, { kind: draft.kind, channel: draft.channel as "email" | "linkedin", subject, body, claims, conditional: draft.conditional }, null, { criticSimulated: provider.simulated });
    proposal = { subject, body, note: r.data.proposal.note, claims, check: { hardFailures: evaluation.hardFailures.map((h) => h.message), warnings: evaluation.softWarnings.length, score: evaluation.score, blocking: evaluation.blocking } };
  }
  const [am] = await c.db.insert(copilotMessages).values({ workspaceId: c.ws, prospectId: i.prospectId, draftId: draft?.id ?? null, role: "assistant", content: r.data.reply, proposal: proposal ?? null, proposalStatus: proposal ? "proposed" : null, simulated: provider.simulated }).returning();
  return { user: um, assistant: am };
}

/** The ONLY way a copilot suggestion changes a draft: an explicit Apply, which creates a new, re-checked version. Proposals that fail hard checks cannot be applied. */
export async function applyProposal(c: Ctx, messageId: string) {
  const [m] = await c.db.select().from(copilotMessages).where(and(eq(copilotMessages.workspaceId, c.ws), eq(copilotMessages.id, messageId)));
  if (!m || !m.proposal || m.proposalStatus !== "proposed" || !m.draftId) throw new DomainError("not_found", "No pending proposal to apply.");
  const p = m.proposal as { subject: string | null; body: string; note: string; claims: StoredClaim[]; check: { blocking: boolean; hardFailures: string[] } };
  if (p.check.blocking) throw new DomainError("conflict", `This proposal fails hard checks and cannot be applied: ${p.check.hardFailures[0] ?? ""}`);
  const out = await addVersion(c, m.draftId, { source: "ai_edit", subject: p.subject, body: p.body, claims: p.claims, note: `Applied copilot proposal${p.note ? `: ${p.note}` : ""}` });
  await c.db.update(copilotMessages).set({ proposalStatus: "applied", appliedVersionId: out.version.id }).where(eq(copilotMessages.id, messageId));
  return out;
}
export async function dismissProposal(c: Ctx, messageId: string) { await c.db.update(copilotMessages).set({ proposalStatus: "dismissed" }).where(and(eq(copilotMessages.workspaceId, c.ws), eq(copilotMessages.id, messageId), eq(copilotMessages.proposalStatus, "proposed"))); }
