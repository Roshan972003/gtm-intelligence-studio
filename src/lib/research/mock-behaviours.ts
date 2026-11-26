import { registerMockBehaviour } from "@/lib/ai/mock";
import type { Analysis, FindingCategory } from "./schemas";

/**
 * Deterministic, OFFLINE stand-ins for the research agents. They quote real sentences from the provided source text (so verification works
 * end-to-end in tests/demos) but they are NOT AI research: everything produced is stored with simulated=true and is excluded from
 * real intelligence, facts and analytics.
 */
const sentences = (t: string) => t.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length >= 40 && s.length <= 400);
const RULES: [RegExp, FindingCategory][] = [
  [/\b(hubspot|salesforce|marketo|mailchimp|braze|segment|klaviyo|pardot)\b/i, "martech"],
  [/\b(hiring|we'?re hiring|join (our|the) team|open (role|position)|marketing (manager|lead|specialist)|head of marketing)\b/i, "marketing_recruitment"],
  [/\b(launch(ed|es)?|introduc(ed|ing)|announc(ed|es|ing)|unveil)/i, "product_launch"],
  [/\b(expand(ed|s|ing)?|new (market|region|office)|europe|asia|latin america|emea|apac)\b/i, "expansion"],
  [/\b(partner(ship|ed|s)?|integrat(es|ion) with)\b/i, "partnership"],
  [/\b(webinar|newsletter|podcast|blog|content|ebook|whitepaper)\b/i, "content"],
  [/\b(campaign|demand generation|lead generation)\b/i, "demand_gen"],
  [/\b(\bai\b|machine learning|automat(e|ion|ed)|copilot)\b/i, "ai_adoption"],
  [/\b(customers?|teams?|brands?|agencies|enterprises|retailers|marketers)\b/i, "target_customers"],
  [/\b(retail|saas|fintech|health ?care|e-?commerce|manufactur|logistics|education|travel)\b/i, "industry"],
  [/\b(platform|software|product|solution|service|tool)\b/i, "products_services"],
  [/\b(founded|headquartered|based in|since \d{4})\b/i, "identity"],
];
const PROSPECT_RULES: [RegExp, FindingCategory][] = [[/\b(head of|director|vp|chief|manager|founder|lead)\b/i, "designation"], [/\b(responsible for|leads?|owns?|oversees?)\b/i, "responsibilities"], [/\b(said|says|wrote|posted|shared|talked about)\b/i, "statements"], [/\b(award|recognized|named|won)\b/i, "achievements"]];

registerMockBehaviour("research.extract", ({ user }) => {
  const d = JSON.parse(user) as { prospect: { name: string | null } | null; sources: { id: string; category: string; text: string }[] };
  const claims: unknown[] = [];
  for (const s of d.sources) {
    const prospectSrc = s.category === "pasted_prospect"; let n = 0;
    for (const sent of sentences(s.text)) {
      if (n >= 4) break;
      const rules = prospectSrc ? PROSPECT_RULES : RULES; const hit = rules.find(([re]) => re.test(sent)); if (!hit) continue;
      const cat = hit[1]; n++;
      claims.push({ sourceId: s.id, scope: prospectSrc ? "prospect" : "company", category: cat, claim: sent.slice(0, 300), excerpt: sent.slice(0, 600), confidence: "medium", relevance: 60 + (n % 3) * 10, publicationDate: null, technologyUsage: cat === "martech" ? (/\bwe (use|run)|powered by|built (on|with)/i.test(sent) ? "first_party_statement" : "mention") : null });
    }
  }
  return { claims: claims.slice(0, 40) };
});

const WORKFLOW: Partial<Record<FindingCategory, Analysis["hypotheses"][number]["category"]>> = { product_launch: "multi_channel_coordination", new_campaign: "campaign_execution", expansion: "multi_channel_coordination", content: "content_creation", martech: "technology_integration", crm_automation: "technology_integration", marketing_recruitment: "marketing_operations", marketing_hiring: "marketing_operations", ai_adoption: "ai_governance", demand_gen: "lead_generation", partnership: "campaign_planning" };
registerMockBehaviour("research.analyse", ({ user }) => {
  const d = JSON.parse(user) as { findings: { id: string; scope: string; category: string; claim: string }[] };
  const f = d.findings; const marketing = f.filter((x) => WORKFLOW[x.category as FindingCategory]);
  const hypotheses = marketing.slice(0, 3).map((x) => ({
    statement: `Activity described as "${x.claim.slice(0, 70)}" may create additional ${(WORKFLOW[x.category as FindingCategory] ?? "marketing_operations").replace(/_/g, " ")} coordination work.`,
    category: WORKFLOW[x.category as FindingCategory] ?? "marketing_operations", evidenceFindingIds: [x.id], reasoning: "Simulated reasoning: the finding suggests recurring marketing activity.", persona: "Marketing lead", confidence: "low" as const,
    alternativeExplanation: "Existing processes or tools may already handle this without difficulty.", missingInformation: ["Current tools and team structure", "How often this activity occurs"], question: "How does your team currently handle this kind of work day to day?",
  }));
  const opportunities = [...f].sort((a, b) => b.claim.length - a.claim.length).slice(0, 3).map((x) => ({
    scope: x.scope as "company" | "prospect", observation: x.claim.slice(0, 200), evidenceFindingIds: [x.id], whyRelevant: "Simulated: a concrete, source-backed detail that can anchor a relevant question.", persona: "Marketing lead", discoveryRelevance: "General exploratory relevance.", conversationStarter: `Ask how they approach: ${x.claim.slice(0, 80)}`, overclaimRisk: "low" as const, suitableForExternalUse: true, conversationPotential: 0.6,
  }));
  const questions = [{ text: "How do you plan and coordinate marketing work across channels today?", intent: "workflow_understanding" as const, evidenceFindingIds: f.slice(0, 1).map((x) => x.id), minimalEffort: true, validatesHypothesisIndex: hypotheses.length ? 0 : null, rationale: "Simulated: open workflow question." }, { text: "Which tools does your marketing team rely on most?", intent: "existing_tools" as const, evidenceFindingIds: [], minimalEffort: true, validatesHypothesisIndex: null, rationale: "Simulated: general exploratory." }, { text: "Where does human review matter most in your marketing process?", intent: "human_oversight" as const, evidenceFindingIds: [], minimalEffort: false, validatesHypothesisIndex: null, rationale: "Simulated: general exploratory." }];
  return { hypotheses, opportunities, questions, avoidTopics: [{ topic: "Company revenue, headcount or marketing spend", reason: "Not evidenced by the collected sources." }] };
});

registerMockBehaviour("research.paste", ({ user }) => {
  const d = JSON.parse(user) as { pastedText: string; prospect: { name: string | null } | null };
  const items: unknown[] = [];
  for (const sent of sentences(d.pastedText).slice(0, 12)) {
    const rules = [...RULES, ...PROSPECT_RULES]; const hit = rules.find(([re]) => re.test(sent)); if (!hit) continue;
    const prospectish = PROSPECT_RULES.some(([, c]) => c === hit[1]);
    items.push({ scope: prospectish ? "prospect" : "company", category: hit[1], claim: sent.slice(0, 300), excerpt: sent.slice(0, 600), confidence: "medium" });
  }
  return { items };
});
