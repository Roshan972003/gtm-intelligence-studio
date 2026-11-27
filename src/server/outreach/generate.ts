import { and, eq } from "drizzle-orm";
import { outreachDrafts, outreachPackages, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { logEvent } from "../services/activity";
import { dbAiStore, getAiProvider } from "../ai/provider";
import { AiError, type AiProvider, type AiResult } from "@/lib/ai/provider";
import { runStructured, type AiStore } from "@/lib/ai/run";
import { fingerprint } from "@/lib/instructions/hash";
import "@/lib/outreach/mock-behaviours";
import { critiquePrompts, generatePrompts, refinePrompts, type CritiqueInput, type GenerateInput } from "@/lib/outreach/prompts";
import { CritiqueOutputSchema, GenerateOutputSchema, PROMPT_VERSIONS, RefineOutputSchema, STRATEGIES, channelOf, isConditionalKind, type AssetKind, type AssetRequest, type Candidate, type CritiqueItem, type StrategyId } from "@/lib/outreach/schemas";
import type { Evaluation } from "@/lib/outreach/score";
import { buildContext, type ContextInput, type OutreachContext, type Readiness } from "./context";
import { evaluateText, refsToIds, withSignature, type StoredClaim } from "./evaluate";
import { insertVersion } from "./drafts";
import { getOutreachSettings, type OutreachSettings } from "./settings";

export type PackageInput = Omit<ContextInput, "kinds" | "provider"> & { kinds?: AssetKind[]; variations?: number; forceRefresh?: boolean; refine?: boolean; /** first email slot number (adding a variation later continues the numbering) */ startSlot?: number; /** openings of existing drafts the new candidate must NOT resemble */ differFrom?: string[] };
export type Counters = { aiCalls: number; aiCacheHits: number; inputTokens: number; outputTokens: number; costUsd: number | null; budget: number };
export type GenerationDeps = { provider: AiProvider; store: AiStore; signal?: AbortSignal; onStage?: (stage: "preparing" | "generating" | "evaluating" | "refining") => Promise<void> | void };
export type PackageResult =
  | { ok: false; blocked: true; readiness: Readiness; counters: Counters }
  | { ok: true; packageId: string; draftIds: string[]; counters: Counters; noEligibleDraft: boolean; simulated: boolean; readiness: Readiness; notes: string[] };

/** Em/en dashes used as punctuation become commas; hyphenated words are untouched. */
export const plainDashes = (t: string) => t.replace(/\s*[—–]\s*/g, ", ").replace(/,\s*,/g, ",");

const ANGLES = [
  "The honest research note: one modest reason you chose THEM (their role, or one eligible evidence item), one plain line about who you are and what you are trying to learn (still figuring it out; do not say \"I'm not selling anything\"), then ONE open question about how they handle a real piece of their work today.",
  "The curious peer: open with a genuine, specific curiosity about how people in their role deal with one concrete task (use eligible evidence only if it really fits), admit what you do not know, ask what is clumsy or slow about it, and make a one-line reply feel enough.",
  "The short and human: 3-4 sentences. Lead with the question in plain words, then one honest line on why you are asking and that you are listening, not pitching. No scene-setting.",
];
const extraAngle = (n: number) => `Another materially different angle (#${n}) – e.g. peer-style curiosity, a hedged workflow question or a feedback request. Must not resemble the other emails.`;

export function planAssets(kinds: AssetKind[], variations: number, s: OutreachSettings, startSlot = 1): AssetRequest[] {
  const out: AssetRequest[] = []; const uniq = [...new Set(kinds.length ? kinds : (["email"] as AssetKind[]))];
  for (const k of uniq) {
    if (k === "email") for (let n = startSlot; n < startSlot + variations; n++) out.push({ key: `email:${n}`, kind: k, channel: "email", slot: n, angle: ANGLES[n - 1] ?? extraAngle(n), conditional: false });
    else out.push({ key: k, kind: k, channel: channelOf(k), slot: 1, angle: k === "linkedin_connection" ? "A short connection note: a reason to connect, no pitch, a question is optional." : k.endsWith("followup") ? "A brief, conditional follow-up that does not claim any earlier message was sent or answered." : "A conversational LinkedIn message written for the channel (not a shortened email).", conditional: isConditionalKind(k) });
  }
  void s; return out;
}
const maxCharsFor = (k: AssetKind, s: OutreachSettings) => (k === "linkedin_connection" ? s.linkedinConnectionChars : channelOf(k) === "linkedin" ? s.linkedinMessageChars : null);

/** Everything that determines the model's output, so the persistent cache is invalidated by ANY relevant change (instructions, evidence, context, strategy, objective, channel, config). */
export const cacheSaltFor = (ctx: OutreachContext, o: { strategy: string; assets: AssetRequest[]; s: OutreachSettings; purpose: string }) =>
  fingerprint(JSON.stringify([o.purpose, ctx.effective.resolution.contentHash, ctx.allow.hash, ctx.contextVersion, o.strategy, ctx.primaryQuestion?.text ?? "", ctx.objectives, o.assets.map((a) => `${a.key}:${a.slot}`), o.s.maxOutputTokens, o.s.linkedinConnectionChars, o.s.linkedinMessageChars, ctx.instructionMode, ctx.signature.complete]));

const addUsage = (n: Counters, r: AiResult<unknown>) => { if (r.cached) n.aiCacheHits++; else { n.aiCalls++; n.inputTokens += r.usage.inputTokens; n.outputTokens += r.usage.outputTokens; n.costUsd = n.costUsd === null || r.usage.costUsd === null ? null : n.costUsd + r.usage.costUsd; } };
const newCounters = (budget: number): Counters => ({ aiCalls: 0, aiCacheHits: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, budget });

export function toGenerateInput(ctx: OutreachContext, assets: AssetRequest[], s: OutreachSettings, strategy: StrategyId): GenerateInput {
  const p = ctx.prospect; const sv = ctx.sender;
  return {
    recipient: { firstName: p.firstName?.trim() || p.displayName?.trim().split(/\s+/)[0] || null, role: p.designation, department: p.department, seniority: p.seniority, individualContext: ctx.allow.items.filter((e) => e.scope === "prospect").map((e) => e.claim).slice(0, 4) },
    company: { name: ctx.company?.name ?? "", industry: ctx.company?.industry ?? null, summary: ctx.company?.description?.slice(0, 280) ?? null },
    sender: sv ? { name: sv.name, designation: sv.designation, organisation: sv.organisation, affiliation: sv.affiliation, intro: sv.intro, approvedClaims: sv.approvedClaims } : null,
    businessContext: ctx.businessText.slice(0, 2500), evidence: ctx.allow.items.map((e) => ({ ref: e.ref, scope: e.scope, category: e.category, claim: e.claim, excerpt: e.excerpt, tier: e.tier === "user_supplied" ? "user-supplied (unverified)" : e.tier === "verified" ? "verified by the user" : "source-backed (automated match only)" })),
    hypotheses: ctx.hypotheses.map((h) => ({ ref: h.ref, statement: h.statement })), primaryQuestion: ctx.primaryQuestion?.text ?? null, discoveryObjectives: ctx.objectives,
    strategy: { recommended: strategy, candidates: ctx.strategies.filter((x) => x.eligible).slice(0, 4).map((x) => ({ strategy: x.strategy, why: x.why })) },
    assets: assets.map((a) => ({ ...a, maxChars: maxCharsFor(a.kind, s) })), history: { priorOutreachRecorded: ctx.history.priorOutreachRecorded }, exploratory: ctx.exploratory, extraAngles: [],
  };
}
const critiqueInput = (ctx: OutreachContext, g: GenerateInput, drafts: CritiqueInput["drafts"]): CritiqueInput => ({ recipient: g.recipient, company: g.company, sender: g.sender, businessContext: g.businessContext, evidence: g.evidence, primaryQuestion: g.primaryQuestion, discoveryObjectives: g.discoveryObjectives, drafts });

type Scored = { cand: Candidate; asset: AssetRequest; body: string; claims: StoredClaim[]; evaluation: Evaluation; critique: CritiqueItem | null };
const better = (a: Evaluation, b: Evaluation) => (a.blocking !== b.blocking ? !a.blocking : a.score !== b.score ? a.score > b.score : false);

/**
 * Generate an outreach package for ONE prospect. Standard budget: 1 combined strategy+candidate call, 1 independent critique call, and (only when the recommended draft
 * is below threshold) 1 refinement + 1 re-evaluation call – never more than `maxAiCallsPerPackage`. Blocked/suppressed prospects produce NO draft. All AI output is untrusted
 * until it passes deterministic validation.
 */
export async function generatePackage(c: Ctx, input: PackageInput, deps?: Partial<GenerationDeps>): Promise<PackageResult> {
  const settings = await getOutreachSettings(c);
  let provider: AiProvider; try { provider = deps?.provider ?? (await getAiProvider(c)); } catch (e) { throw new DomainError("validation", e instanceof Error ? e.message : "AI provider unavailable"); }
  const store = deps?.store ?? dbAiStore(c); const signal = deps?.signal; const kinds = input.kinds?.length ? input.kinds : (["email"] as AssetKind[]);
  const budget = settings.maxAiCallsPerPackage; const counters = newCounters(budget); const notes: string[] = [];
  await deps?.onStage?.("preparing");
  const ctx = await buildContext(c, { ...input, kinds, provider });
  const readiness = ctx.readiness;
  if (!readiness.canGenerate) { await logEvent(c.db, c, { entityType: "prospect", entityId: ctx.prospect.id, companyId: ctx.company?.id ?? null, type: "outreach.blocked", summary: "Outreach generation blocked", meta: { reasons: readiness.items.filter((x) => x.severity === "block" || x.severity === "info_needed").map((x) => x.code) } }); return { ok: false, blocked: true, readiness, counters }; }
  const usableKinds = kinds.filter((k) => readiness.usableChannels.includes(channelOf(k)));
  if (!usableKinds.length) return { ok: false, blocked: true, readiness, counters };
  const variations = Math.max(1, Math.min(input.variations ?? settings.variations, 6)); const assets = planAssets(usableKinds, variations, settings, input.startSlot ?? 1);
  const chosen: StrategyId = input.strategy && input.strategy !== "auto" && (STRATEGIES as readonly string[]).includes(input.strategy) && ctx.strategies.find((x) => x.strategy === input.strategy)?.eligible ? (input.strategy as StrategyId) : (ctx.strategies.find((x) => x.eligible)?.strategy ?? "discovery");
  if (input.strategy && input.strategy !== "auto" && chosen !== input.strategy) notes.push(`The strategy “${input.strategy}” is not eligible for this sender/recipient; “${chosen}” was used instead.`);
  const gi = { ...toGenerateInput(ctx, assets, settings, chosen), extraAngles: (input.differFrom ?? []).map((t) => t.slice(0, 200)).slice(0, 6) };

  // ---- call 1: combined strategy + candidate generation ----
  await deps?.onStage?.("generating");
  const g = generatePrompts({ instructionsText: ctx.instructionText, input: gi, genericPhrases: settings.genericPhrases });
  const gen: AiResult<ReturnType<typeof GenerateOutputSchema.parse>> = await runStructured({ agent: "outreach.generate", ...g, schema: GenerateOutputSchema, maxOutputTokens: settings.maxOutputTokens, timeoutMs: settings.aiTimeoutMs, forceRefresh: input.forceRefresh, cacheSalt: cacheSaltFor(ctx, { strategy: chosen, assets, s: settings, purpose: "gen" }) }, provider, { store, signal });
  addUsage(counters, gen);
  for (const x of gen.data.candidates) { x.body = plainDashes(x.body); if (x.subject) x.subject = plainDashes(x.subject); if (x.assetKey.startsWith("email_followup") && ctx.history.lastSubject) x.subject = ctx.history.lastSubject;   // a follow-up keeps the first email's subject (never Re:/Fwd:)
   x.claims = x.claims.map((cl) => ({ ...cl, excerpt: plainDashes(cl.excerpt) })); }   // em/en dashes read as machine-written; claims keep matching the body

  // ---- deterministic validation of every candidate (AI output is untrusted) ----
  await deps?.onStage?.("evaluating");
  const byKey = new Map(gen.data.candidates.map((x) => [x.assetKey, x])); const scored: Scored[] = [];
  const prepared = assets.map((a) => {
    const cand = byKey.get(a.key); if (!cand) { notes.push(`The model returned no candidate for “${a.key}”.`); return null; }
    const body = a.channel === "email" ? withSignature(cand.body, ctx.signature.text) : cand.body.trim();
    return { a, cand, body, claims: refsToIds(cand.claims, ctx) };
  }).filter(Boolean) as { a: AssetRequest; cand: Candidate; body: string; claims: StoredClaim[] }[];

  // ---- call 2: independent critique (one call, all candidates) ----
  let critiques = new Map<string, CritiqueItem>();
  if (prepared.length && counters.aiCalls + 1 <= budget) {
    try {
      const cp = critiquePrompts({ instructionsText: ctx.instructionText, input: critiqueInput(ctx, gi, prepared.map((x) => ({ assetKey: x.a.key, channel: x.a.channel, kind: x.a.kind, subject: x.cand.subject ?? null, body: x.body, claims: x.cand.claims }))) });
      const cr = await runStructured({ agent: "outreach.critique", ...cp, schema: CritiqueOutputSchema, maxOutputTokens: settings.maxOutputTokens, timeoutMs: settings.aiTimeoutMs, forceRefresh: input.forceRefresh, cacheSalt: cacheSaltFor(ctx, { strategy: chosen, assets, s: settings, purpose: "crit" }) + fingerprint(prepared.map((x) => x.body).join("|")) }, provider, { store, signal });
      addUsage(counters, cr); critiques = new Map(cr.data.items.map((x) => [x.assetKey, x]));
    } catch (e) { if (e instanceof AiError && e.code === "cancelled") throw e; notes.push(`The AI critic failed (${e instanceof Error ? e.message : "error"}); drafts are marked as needing review.`); }
  } else if (prepared.length) notes.push("AI budget exhausted before the critique – drafts need review.");
  for (const x of prepared) {
    const critique = critiques.get(x.a.key) ?? null;
    const { evaluation } = evaluateText(ctx, settings, { kind: x.a.kind, channel: x.a.channel, subject: x.cand.subject ?? null, body: x.body, claims: x.claims, conditional: x.a.conditional }, critique, { criticSimulated: provider.simulated });
    scored.push({ cand: x.cand, asset: x.a, body: x.body, claims: x.claims, evaluation, critique });
  }

  // ---- recommendation per kind: highest-scoring NON-blocked candidate (a recommendation, not an automatic choice) ----
  const recommended = new Map<string, Scored>();
  for (const k of new Set(scored.map((x) => x.asset.kind))) { const list = scored.filter((x) => x.asset.kind === k).sort((a, b) => (a.evaluation.blocking === b.evaluation.blocking ? b.evaluation.score - a.evaluation.score || a.asset.slot - b.asset.slot : a.evaluation.blocking ? 1 : -1)); if (list[0]) recommended.set(k, list[0]); }

  // ---- bounded refinement: ONE recommended primary draft, only when justified and within budget ----
  const refinedFor = new Map<string, { s: Scored; evaluation: Evaluation; body: string; claims: StoredClaim[]; subject: string | null; changes: string[]; critique: CritiqueItem | null; adopted: boolean }>();
  const primary = recommended.get("email") ?? [...recommended.values()][0] ?? null;
  const wantsRefine = (input.refine ?? settings.autoRefine) && settings.maxRefineRounds > 0 && primary && !primary.evaluation.hardFailures.some((h) => ["suppressed", "wrong_recipient"].includes(h.id)) && (primary.evaluation.score < settings.qualityThreshold || primary.evaluation.blocking);
  if (wantsRefine && primary && counters.aiCalls + 2 <= budget) {
    await deps?.onStage?.("refining");
    try {
      const weak = [...primary.evaluation.hardFailures, ...primary.evaluation.softWarnings].slice(0, 8).map((i) => ({ severity: i.severity, message: i.message, suggestion: i.fix }));
      const rp = refinePrompts({ instructionsText: ctx.instructionText, input: { ...critiqueInput(ctx, gi, []), target: { assetKey: primary.asset.key, subject: primary.cand.subject ?? null, body: primary.body, claims: primary.cand.claims }, weaknesses: weak, maxChars: maxCharsFor(primary.asset.kind, settings) } });
      const rr = await runStructured({ agent: "outreach.refine", ...rp, schema: RefineOutputSchema, maxOutputTokens: settings.maxOutputTokens, timeoutMs: settings.aiTimeoutMs, forceRefresh: input.forceRefresh, cacheSalt: cacheSaltFor(ctx, { strategy: chosen, assets: [primary.asset], s: settings, purpose: "ref" }) + fingerprint(primary.body) }, provider, { store, signal });
      addUsage(counters, rr); rr.data.body = plainDashes(rr.data.body); if (rr.data.subject) rr.data.subject = plainDashes(rr.data.subject); rr.data.claims = rr.data.claims.map((cl) => ({ ...cl, excerpt: plainDashes(cl.excerpt) }));
      const body2 = primary.asset.channel === "email" ? withSignature(rr.data.body, ctx.signature.text) : rr.data.body.trim(); const claims2 = refsToIds(rr.data.claims, ctx);
      let crit2: CritiqueItem | null = null;
      try {
        const cp2 = critiquePrompts({ instructionsText: ctx.instructionText, input: critiqueInput(ctx, gi, [{ assetKey: primary.asset.key, channel: primary.asset.channel, kind: primary.asset.kind, subject: rr.data.subject ?? null, body: body2, claims: rr.data.claims }]) });
        const c2 = await runStructured({ agent: "outreach.critique", ...cp2, schema: CritiqueOutputSchema, maxOutputTokens: settings.maxOutputTokens, timeoutMs: settings.aiTimeoutMs, forceRefresh: input.forceRefresh, cacheSalt: cacheSaltFor(ctx, { strategy: chosen, assets: [primary.asset], s: settings, purpose: "crit2" }) + fingerprint(body2) }, provider, { store, signal });
        addUsage(counters, c2); crit2 = c2.data.items.find((x) => x.assetKey === primary.asset.key) ?? c2.data.items[0] ?? null;
      } catch (e) { if (e instanceof AiError && e.code === "cancelled") throw e; notes.push("The refinement could not be independently re-evaluated."); }
      const { evaluation: ev2 } = evaluateText(ctx, settings, { kind: primary.asset.kind, channel: primary.asset.channel, subject: rr.data.subject ?? null, body: body2, claims: claims2, conditional: primary.asset.conditional }, crit2, { criticSimulated: provider.simulated });
      // the revision must be genuinely better AND not introduce new hard failures; otherwise the stronger previous version is kept
      const newHard = ev2.hardFailures.filter((h) => !primary.evaluation.hardFailures.some((o) => o.id === h.id)).length;
      const adopted = better(ev2, primary.evaluation) && newHard === 0 && crit2 !== null;
      refinedFor.set(primary.asset.key, { s: primary, evaluation: ev2, body: body2, claims: claims2, subject: rr.data.subject ?? null, changes: rr.data.changes, critique: crit2, adopted });
      notes.push(adopted ? `Refinement improved the recommended draft (${primary.evaluation.score} → ${ev2.score}).` : `Refinement did not improve the draft (${primary.evaluation.score} → ${ev2.score}); the previous version was kept.`);
    } catch (e) { if (e instanceof AiError && e.code === "cancelled") throw e; notes.push(`Refinement failed (${e instanceof Error ? e.message : "error"}); the original draft was kept.`); }
  } else if (wantsRefine) notes.push("AI budget did not allow a refinement round.");

  // ---- persist: package + drafts + immutable versions (ONE transaction: a cancelled/failed run never leaves a partial draft) ----
  if (signal?.aborted) throw new AiError("cancelled", "Cancelled");
  const eff = ctx.effective; const [pkg] = await c.db.transaction(async (tx) => {
    const instructionSnapshot = { compiledText: ctx.instructionText, contentHash: eff.resolution.contentHash, blockIds: eff.resolution.included.map((d) => d.block.id), published: eff.published, draftTesting: ctx.instructionMode === "draft_testing", mode: ctx.instructionMode, temporary: ctx.temporary, unchecked: ctx.rules.unchecked };
    const evidenceSnapshot = { items: ctx.allow.items.map(({ id, ref, tier, claim, excerpt, sourceUrl, sourceTitle, scope, category, confidence, hash, simulated }) => ({ id, ref, tier, claim, excerpt, sourceUrl, sourceTitle, scope, category, confidence, hash, simulated })), excluded: ctx.allow.excluded, hash: ctx.allow.hash };
    const pk = await tx.insert(outreachPackages).values({ workspaceId: c.ws, prospectId: ctx.prospect.id, companyId: ctx.company?.id ?? null, campaignId: input.campaignId ?? null, senderId: ctx.sender?.id ?? null, assets, status: "ready", readiness, instructionRef: eff.ref, instructionSnapshot, temporaryInstructions: ctx.temporary?.text ?? null, evidenceSnapshot, contextVersion: ctx.contextVersion, strategy: { chosen, reasoning: gen.data.strategyReasoning, modelRecommended: gen.data.recommendedStrategy, candidates: ctx.strategies }, primaryQuestion: ctx.primaryQuestion ? { text: ctx.primaryQuestion.text, source: ctx.primaryQuestion.source, label: ctx.primaryQuestion.label, reasons: ctx.primaryQuestion.reasons } : null, config: { variations, kinds: usableKinds, threshold: settings.qualityThreshold, refine: !!wantsRefine, forceRefresh: !!input.forceRefresh }, counters, provider: provider.id, model: gen.model, promptVersions: PROMPT_VERSIONS, simulated: provider.simulated, exploratory: ctx.exploratory, notes }).returning();
    const draftIds: string[] = [];
    for (const x of scored) {
      const refined = refinedFor.get(x.asset.key); const isRec = recommended.get(x.asset.kind) === x; const finalEval = refined?.adopted ? refined.evaluation : x.evaluation;
      const [d] = await tx.insert(outreachDrafts).values({ workspaceId: c.ws, packageId: pk[0].id, prospectId: ctx.prospect.id, companyId: ctx.company?.id ?? null, campaignId: input.campaignId ?? null, senderId: ctx.sender?.id ?? null, channel: x.asset.channel, kind: x.asset.kind, slot: x.asset.slot, label: x.cand.label || null, conditional: x.asset.conditional, isRecommended: isRec, preferred: isRec, status: finalEval.blocking ? "quality_blocked" : finalEval.status, simulated: provider.simulated }).returning();
      const common = { instructionRef: eff.ref, instructionHash: eff.resolution.contentHash, provider: provider.id, model: gen.model, simulated: provider.simulated };
      const v1 = await insertVersion(tx, c, d, { source: "generated", subject: x.cand.subject ?? null, body: x.body, claims: x.claims, evaluation: x.evaluation, strategy: x.cand.strategy, discoveryObjective: x.cand.discoveryObjective, primaryQuestion: x.cand.primaryQuestion, rationale: x.cand.rationale, weaknesses: x.cand.weaknesses, subjectOptions: x.cand.subjectOptions, promptVersion: PROMPT_VERSIONS.generate, createdBy: "ai", ...common });
      let cur = v1.id;
      if (refined) { const v2 = await insertVersion(tx, c, d, { source: "refined", parentVersionId: v1.id, subject: refined.subject, body: refined.body, claims: refined.claims, evaluation: refined.evaluation, strategy: x.cand.strategy, discoveryObjective: x.cand.discoveryObjective, primaryQuestion: x.cand.primaryQuestion, rationale: x.cand.rationale, weaknesses: [], subjectOptions: x.cand.subjectOptions, promptVersion: PROMPT_VERSIONS.refine, createdBy: "ai", note: `${refined.adopted ? "Adopted" : "NOT adopted (not better) – previous version kept"}: ${refined.changes.join("; ") || "no listed changes"}`, ...common }); if (refined.adopted) cur = v2.id; }
      await tx.update(outreachDrafts).set({ currentVersionId: cur }).where(eq(outreachDrafts.id, d.id)); draftIds.push(d.id);
    }
    const noEligible = scored.length === 0 || scored.every((x) => (refinedFor.get(x.asset.key)?.adopted ? refinedFor.get(x.asset.key)!.evaluation : x.evaluation).blocking);
    await tx.update(outreachPackages).set({ status: noEligible ? "no_eligible_draft" : "ready" }).where(eq(outreachPackages.id, pk[0].id));
    await tx.update(prospects).set({ engagementStatus: "outreach_drafted", statusChangedAt: new Date(), statusSource: "system", updatedAt: new Date() }).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, ctx.prospect.id), eq(prospects.engagementStatus, "not_contacted")));
    await logEvent(tx, c, { entityType: "prospect", entityId: ctx.prospect.id, companyId: ctx.company?.id ?? null, type: "outreach.generated", summary: `Outreach package generated (${draftIds.length} draft(s)${provider.simulated ? ", SIMULATED" : ""}) – nothing was sent`, meta: { packageId: pk[0].id, drafts: draftIds.length, simulated: provider.simulated, aiCalls: counters.aiCalls } });
    return [{ ...pk[0], draftIds, noEligible }];
  });
  return { ok: true, packageId: pkg.id, draftIds: pkg.draftIds, counters, noEligibleDraft: pkg.noEligible, simulated: provider.simulated, readiness, notes };
}
