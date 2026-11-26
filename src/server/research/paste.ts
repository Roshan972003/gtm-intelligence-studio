import { and, eq } from "drizzle-orm";
import { fieldFacts, prospects, researchFindings } from "@/db/schema";
import type { Ctx } from "../db/context";
import { DomainError } from "../services/errors";
import { logEvent } from "../services/activity";
import { addFact } from "../services/provenance";
import { markConflicts } from "./jobs";
import { resolveEffective } from "../services/entity-instructions";
import { rateLimit } from "../services/rate-limit";
import { getResearchSettings } from "./settings";
import { addPastedSource, companyRow } from "./sources";
import { dbAiStore, getAiProvider } from "../ai/provider";
import { runStructured } from "@/lib/ai/run";
import { pastePrompts } from "@/lib/research/prompts";
import { PasteExtractionSchema, PROMPT_VERSIONS, CATEGORY_FIELD, areaOf, FINDING_CATEGORIES, type RawClaim } from "@/lib/research/schemas";
import { verifyClaims, normalizeForMatch, type SourceCtx, type Verified } from "@/lib/research/verify";
import { extractFromText, type Candidate } from "@/lib/crm/smart-paste";
import type { AiProvider } from "@/lib/ai/provider";
import { z } from "zod";

export type PasteItem = { scope: "company" | "prospect"; category: string; claim: string; excerpt: string; confidence: "low" | "medium" | "high" };
export type PastePreviewItem = PasteItem & { status: "accepted" | "flagged" | "rejected"; reasons: string[]; contradictions: { kind: "profile" | "finding"; text: string }[] };
export type PastePreview = { simulated: boolean; provider: string; items: PastePreviewItem[]; deterministic: Candidate[]; truncated: boolean; note: string | null };

export const PasteInputSchema = z.object({ companyId: z.string().uuid(), prospectId: z.string().uuid().nullish(), text: z.string().min(20, "Paste at least a sentence or two.").max(50_000), hint: z.enum(["company", "prospect"]) });
const ItemSchema = z.object({ scope: z.enum(["company", "prospect"]), category: z.enum(FINDING_CATEGORIES), claim: z.string().min(3).max(400), excerpt: z.string().min(1).max(700), confidence: z.enum(["low", "medium", "high"]) });

async function ctxFor(c: Ctx, companyId: string, prospectId: string | null | undefined, text: string) {
  const co = await companyRow(c, companyId);
  const pr = prospectId ? (await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, prospectId))))[0] : null;
  if (prospectId && (!pr || pr.companyId !== co.id)) throw new DomainError("validation", "That prospect is not linked to this company.");
  const src: SourceCtx = { id: "paste", companyId: co.id, url: "paste:", host: "pasted", text, category: "pasted_company", firstParty: false, userSupplied: true, injectionSuspected: false };
  return { co, pr, srcMap: new Map([["paste", src]]), job: { companyId: co.id, companyName: co.name, companyDomain: co.domain, prospect: pr?.displayName ? { name: pr.displayName } : null } };
}
const asClaim = (i: PasteItem): RawClaim => ({ sourceId: "paste", scope: i.scope, category: i.category as RawClaim["category"], claim: i.claim, excerpt: i.excerpt, confidence: i.confidence, relevance: 60 });

/**
 * Smart Paste, AI-assisted. Reads nothing but the pasted text. Returns a REVIEW preview – nothing is stored (apart from the AI cache/log) until the user confirms.
 * Every item is re-verified deterministically against the pasted text; contradictions with existing data are surfaced, never resolved silently.
 */
export async function previewPaste(c: Ctx, raw: unknown, o: { provider?: AiProvider } = {}): Promise<PastePreview> {
  rateLimit(`paste:${c.ws}`, 30, 60_000);
  const i = PasteInputSchema.parse(raw); const { co, pr, srcMap, job } = await ctxFor(c, i.companyId, i.prospectId, i.text);
  const det = extractFromText(i.text);
  let provider; let note: string | null = null;
  try { provider = o.provider ?? (await getAiProvider(c)); } catch (e) { return { simulated: false, provider: "none", items: [], deterministic: det.candidates, truncated: det.truncated, note: `AI extraction unavailable: ${e instanceof Error ? e.message : "no provider"}. Deterministic extraction (emails, URLs, labelled lines) is still shown.` }; }
  const settings = await getResearchSettings(c);
  const eff = await resolveEffective(c, { companyId: co.id, prospectId: pr?.id ?? null, scopes: ["research"] });
  if (eff.resolution.status === "blocked") throw new DomainError("conflict", `Blocked by conflicting mandatory instructions: ${eff.resolution.blockingReasons[0] ?? ""}`);
  const p = pastePrompts({ instructionsText: eff.resolution.compiledText, text: i.text, hint: i.hint, company: { name: co.name }, prospect: pr?.displayName ? { name: pr.displayName } : null });
  const r = await runStructured({ agent: "research.paste", ...p, schema: PasteExtractionSchema, maxOutputTokens: settings.maxOutputTokens, timeoutMs: settings.aiTimeoutMs, cacheSalt: co.id + (pr?.id ?? "") }, provider, { store: dbAiStore(c) });
  const verified = verifyClaims(r.data.items.map((x) => asClaim(x as PasteItem)), srcMap, job);
  const existingFacts = await c.db.select().from(fieldFacts).where(and(eq(fieldFacts.workspaceId, c.ws), eq(fieldFacts.entityId, i.hint === "prospect" && pr ? pr.id : co.id), eq(fieldFacts.isCurrent, true)));
  const existingFindings = await c.db.select().from(researchFindings).where(and(eq(researchFindings.workspaceId, c.ws), eq(researchFindings.companyId, co.id), eq(researchFindings.status, "accepted")));
  const items: PastePreviewItem[] = verified.map((v: Verified) => {
    const x = v.claim; const contradictions: PastePreviewItem["contradictions"] = [];
    const field = (CATEGORY_FIELD as Record<string, string | undefined>)[x.category];
    if (field) { const cur = field in co ? (co as Record<string, unknown>)[field] : pr ? (pr as Record<string, unknown>)[field] : null; if (cur && normalizeForMatch(String(cur)) !== normalizeForMatch(x.claim) && !normalizeForMatch(x.claim).includes(normalizeForMatch(String(cur)))) contradictions.push({ kind: "profile", text: `Your profile says ${field} = "${String(cur)}"` }); }
    for (const f of existingFacts.filter((f) => f.field === field && f.isCurrent)) if (f.verification === "verified" && normalizeForMatch(String(f.value)) !== normalizeForMatch(x.claim)) contradictions.push({ kind: "profile", text: `A VERIFIED fact exists for ${field}: "${String(f.value)}" – it will not be overwritten` });
    for (const f of existingFindings.filter((f) => f.category === x.category && f.scope === x.scope)) if (["identity", "industry", "business_model", "stage", "designation", "department"].includes(x.category) && normalizeForMatch(f.claim) !== normalizeForMatch(x.claim)) contradictions.push({ kind: "finding", text: `Earlier research says: "${f.claim.slice(0, 120)}"` });
    return { scope: x.scope, category: x.category, claim: x.claim, excerpt: x.excerpt, confidence: v.confidence, status: v.status, reasons: v.reasons, contradictions };
  });
  if (provider.simulated) note = "SIMULATED: the mock provider produced this extraction. It is not real AI research and will be stored as simulated, kept out of real intelligence and analytics.";
  return { simulated: provider.simulated, provider: provider.id, items, deterministic: det.candidates, truncated: det.truncated, note };
}

/**
 * Apply confirmed items. The client's claims are NOT trusted: each one is re-verified against the stored pasted text, the original text is preserved as a
 * user-supplied source, findings start unverified, and singleton facts are written in RESEARCH mode (never supersede user-provided or verified values).
 */
export async function applyPaste(c: Ctx, raw: unknown, itemsRaw: unknown, o: { provider?: AiProvider } = {}): Promise<{ stored: number; skipped: number; sourceId: string; individual: number; company: number }> {
  const i = PasteInputSchema.parse(raw); const items = z.array(ItemSchema).max(40).parse(itemsRaw);
  const { co, pr, srcMap, job } = await ctxFor(c, i.companyId, i.prospectId, i.text);
  let provider: AiProvider | null; try { provider = o.provider ?? (await getAiProvider(c)); } catch { provider = null; }
  const simulated = provider?.simulated ?? false;
  const result = await c.db.transaction(async (tx) => {
    const source = await addPastedSource(c, co.id, { text: i.text, kind: i.hint }, tx);
    const sc = srcMap.get("paste")!; sc.id = source.id; sc.text = source.text; const map = new Map([[source.id, sc]]);
    const verified = verifyClaims(items.map((x) => ({ ...asClaim(x as PasteItem), sourceId: source.id })), map, job);
    let stored = 0; let skipped = 0; let individual = 0;
    for (const v of verified) {
      if (v.status === "rejected") { skipped++; continue; }
      const x = v.claim;
      await tx.insert(researchFindings).values({ workspaceId: c.ws, jobId: null, companyId: co.id, prospectId: x.scope === "prospect" ? pr?.id ?? null : null, sourceId: source.id, scope: x.scope, area: areaOf(x.category), category: x.category, findingType: "pasted", claim: x.claim, excerpt: x.excerpt.slice(0, 700), evidenceClass: "user_supplied", confidence: v.confidence, relevance: 60, status: v.status, reasons: v.reasons, promptVersion: PROMPT_VERSIONS.paste, provider: provider?.id ?? "none", model: provider?.defaultModel ?? null, simulated, field: (CATEGORY_FIELD as Record<string, string | undefined>)[x.category] ?? null });
      stored++; if (x.scope === "prospect" && pr) individual++;
      const field = (CATEGORY_FIELD as Record<string, string | undefined>)[x.category];
      if (field && !simulated && v.status === "accepted") { const target = x.scope === "prospect" ? (pr ? { t: "prospect" as const, id: pr.id } : null) : { t: "company" as const, id: co.id }; if (target) await addFact(tx, c, target.t, target.id, { field, value: x.claim, origin: "user_provided", sourceNote: "Pasted text (user-supplied, unverified)", evidenceExcerpt: x.excerpt, confidence: v.confidence }, "research"); }
    }
    await logEvent(tx, c, { entityType: "company", entityId: co.id, companyId: co.id, type: "paste.applied", summary: `Pasted evidence applied (${stored} finding(s))`, origin: "smart_paste", meta: { stored, skipped, simulated } });
    return { stored, skipped, sourceId: source.id, individual, company: stored - individual };
  });
  await markConflicts(c, co.id, simulated);          // contradicting pasted/researched claims are grouped for review, never auto-resolved
  return result;
}
