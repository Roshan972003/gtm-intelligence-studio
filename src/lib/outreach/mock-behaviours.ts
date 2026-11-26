import { registerMockBehaviour } from "@/lib/ai/mock";
import type { CopilotInput, CritiqueInput, EditInput, GenerateInput, RefineInput } from "./prompts";
import type { Candidate, CopilotOutput, CritiqueOutput, DraftClaim, GenerateOutput, RefineOutput, StrategyId } from "./schemas";

/**
 * Deterministic, OFFLINE stand-ins for the outreach agents. They exist so the pipeline, validation and UI can be exercised without a key.
 * Their writing is templated and is NOT evidence of real writing quality; everything produced is stored with simulated=true.
 */
const lc = (s: string) => s.replace(/[.\s]+$/, "");
const trim = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…");

function writeFor(a: GenerateInput["assets"][number], i: GenerateInput, n: number): Candidate {
  const first = i.recipient.firstName; const hi = first ? `Hi ${first},` : "Hi,";
  const q = i.primaryQuestion ?? "How does your team plan and coordinate marketing work day to day?";
  const ev = i.evidence[(Math.max(a.slot, 1) - 1) % Math.max(i.evidence.length, 1)] ?? null; const ev2 = i.evidence.length > 1 ? i.evidence[a.slot % i.evidence.length] : null;
  const claims: DraftClaim[] = []; let subject: string | null = null; let strategy: StrategyId = "discovery"; let rationale = ""; const weaknesses: string[] = ["Simulated copy – templated, not real model writing."];
  const obs = (e: typeof ev, lead: string) => { if (!e) return null; const s = `${lead} ${lc(e.claim)}.`; claims.push({ excerpt: s, type: e.scope === "prospect" ? "recipient_fact" : "company_fact", evidenceRefs: [e.ref] }); return s; };
  let body = "";
  if (a.kind === "email") {
    if (a.slot <= 1) {
      strategy = ev ? "research" : "discovery"; const o = obs(ev, "I read that");
      body = [hi, "", o ? `${o} ${q}` : `I'm researching how marketing teams plan their work, and I'd value your view. ${q}`, "", "No pitch – I'm learning how this works in practice.", "", "Thanks,"].join("\n");
      subject = ev ? `A question about ${trim(lc(ev.claim).split(/\s+/).slice(-3).join(" "), 28)}` : "A question about how you plan marketing work"; rationale = ev ? "Opens with one concrete, eligible observation and asks a single open question." : "No eligible evidence, so it opens honestly as research and asks one open question.";
    } else if (a.slot === 2) {
      strategy = "direct_question"; body = [hi, "", q, "", `I'm asking because I'm researching how ${i.company.industry ?? "marketing"} teams work day to day. A sentence or two is plenty.`, "", "Thanks,"].join("\n");
      subject = "One quick question"; rationale = "Lowest-friction option: the question comes first, with a one-line reason for asking.";
    } else {
      strategy = "curiosity"; const o = obs(ev2 ?? ev, "Something I came across:");
      body = [hi, "", o ?? "I'm curious how marketing teams in your space approach this.", "", `I'm exploring how teams handle this and would be glad to hear your take. ${q}`, "", "Thanks,"].join("\n");
      subject = `Curious about ${trim(i.company.name, 30)}'s approach`; rationale = "A context-led alternative that frames the exchange as mutual learning.";
    }
  } else if (a.kind === "email_followup") {
    strategy = "direct_question"; body = [hi, "", `A gentle nudge in case my earlier note got buried. ${q}`, "", "Thanks,"].join("\n"); subject = "Re: a question"; rationale = "Conditional follow-up – only valid if a first email was actually sent and recorded.";
    subject = "A question about marketing workflows";
  } else if (a.kind === "linkedin_connection") {
    strategy = "curiosity"; body = trim(`${hi} I'm researching how marketing teams work day to day and would value connecting${i.company.name ? ` with someone at ${i.company.name}` : ""}.`, a.maxChars ?? 300); rationale = "Short note: a reason to connect without a pitch or question overload.";
  } else if (a.kind === "linkedin_followup") {
    strategy = "direct_question"; body = trim(`${hi} ${q}`, a.maxChars ?? 600); rationale = "Conditional follow-up – only valid if a first message was actually sent and recorded.";
  } else {
    strategy = ev ? "research" : "discovery"; const o = obs(ev, "I noticed that");
    body = trim(`${hi} ${o ? `${o} ` : "I'm researching how marketing teams plan their work. "}${q}`, a.maxChars ?? 600); rationale = "Conversational first message adapted for LinkedIn.";
  }
  void n;
  return { assetKey: a.key, strategy, label: a.angle.slice(0, 60), subject: a.channel === "email" ? subject : null, body, discoveryObjective: i.discoveryObjectives[0] ?? "General exploratory learning", primaryQuestion: q, rationale, weaknesses, subjectOptions: a.channel === "email" ? ["A question about marketing workflows", "How do you plan marketing work?"] : [], claims };
}

registerMockBehaviour("outreach.generate", ({ user }): GenerateOutput => {
  const i = JSON.parse(user) as GenerateInput;
  return { recommendedStrategy: (i.strategy.recommended as StrategyId) ?? "discovery", strategyReasoning: "Simulated: followed the deterministic strategy ranking.", candidates: i.assets.map((a, n) => writeFor(a, i, n)) };
});

registerMockBehaviour("outreach.critique", ({ user }): CritiqueOutput => {
  const i = JSON.parse(user) as CritiqueInput;
  return {
    items: i.drafts.map((d) => {
      const qn = (d.body.match(/\?/g) ?? []).length; const specific = i.evidence.some((e) => d.body.toLowerCase().includes(e.claim.toLowerCase().slice(0, 25)));
      return { assetKey: d.assetKey, dimensions: { factual: 0.95, relevance: specific ? 0.9 : 0.7, tone: 0.9, ease: qn === 1 ? 0.95 : 0.7, discovery: qn ? 0.9 : 0.5, clarity: 0.92, subject: d.subject ? 0.9 : 1 },
        personalisation: { couldSendToAnotherCompany: !specific, meaningfulObservation: specific, relevantToObjective: true, questionFitsRole: true, genericCompliment: false, repeatsKnownInfo: false, notes: "Simulated review." },
        instructionViolations: [], unsupportedClaims: [], humanReview: [], issues: [], summary: "Simulated critic: heuristic checks only – this is not an independent judgement of real writing quality." };
    }),
  };
});

const shorten = (body: string) => { const parts = body.split(/\n\n/); if (parts.length > 3) { const keep = [parts[0], parts[1], ...parts.slice(-1)]; return keep.join("\n\n"); } return body; };
registerMockBehaviour("outreach.refine", ({ user }): RefineOutput => {
  const i = JSON.parse(user) as RefineInput; const body = shorten(i.target.body);
  return { subject: i.target.subject, body, changes: body === i.target.body ? ["Simulated: no change needed"] : ["Removed the closing context paragraph to keep it short"], claims: i.target.claims.filter((c) => body.includes(c.excerpt)), primaryQuestion: i.primaryQuestion ?? "" };
});

registerMockBehaviour("outreach.edit", ({ user }): RefineOutput => {
  const i = JSON.parse(user) as EditInput; const t = i.target; let body = t.body; let subject = t.subject; let change = "Simulated: applied a small deterministic edit";
  switch (i.action) {
    case "shorter": case "remove_context": body = shorten(body); if (body === t.body) body = body.replace(/\n\nNo pitch[^\n]*/, ""); change = "Removed a supporting paragraph"; break;
    case "less_salesy": body = body.replace(/\b(revolutionary|game-changing|unlock|supercharge|seamless(ly)?|cutting-edge)\b/gi, "").replace(/ {2,}/g, " "); change = "Removed sales-style wording"; break;
    case "improve_subject": subject = t.subject ? `${t.subject.replace(/\s*\?$/, "")}?` : "A question for you"; change = "Rephrased the subject as a plain question"; break;
    case "conversational": body = body.replace(/\bI'd value your view\b/, "I'd love to hear how you see it"); change = "Slightly warmer wording"; break;
    case "custom": change = "Simulated: the mock model cannot interpret custom instructions"; break;
    default: change = `Simulated: ${i.action.replace(/_/g, " ")} (no-op in the mock model)`;
  }
  return { subject, body, changes: [change], claims: t.claims.filter((c) => body.includes(c.excerpt)), primaryQuestion: i.primaryQuestion ?? "" };
});

registerMockBehaviour("outreach.copilot", ({ user }): CopilotOutput => {
  const i = JSON.parse(user) as CopilotInput; const q = i.question.toLowerCase(); const d = i.draft;
  if (/short|trim|cut|remove|less/.test(q) && d) { const body = shorten(d.body); return { reply: "Simulated suggestion: here is a shorter version. It is only a proposal – nothing changes until you apply it.", proposal: { subject: d.subject, body, note: "Shorter (simulated)", claims: [] } }; }
  if (/support|true|evidence|source/.test(q)) return { reply: i.evidence.length ? `Simulated: the observation comes from ${i.evidence.length} eligible evidence item(s); the first says "${trimClaim(i.evidence[0].claim)}". Check the claim inspector for its source.` : "Simulated: there is no eligible evidence, so the message stays general rather than inventing an observation.", proposal: null };
  if (/why|approach|strategy/.test(q)) return { reply: `Simulated: ${d?.rationale ?? "no rationale recorded"}`, proposal: null };
  if (/personal/.test(q)) return { reply: "Simulated: personalisation here is one evidence-backed observation plus a question suited to the recipient's role; there is no generic praise.", proposal: null };
  return { reply: "Simulated copilot: I can explain the approach, check whether an observation is supported, or propose a shorter or differently framed draft. Ask about one of those.", proposal: null };
});
const trimClaim = (s: string) => (s.length > 90 ? `${s.slice(0, 87)}…` : s);
