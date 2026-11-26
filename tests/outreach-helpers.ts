import { researchFindings, researchSources } from "@/db/schema";
import { createCompany } from "@/server/services/companies";
import { createProspect } from "@/server/services/prospects";
import { mutate } from "@/server/repos/instructions";
import { publish, saveDraft } from "@/lib/instructions/state";
import { saveSender } from "@/server/outreach/senders";
import { blk, snap } from "./helpers";
import { scripted } from "./research-helpers";
import type { Ctx } from "@/server/db/context";
import type { AiProvider } from "@/lib/ai/provider";
import type { GenerateInput, CritiqueInput } from "@/lib/outreach/prompts";
import type { Candidate, CritiqueItem } from "@/lib/outreach/schemas";

export const FOUNDED = "Acme Fixture builds marketing analytics software for retail brands.";
export const WEBINAR = "Acme Fixture hosts a monthly webinar about retail campaign measurement.";

/** A real-looking (non-simulated) company/prospect with eligible source-backed evidence – inserted directly so tests never depend on the research pipeline. */
export async function seed(c: Ctx, o: { evidence?: boolean; sender?: boolean; publishBusiness?: boolean; email?: string | null; linkedin?: string | null } = {}) {
  const co = await createCompany(c, { name: "Acme Fixture", website: "https://acme-fixture.test", industry: "Marketing analytics" });
  const pr = await createProspect(c, { firstName: "Priya", lastName: "Rao", displayName: "Priya Rao", designation: "Head of Marketing", companyId: co.id, email: o.email === undefined ? "priya@acme-fixture.test" : o.email ?? undefined, linkedinUrl: o.linkedin === undefined ? "https://www.linkedin.com/in/priya-rao-fixture" : o.linkedin ?? undefined });
  const ids: string[] = [];
  if (o.evidence !== false) {
    const [src] = await c.db.insert(researchSources).values({ workspaceId: c.ws, companyId: co.id, url: "https://acme-fixture.test/about", canonicalUrl: "https://acme-fixture.test/about", domain: "acme-fixture.test", title: "About Acme Fixture", category: "about", contentHash: "h1", text: `${FOUNDED} ${WEBINAR}`, textChars: 140, firstParty: true }).returning();
    for (const [claim, category, area] of [[FOUNDED, "products_services", "company"], [WEBINAR, "content", "marketing"]] as const) {
      const [f] = await c.db.insert(researchFindings).values({ workspaceId: c.ws, companyId: co.id, sourceId: src.id, scope: "company", area, category, claim, excerpt: claim, evidenceClass: "source_backed", confidence: "medium", relevance: 70, status: "accepted", verification: "unverified", simulated: false }).returning(); ids.push(f.id);
    }
  }
  if (o.sender !== false) await saveSender(c, { label: "Main", name: "Sam Rivera", designation: "Founder", organisation: "Signal Lab", isDefault: true });
  if (o.publishBusiness) await mutate(c, (s) => { const r = saveDraft(s, snap([blk({ title: "Tone", description: "Plain, warm, brief.", scope: "global" })], { "business.productDescription": "An early-stage idea for AI-assisted marketing workflow support.", "business.developmentStage": "Idea stage; no working product yet.", "discovery.objectives": "Understand how marketing teams plan and coordinate campaign work", "discovery.questions": "How does your team plan and coordinate campaign work today?" }), s.revision); if (!r.ok) throw new Error("draft"); const p = publish(r.state, "v1"); if ("error" in p) throw new Error(p.error); return { state: p.state, result: p.version }; });
  return { co, pr, findingIds: ids };
}

type Handler = { gen?: (i: GenerateInput, n: number) => { candidates: Partial<Candidate>[]; recommendedStrategy?: string }; critique?: (i: CritiqueInput, n: number) => Partial<CritiqueItem>[]; refine?: (n: number) => unknown };
const okDims = { factual: 0.95, relevance: 0.95, tone: 0.95, ease: 0.95, discovery: 0.95, clarity: 0.95, subject: 0.95 };
const okPers = { couldSendToAnotherCompany: false, meaningfulObservation: true, relevantToObjective: true, questionFitsRole: true, genericCompliment: false, repeatsKnownInfo: false, notes: "" };
/** Live-style (non-simulated) scripted writer + critic so tests can inject fabricated facts, forbidden phrases, bad critiques … */
export function liveWriter(h: Handler = {}): AiProvider & { calls: Record<string, number> } {
  return scripted({
    "outreach.generate": ({ user }, n) => { const i = JSON.parse(user) as GenerateInput; const g = h.gen?.(i, n); return { recommendedStrategy: g?.recommendedStrategy ?? "discovery", strategyReasoning: "scripted", candidates: (g?.candidates ?? i.assets.map((a) => ({ assetKey: a.key }))).map((cd, k) => ({ assetKey: i.assets[k]?.key, strategy: "discovery", label: "", subject: i.assets[k]?.channel === "email" ? "A question about campaign planning" : null, body: "Hi Priya,\n\nHow does your team plan and coordinate campaign work today?\n\nThanks,", discoveryObjective: "workflow", primaryQuestion: "How does your team plan and coordinate campaign work today?", rationale: "scripted", weaknesses: [], subjectOptions: [], claims: [], ...cd })) }; },
    "outreach.critique": ({ user }, n) => { const i = JSON.parse(user) as CritiqueInput; const items = h.critique?.(i, n); return { items: i.drafts.map((d, k) => ({ assetKey: d.assetKey, dimensions: okDims, personalisation: okPers, instructionViolations: [], unsupportedClaims: [], humanReview: [], issues: [], summary: "scripted critic", ...(items?.[k] ?? {}) })) }; },
    "outreach.refine": (_r, n) => h.refine?.(n) ?? { subject: "A question about campaign planning", body: "Hi Priya,\n\nHow does your team plan campaign work?\n\nThanks,", changes: ["shortened"], claims: [], primaryQuestion: "" },
    "outreach.edit": () => ({ subject: "Edited subject", body: "Hi Priya,\n\nHow do you plan campaigns?\n\nThanks,", changes: ["edited"], claims: [], primaryQuestion: "" }),
    "outreach.copilot": () => ({ reply: "scripted reply", proposal: null }),
  });
}
