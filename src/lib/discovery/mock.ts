import { registerMockBehaviour } from "@/lib/ai/mock";

/** SIMULATED stand-ins (no AI): keyword rules over the supplied text. Output is stored with simulated=true and kept out of real metrics. */
const RULES: [RegExp, string, string][] = [
  [/\b(hubspot|salesforce|mailchimp|marketo|klaviyo|notion|asana|zapier|canva|hootsuite|buffer)\b/i, "tool", "Uses an existing marketing tool"],
  [/\b(manual|manually|spreadsheet|copy[- ]?paste|by hand)\b/i, "manual_task", "Does marketing work manually"],
  [/\b(time[- ]consuming|struggle|pain|hard to|difficult|takes too long|bottleneck)\b/i, "pain_point", "Reports a marketing difficulty"],
  [/\b(automate|automation|automated)\b/i, "automation_opportunity", "Open to automating part of the workflow"],
  [/\b(ai|gpt|chatgpt|copilot)\b/i, "ai_adoption", "Mentions AI use"],
  [/\b(trust|accuracy|hallucinat|brand voice|control|privacy)\b/i, "trust_concern", "Raises a trust or control concern"],
  [/\b(would pay|budget|pricing|per month|\$\d+)\b/i, "willingness_to_pay", "Mentioned budget or pricing"],
  [/\b(pilot|trial|happy to try|early access|test it)\b/i, "pilot_interest", "Open to a pilot"],
  [/\b(wish|need|if only|would love|looking for)\b/i, "unmet_need", "Expresses an unmet need"],
  [/\b(feature|integrat|dashboard|report)\b/i, "feature_request", "Mentions a feature or integration"],
  [/\b(not interested|no budget|too expensive|already have)\b/i, "objection", "Raised an objection"],
];
const sentences = (t: string) => t.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length >= 15);
registerMockBehaviour("discovery.analyse", ({ user }) => {
  const d = JSON.parse(user) as { messages: { kind: string; direction: string; text: string }[] };
  const findings: { category: string; statement: string; quote: string | null }[] = []; const seen = new Set<string>();
  for (const m of d.messages.filter((x) => x.direction === "inbound" || x.kind === "note")) for (const s of sentences(m.text)) { const r = RULES.find(([re]) => re.test(s)); if (!r) continue; const k = r[1] + s; if (seen.has(k)) continue; seen.add(k); findings.push({ category: r[1], statement: r[2], quote: s.slice(0, 300) }); }
  findings.push({ category: "next_question", statement: "What does your current process look like end to end?", quote: null });
  const CLS: [RegExp, string][] = [[/\b(not interested|no thanks|please stop)\b/i, "not_interested"], [/\b(pilot|trial|happy to try)\b/i, "pilot_interest"], [/\b(send (me )?(more )?(info|details)|more information)\b/i, "requested_info"], [/\b(speak to|talk to|reach out to|cc.?ing)\b/i, "referral"], [/\b(not sure|trust|concern|already have)\b/i, "objection"]];
  const messageClasses = (d as unknown as { messages: { id?: string; kind: string; text: string }[] }).messages.filter((m) => m.kind === "reply" || m.kind === "transcript").map((m) => ({ messageId: m.id ?? "", class: CLS.find(([re]) => re.test(m.text))?.[1] ?? (m.text.length > 80 ? "answered_discovery" : "partial_answer"), confidence: "low" }));
  const qs = (JSON.parse(user) as { questions?: string[] }).questions ?? []; const questionAnswers = qs.map((q) => ({ question: q, status: "not_answered", summary: "Simulated: not assessed", quote: null }));
  return { messageClasses, questionAnswers, summary: `Simulated summary: ${findings.length - 1} possible finding(s) detected by keyword rules (not real AI analysis).`, findings: findings.slice(0, 30), unknowns: ["Simulated analysis cannot judge what the customer did not say."] };
});
registerMockBehaviour("inbox.reply", ({ user }) => {
  const d = JSON.parse(user) as { recipient: { firstName: string | null }; messages: { direction: string; text: string }[] };
  const last = [...d.messages].reverse().find((m) => m.direction === "inbound"); const hi = d.recipient.firstName ? `Hi ${d.recipient.firstName},` : "Hi,";
  return { reply: `${hi}\n\nThanks for getting back to me${last ? " – that's really helpful context" : ""}. Could you tell me a bit more about how that works for your team day to day?\n\nThanks,`, rationale: "Simulated: a generic acknowledgement plus one open question." };
});
registerMockBehaviour("chat.answer", ({ user }) => {
  const d = JSON.parse(user) as { question: string; sources: { ref: string; text: string }[]; stats: { sampleSize?: number } };
  if (!d.sources.length) return { answer: "Simulated: there is no stored evidence yet, so I can't answer from data. Record conversations and run Analyse first.", citations: [] };
  const top = d.sources.slice(0, 5);
  return { answer: `Simulated answer (keyword retrieval, not real AI). Based on ${d.stats.sampleSize ?? "?"} analysed respondent(s), the most relevant evidence was:\n${top.map((s) => `• ${s.text.slice(0, 140)} [${s.ref}]`).join("\n")}`, citations: top.map((s) => s.ref) };
});
