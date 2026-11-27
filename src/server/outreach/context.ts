import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { campaigns, companies, intelligenceItems, outreachDrafts, outreachEvents, prospects, researchFindings, researchSources } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { contactEligibility } from "../services/suppression";
import { resolveEffective, type Effective } from "../services/entity-instructions";
import { getResearchSettings } from "../research/settings";
import { getOutreachSettings } from "./settings";
import { defaultSender, getSender, senderView, signatureFor, type SenderRow } from "./senders";
import type { AiProvider } from "@/lib/ai/provider";
import { fingerprint } from "@/lib/instructions/hash";
import type { ExtraBlock } from "@/lib/instructions/resolve";
import type { InstructionBlock, Scope } from "@/lib/instructions/types";
import { buildAllowList, type AllowList, type AllowedEvidence, type FindingForEligibility } from "@/lib/outreach/eligibility";
import { rankQuestions, rankStrategies, type QuestionCandidate, type RankedQuestion, type StrategyCandidate } from "@/lib/outreach/strategy";
import { discoveryObjectives, extractRules, fieldValue, productText, type OutreachRules } from "@/lib/outreach/rules";
import { channelOf, isConditionalKind, type AssetKind, type StrategyId } from "@/lib/outreach/schemas";
import { looksLikeInjection } from "@/lib/research/html";

export type ContextInput = {
  prospectId: string; kinds: AssetKind[]; campaignId?: string | null; senderId?: string | null; temporaryInstructions?: string | null; temporaryMandatory?: boolean; useDraftInstructions?: boolean;
  primaryQuestion?: string | null; strategy?: StrategyId | "auto" | null; userStrategy?: string | null; provider: Pick<AiProvider, "simulated" | "id" | "defaultModel">;
};
export type ReadinessLevel = "ready" | "limited" | "needs_info" | "blocked";
export type ReadinessItem = { code: string; severity: "block" | "info_needed" | "limit" | "ok"; message: string };
export type Readiness = { level: ReadinessLevel; canGenerate: boolean; items: ReadinessItem[]; usableChannels: ("email" | "linkedin")[]; personalisation: "individual" | "company" | "none"; exploratory: boolean; instructionMode: "published" | "draft_testing" | "none"; blockingReasons: string[] };

export type OutreachContext = {
  prospect: typeof prospects.$inferSelect; company: typeof companies.$inferSelect | null; sender: SenderRow | null; signature: { text: string; complete: boolean };
  effective: Effective; instructionText: string; instructionMode: "published" | "draft_testing" | "none"; rules: OutreachRules; businessText: string; objectives: string[]; exploratory: boolean;
  allow: AllowList; hypotheses: { ref: string; statement: string; findingRefs: string[]; id: string }[]; opportunities: { observation: string; refs: string[]; id: string }[];
  questions: RankedQuestion[]; primaryQuestion: RankedQuestion | null; strategies: StrategyCandidate[]; history: { priorOutreachRecorded: boolean; draftCount: number; lastSentAt: Date | null; lastSubject: string | null };
  otherCompanyNames: string[]; suppressed: boolean; suppressionReasons: string[]; contextVersion: string; readiness: Readiness; temporary: { text: string; blockId: string } | null; scopes: Scope[];
};

const scopesFor = (kinds: AssetKind[]): Scope[] => { const s = new Set<Scope>(["customer_discovery"]); for (const k of kinds) { s.add(channelOf(k) === "email" ? "email" : "linkedin"); if (isConditionalKind(k)) s.add("follow_up"); } return [...s]; };
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + "…");

/** User-supplied profile text, offered as USER-SUPPLIED (unverified) evidence – classification is preserved, never promoted. Achievements are deliberately not offered. */
function profileEvidence(p: typeof prospects.$inferSelect, co: typeof companies.$inferSelect | null) {
  const items: FindingForEligibilityLike[] = [];
  const add = (scope: "company" | "prospect", id: string, category: string, text: string | null | undefined) => { const t = (text ?? "").trim(); if (t.length < 12 || looksLikeInjection(t)) return; items.push({ id, scope, category, claim: clip(t, 280), excerpt: clip(t, 300) }); };
  add("prospect", `profile:${p.id}:professionalContext`, "responsibilities", p.professionalContext); add("prospect", `profile:${p.id}:roleResponsibilities`, "responsibilities", p.roleResponsibilities); add("prospect", `profile:${p.id}:background`, "interests", p.background);
  if (co) { add("company", `profile:${co.id}:description`, "identity", co.description); }
  return items;
}
type FindingForEligibilityLike = { id: string; scope: "company" | "prospect"; category: string; claim: string; excerpt: string };

export async function buildContext(c: Ctx, i: ContextInput): Promise<OutreachContext> {
  const [prospect] = await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, i.prospectId)));
  if (!prospect) throw new DomainError("not_found", "Prospect not found");
  const company = prospect.companyId ? (await c.db.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, prospect.companyId))))[0] ?? null : null;
  const settings = await getResearchSettings(c);
  const elig = await contactEligibility(c, prospect.id);
  const sender = i.senderId ? await getSender(c, i.senderId) : await defaultSender(c); const signature = signatureFor(sender);

  // ---- instructions (published unless EXPLICITLY draft-testing) + temporary one-off block ----
  const tmpText = (i.temporaryInstructions ?? "").trim().slice(0, 2000); let temporary: OutreachContext["temporary"] = null; const extraBlocks: ExtraBlock[] = [];
  if (tmpText) {
    const blockId = `tmp:${fingerprint(tmpText)}`; temporary = { text: tmpText, blockId }; const now = new Date().toISOString();
    const block: InstructionBlock = { id: blockId, title: "Temporary generation instructions", description: tmpText, category: "other", scope: "prospect", scopeTarget: prospect.id, priority: 5, enabled: true, classification: i.temporaryMandatory ? "mandatory" : "preferred", createdAt: now, updatedAt: now };
    extraBlocks.push({ block, origin: "temporary (this generation only)" });
  }
  const scopes = scopesFor(i.kinds);
  const effective = await resolveEffective(c, { companyId: company?.id ?? null, prospectId: prospect.id, campaignId: i.campaignId ?? null, scopes, extraBlocks, useDraft: !!i.useDraftInstructions });
  const res = effective.resolution; const instructionMode: OutreachContext["instructionMode"] = i.useDraftInstructions ? "draft_testing" : effective.published ? "published" : "none";
  const rules = extractRules(res); const businessText = productText(res);
  const campaignRows = effective.inherited.campaigns.length ? await c.db.select().from(campaigns).where(and(eq(campaigns.workspaceId, c.ws), inArray(campaigns.id, effective.inherited.campaigns.map((x) => x.id)))) : [];
  const objectives = discoveryObjectives(res, [prospect.discoveryObjectives, ...campaignRows.map((x) => x.discoveryObjective)]);
  const exploratory = !businessText;

  // ---- evidence allow-list (eligible only; simulated only when the generating provider is itself simulated) ----
  const rows = company ? await c.db.select({ f: researchFindings, s: researchSources }).from(researchFindings).leftJoin(researchSources, eq(researchSources.id, researchFindings.sourceId))
    .where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, company.id), or(isNull(researchFindings.prospectId), eq(researchFindings.prospectId, prospect.id)))).orderBy(desc(researchFindings.relevance)).limit(250) : [];
  const findings: FindingForEligibility[] = rows.map(({ f, s }) => ({ id: f.id, companyId: f.companyId, prospectId: f.prospectId, scope: f.scope as "company" | "prospect", area: f.area, category: f.category, claim: f.claim, excerpt: f.excerpt, status: f.status, verification: f.verification, confidence: f.confidence as "low" | "medium" | "high", simulated: f.simulated, evidenceClass: f.evidenceClass, retrievedAt: f.retrievedAt, conflictGroup: f.conflictGroup, preferred: f.preferred, relevance: f.relevance, source: s ? { id: s.id, excluded: s.excluded, injectionSuspected: s.injectionSuspected, firstParty: s.firstParty, userSupplied: s.userSupplied, url: s.url, title: s.title, fetchedAt: s.fetchedAt } : null }));
  const x = { companyId: company?.id ?? "", prospectId: prospect.id, allowSimulated: i.provider.simulated, now: new Date(), freshnessDays: settings.freshnessDays };
  const base = buildAllowList(findings, x, { max: 12, preferCategories: [] });
  // user-supplied profile text as an explicitly labelled tier
  const profile = profileEvidence(prospect, company).map((p, n): AllowedEvidence => ({ id: p.id, ref: `E${base.items.length + n + 1}`, scope: p.scope, category: p.category, claim: p.claim, excerpt: p.excerpt, tier: "user_supplied", confidence: "medium", firstParty: false, sourceUrl: "", sourceTitle: "Your profile notes", relevance: 40, hash: fingerprint(`${p.id}|${p.claim}`), simulated: false }));
  const allow: AllowList = { items: [...base.items, ...profile].slice(0, 14), excluded: [...base.excluded, ...(prospect.achievements?.trim() ? [{ id: `profile:${prospect.id}:achievements`, claim: clip(prospect.achievements, 120), reasons: ["Achievement claims are never used unless verified in research"] }] : [])], hash: "" };
  allow.hash = fingerprint(allow.items.map((e) => e.hash).join("|"));
  const byId = new Map(allow.items.map((e) => [e.id, e]));

  // ---- AI interpretations, restricted to eligible evidence (never rejected / ineligible / simulated-for-real) ----
  const items = company ? await c.db.select().from(intelligenceItems).where(and(eq(intelligenceItems.workspaceId, c.ws), eq(intelligenceItems.companyId, company.id), eq(intelligenceItems.status, "active"), or(isNull(intelligenceItems.prospectId), eq(intelligenceItems.prospectId, prospect.id)))).orderBy(desc(intelligenceItems.score)).limit(60) : [];
  const usable = items.filter((it) => (i.provider.simulated ? true : !it.simulated));
  const refsOf = (ids: unknown) => ((ids as string[]) ?? []).map((id) => byId.get(id)?.ref).filter(Boolean) as string[];
  const allEligible = (it: (typeof items)[number]) => { const ids = (it.evidenceFindingIds as string[]) ?? []; return ids.length > 0 && ids.every((id) => byId.has(id)); };
  const hypotheses = usable.filter((it) => it.kind === "hypothesis" && allEligible(it)).slice(0, 4).map((it) => ({ id: it.id, ref: `H-${it.id.slice(0, 4)}`, statement: clip(String((it.payload as { statement?: string }).statement ?? ""), 300), findingRefs: refsOf(it.evidenceFindingIds) })).filter((h) => h.statement);
  const opportunities = usable.filter((it) => it.kind === "opportunity" && allEligible(it) && (it.payload as { overclaimRisk?: string; suitableForExternalUse?: boolean }).overclaimRisk !== "high" && (it.payload as { suitableForExternalUse?: boolean }).suitableForExternalUse !== false).slice(0, 4).map((it) => ({ id: it.id, observation: clip(String((it.payload as { observation?: string }).observation ?? ""), 300), refs: refsOf(it.evidenceFindingIds) })).filter((o) => o.observation);

  // ---- discovery questions: user's choice > research > campaign > instructions > prospect's own > general ----
  const cands: QuestionCandidate[] = [];
  if (i.primaryQuestion?.trim()) cands.push({ id: "user", text: i.primaryQuestion.trim().slice(0, 400), source: "user" });
  for (const it of usable.filter((q) => q.kind === "question")) { const ids = (it.evidenceFindingIds as string[]) ?? []; if (ids.every((id) => byId.has(id))) cands.push({ id: it.id, text: String((it.payload as { text?: string }).text ?? ""), source: "research", intent: (it.payload as { intent?: string }).intent ?? null, evidenceRefs: refsOf(ids) }); }
  for (const cp of campaignRows) cp.discoveryQuestions.forEach((q, n) => cands.push({ id: `camp:${cp.id}:${n}`, text: q, source: "campaign" }));
  fieldValue(res, "discovery.questions").split("\n").map((s) => s.trim()).filter(Boolean).forEach((q, n) => cands.push({ id: `inst:${n}`, text: q, source: "instructions" }));
  prospect.questions.forEach((q, n) => cands.push({ id: `pq:${n}`, text: q, source: "campaign" }));
  cands.push({ id: "gen:1", text: "How do you plan and coordinate marketing work across channels today?", source: "general", intent: "current_workflow" }, { id: "gen:2", text: "Which tools does your marketing team rely on most day to day?", source: "general", intent: "existing_tools" });
  const settingsOutreach = await getOutreachSettings(c);
  const questions = rankQuestions(cands, { objectivesText: objectives.join("\n"), allowPurchaseIntent: settingsOutreach.allowPurchaseIntentQuestions, role: prospect.designation });
  const primaryQuestion = questions.find((q) => q.usable) ?? null;

  // ---- history ----
  const sent = await c.db.select({ at: outreachEvents.occurredAt, subject: outreachEvents.subject }).from(outreachEvents).where(and(eq(outreachEvents.workspaceId, c.ws), eq(outreachEvents.prospectId, prospect.id), inArray(outreachEvents.type, ["manually_sent", "gmail_sent"]))).orderBy(desc(outreachEvents.occurredAt)).limit(1);
  const draftCount = (await c.db.select({ id: outreachDrafts.id }).from(outreachDrafts).where(and(eq(outreachDrafts.workspaceId, c.ws), eq(outreachDrafts.prospectId, prospect.id), isNull(outreachDrafts.archivedAt)))).length;
  const history = { priorOutreachRecorded: sent.length > 0, draftCount, lastSentAt: sent[0]?.at ?? null, lastSubject: sent[0]?.subject ?? null };

  const top = allow.items[0] ?? null; const individual = allow.items.some((e) => e.scope === "prospect");
  const sv = senderView(sender); const wantsInterview = /interview|pilot/i.test(objectives.join(" "));
  const strategies = rankStrategies({ hasEvidence: allow.items.length > 0, hasIndividualEvidence: individual, topEvidenceRef: top?.ref ?? null, topEvidenceVerified: top?.tier === "verified", objectives, primaryQuestion: primaryQuestion?.text ?? null, senderIsFounder: !!sv && /\b(founder|co-?founder)\b/i.test(sv.designation ?? ""), senderHasPeerContext: !!sv && !!(sv.designation || sv.affiliation), channel: i.kinds.some((k) => channelOf(k) === "email") ? "email" : "linkedin", connected: false, hasHypothesis: hypotheses.length > 0, wantsInterview, userStrategy: i.userStrategy, roleLabel: [prospect.designation, company?.name].filter(Boolean).join(" at ") || null });
  const otherCompanies = await c.db.select({ n: companies.name }).from(companies).where(and(eq(companies.workspaceId, c.ws), isNull(companies.archivedAt))).limit(500);
  const otherCompanyNames = otherCompanies.map((x) => x.n).filter((n) => n && n !== company?.name);

  const readiness = assessReadiness({ prospect, company, elig, effective, instructionMode, allow, exploratory, objectives, history, signature, kinds: i.kinds, sender });
  // only content that can change what is written (not timestamps/status), so identical requests keep hitting the cache
  const contextVersion = fingerprint(JSON.stringify([prospect.id, prospect.firstName, prospect.displayName, prospect.designation, prospect.department, prospect.seniority, company?.id, company?.name, company?.industry, company?.description, allow.hash, res.contentHash, sender ? [sender.id, sender.name, sender.designation, sender.organisation, sender.affiliation, sender.intro, sender.approvedClaims, sender.signature] : null, i.primaryQuestion ?? "", history.priorOutreachRecorded]));
  return { prospect, company, sender, signature, effective, instructionText: res.compiledText, instructionMode, rules, businessText, objectives, exploratory, allow, hypotheses, opportunities, questions, primaryQuestion, strategies, history, otherCompanyNames, suppressed: !elig.eligible, suppressionReasons: elig.reasons, contextVersion, readiness, temporary, scopes };
}

function assessReadiness(o: { prospect: typeof prospects.$inferSelect; company: typeof companies.$inferSelect | null; elig: { eligible: boolean; reasons: string[] }; effective: Effective; instructionMode: OutreachContext["instructionMode"]; allow: AllowList; exploratory: boolean; objectives: string[]; history: OutreachContext["history"]; signature: { complete: boolean }; kinds: AssetKind[]; sender: SenderRow | null }): Readiness {
  const items: ReadinessItem[] = []; const p = o.prospect; const push = (code: string, severity: ReadinessItem["severity"], message: string) => items.push({ code, severity, message });
  if (p.archivedAt) push("archived", "block", "This prospect is archived. Restore it before generating outreach."); if (p.mergedIntoId) push("merged", "block", "This prospect was merged into another record.");
  if (!o.elig.eligible) push("suppressed", "block", `Suppressed – no actionable outreach can be generated. ${o.elig.reasons[0] ?? ""}`.trim());
  if (o.effective.resolution.status === "blocked") push("instructions_blocked", "block", `Mandatory instruction conflict: ${o.effective.resolution.blockingReasons[0] ?? "resolve it in Master Instructions."}`);
  const hasEmail = !!p.emailNormalized; const hasLi = !!p.linkedinCanonical; const wants = new Set(o.kinds.map(channelOf)); const usable: ("email" | "linkedin")[] = [];
  if (hasEmail) usable.push("email"); if (hasLi) usable.push("linkedin");
  if (!hasEmail && !hasLi) push("no_channel", "info_needed", "No email address or LinkedIn profile – add a contact channel to generate usable outreach.");
  else { for (const ch of wants) if (!usable.includes(ch)) push(`no_${ch}`, "info_needed", ch === "email" ? "No email address on file – email drafts cannot be generated." : "No LinkedIn profile on file – LinkedIn drafts cannot be generated."); }
  if (!(p.displayName || p.firstName)) push("no_name", "limit", "No confirmed name – a neutral greeting will be used.");
  if (!o.company) push("no_company", "limit", "No company linked – personalisation will be limited to configured context.");
  const individual = o.allow.items.some((e) => e.scope === "prospect"); const companyLevel = o.allow.items.some((e) => e.scope === "company");
  if (!o.allow.items.length) push("no_evidence", "limit", "No eligible evidence yet – drafts will be honest, general discovery messages (run or review research to personalise)."); else if (!individual) push("company_only", "limit", "No eligible individual-level evidence – personalisation uses company context only (this does not block generation).");
  if (o.allow.excluded.length) push("excluded_evidence", "limit", `${o.allow.excluded.length} research item(s) are not eligible for external use and were excluded.`);
  if (o.exploratory) push("exploratory", "limit", "No product context is configured – drafts are labelled exploratory and make no product statements.");
  if (!o.objectives.length) push("no_objectives", "limit", "No discovery objectives configured – questions are general exploratory suggestions.");
  if (o.instructionMode === "none") push("no_published", "limit", "No published instructions – only entity-level instructions apply."); if (o.instructionMode === "draft_testing") push("draft_testing", "limit", "DRAFT-TESTING instructions in use: output is not eligible for approval.");
  if (!o.signature.complete) push("no_sender", "limit", "No sender profile configured – emails will show a visible signature placeholder.");
  if (o.history.draftCount) push("has_drafts", "limit", `${o.history.draftCount} existing draft(s) for this prospect.`); if (o.history.priorOutreachRecorded) push("prior_outreach", "ok", "Earlier outreach was recorded manually.");
  const blocked = items.some((x) => x.severity === "block"); const needs = items.some((x) => x.severity === "info_needed") && !usable.some((u) => wants.has(u)); const limited = items.some((x) => x.severity === "limit" && x.code !== "has_drafts" && x.code !== "no_sender") || !o.signature.complete;
  const level: ReadinessLevel = blocked ? "blocked" : needs ? "needs_info" : limited ? "limited" : "ready";
  return { level, canGenerate: !blocked && !needs, items, usableChannels: usable, personalisation: individual ? "individual" : companyLevel || o.allow.items.length ? "company" : "none", exploratory: o.exploratory, instructionMode: o.instructionMode, blockingReasons: items.filter((x) => x.severity === "block" || (x.severity === "info_needed" && needs)).map((x) => x.message) };
}
