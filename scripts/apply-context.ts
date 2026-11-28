/**
 * Applies the student-research context (docs/student-research-outreach-context.md) to a workspace: Master Instructions (published), email rules,
 * the sender profile and the contact policy. Idempotent. Needs real sender details (never invented):
 *   SENDER_PROGRAM="…school / program…" REPLY_TO="…real mailbox…" [SENDER_NAMES="Roshan & Divyatej"] node --conditions=react-server --import tsx scripts/apply-context.ts
 * Targets DATABASE_URL (Neon) if set, otherwise the local PGlite database (stop the dev server first).
 */
import { getDb } from "@/server/db/client";
import { ensureWorkspace } from "@/server/db/context";
import { mutate } from "@/server/repos/instructions";
import { publish, saveDraft } from "@/lib/instructions/state";
import { newBlock } from "@/lib/instructions/io";
import { listSenders, saveSender } from "@/server/outreach/senders";
import { saveOutreachSettings } from "@/server/outreach/settings";

const names = process.env.SENDER_NAMES ?? "Roshan & Divyatej"; const program = process.env.SENDER_PROGRAM; const replyTo = process.env.REPLY_TO;
if (!program || !replyTo) { console.error("Set SENDER_PROGRAM (your school/program) and REPLY_TO (a real mailbox that reads replies). Nothing was changed."); process.exit(1); }
const first = names.split("&").map((x) => x.trim()).filter(Boolean);

const FIELDS: Record<string, string> = {
  "business.productDescription": "Two students at Mesa School of Business doing market research for an early-stage agentic AI company idea. Context for the writer only; do not name the company, do not mention AI in the email, and do not offer a product. The email asks to learn how US professional-services firms (accounting, tax, legal, compliance) manage client and prospect outreach today and where it breaks.",
  "business.developmentStage": "Student research project. There is nothing to sell and no product is offered to the people we contact.",
  "business.discoveryObjectives": "Learn the real pain points of how these firms run client and prospect outreach, what they use today (or whether they use anything), who runs it, and what gets in the way.",
  "discovery.objectives": "Understand how professional-services firms decide who to contact and when, where client data lives, what they do between busy seasons, which tools they use or dropped and why, who runs campaigns and how long it takes, the real constraints (confidentiality, advertising rules, consent, staff time, budget), how they know a campaign worked, and the one thing they would fix.",
  "discovery.questions": [
    "Are you using anything at all as a marketing CRM?",
    "If so, what do you love about it, and where is the friction? If not, what is in the way of having one?",
    "How do you manage campaigns today, and who runs them?",
    "How do you track and analyze whether a campaign worked?",
    "What are the biggest pain points in reaching and keeping clients?",
    "How do you decide who to contact and when, and where does that list live?",
    "Where does your client contact data live, and what happens to it across offices, acquisitions or systems?",
    "What do you do between busy seasons (tax season, filing deadlines, case cycles) to stay in touch with clients?",
    "What are the real constraints on outreach: client confidentiality, advertising and ethics rules, consent, staff time, budget?",
    "If you could fix one thing in how you reach and keep clients, what would it be?",
  ].join("\n"),
  "discovery.hypotheses": ["Client contact data is spread across several systems or offices, so there is no single view of a client.", "Clients go quiet outside busy season and advisory or cross-sell outreach depends on someone remembering to do it.", "Firms use many tools with little integration, so data is re-exported to spreadsheets to send a campaign.", "It is hard to tell which outreach produced which client or revenue.", "Advertising and confidentiality rules make marketing tools harder to adopt."].join("\n"),
  "discovery.capture": "Tools used now and tools dropped (and why); who runs outreach and time spent; where client data lives; constraints (confidentiality, advertising rules, consent); how success is measured; the one thing they would fix; whether we may quote them anonymously; whether they want the summary.",
  "discovery.priorityAreas": "1) Whether they use any marketing CRM at all, what they love about it and the friction (or what is in the way). 2) How they manage campaigns and who runs them. 3) How they track and analyze results. 4) Pain points. 5) Constraints.",
  "discovery.qualification": "US firm in accounting, taxation, legal or compliance; 50 to 2,500 employees; more than $20M revenue; two or more offices; small marketing function (about four people or fewer, or none). Prefer the Managing Partner, then CMO, VP Marketing, Director of Marketing, Head of Growth, COO, Operating Partner. Skip the largest national firms, associations, government, universities and nonprofits.",
  "discovery.outcomes": "A written email reply of a line or two. We never ask for a call or meeting; a short written answer is the goal.",
  "outreach.general": "We are students doing research, never a vendor, consultant, journalist, analyst firm or recruiter. Never claim a customer, partner, endorsement, result, statistic or past conversation we do not have. Never pretend to know the person. Never describe their problem as a fact: ask about it. At most two emails per person (the first and one follow-up). Individual firms and people are never named in the write-up without permission.",
  "outreach.email": "Under 110 words, plain text. Greet with Hi and the first name. When the evidence holds a specific fact, the first sentence after the greeting is ONE specific, checkable thing about their firm or about them, taken from the evidence (a recent acquisition, new office, leadership change, award, a talk or article, a new service line), said with real curiosity and never flattery. If the evidence holds no specific fact, skip the hook entirely and open with one honest line about who we are and why we are writing to a firm like theirs; never invent a fact and never mention their job title. Then one short clause introducing us as two students. Then ONE natural question that grows out of that observation and leads into whether they use anything at all as a marketing CRM, and what they love or find frustrating about it (or what is in the way if they use none). Weave in at most one of: how they manage campaigns, how they track and analyze results. Say we want to hear their pain points. End with the closing sentence, then the sign-off. It must read like a note written only to this person; if the same email could go to another firm, it is wrong.",
  "outreach.length": "Under 120 words in the body.",
  "outreach.tone": "Warm, modest and specific: students asking an expert for a favour, not a sales rep. Plain words, no jargon.",
  "outreach.cta": "One ask only: a reply of a sentence or two covering the marketing CRM question (using one at all, what they love, where the friction is), how they manage campaigns and how they track and analyze them, or a 15-minute call if they prefer. Make it easy to say no.",
  "outreach.subjectLines": "3 to 7 words, specific to the hook, natural and lower-key, like a colleague wrote it, for example: Your year-round tax work, or Richey May's Denver office. Never use the words student, outreach, survey, research or question in the subject. Never start with Re: or Fwd:. Avoid: Quick call?, Partnership opportunity, Following up on our conversation, Last chance.",
  "outreach.followUp": "At most ONE follow-up, 5 to 7 days after the first, using the same subject (never Re: or Fwd:). Short and kind, and it keeps the easier option of a one-line answer.",
  "outreach.personalisation": "Required: the opening hook is a recent, specific fact about THEIR firm or about THEM that appears in the evidence we hold. Prefer news, hires, expansions, events and published writing from the last 12 months. If the evidence holds nothing recent, use the most specific checkable fact available (offices, service lines, niche) and say so in the rationale. If the evidence holds no specific fact at all, do NOT write a hook: open with one honest line about who we are and why we are writing to a firm like theirs, then ask the question. An honest plain opener is always better than an unsupported hook. Never invent or guess a fact.",
  "outreach.avoidWords": ["revolutionize", "leverage", "synergy", "cutting-edge", "streamline", "unlock", "AI-powered", "I'm not selling anything", "I noticed your role", "call", "phone", "Zoom", "meeting", "15 minutes", "your role as", "campaigns", "touchpoints", "TaxDome", "Karbon", "CCH", "QuickBooks", "Clio", "MyCase", "HubSpot", "Mailchimp"].join("\n"),
};
const BLOCKS = [
  { title: "Every email must say who we are, what we ask, and how it ends", scope: "email", category: "content_rules", classification: "mandatory", priority: 1,
    description: 'Every email must include these exact phrases, worked naturally into the text: "We\'re ' + first.join(" and ") + '" (introducing the two of us), "students" (we are students at ' + program + '), "pain points" (we want to hear about their pain points), and "marketing CRM" (whether they use anything at all as a marketing CRM). The last sentence of the body, just before the sign-off, must be "It will be really helpful to understand your answer." Greet warmly with Hi and the first name (Hi there when the first name is unknown). Keep the whole email under 110 words.' },
  { title: "Honesty rules for student research outreach", scope: "global", category: "compliance", classification: "mandatory", priority: 1,
    description: "State plainly that we are students doing research. State nothing about the firm that is not in the evidence. Offer anonymity: no firm or person is named in the write-up without permission. A reply asking who is behind this, who funds it or whether there is a product gets a plain, honest answer. A request to stop means we stop and mark the contact do-not-contact." },
];

(async () => {
  const db = await getDb(); const c = { db, ws: await ensureWorkspace(db), actor: "apply-context" };
  await mutate(c, (s) => {
    const r = saveDraft(s, { fields: FIELDS, blocks: BLOCKS.map((b) => newBlock(b as never)) }, s.revision); if (!r.ok) throw new Error("could not save the instructions draft");
    const p = publish(r.state, "Student research outreach context"); if ("error" in p) throw new Error(p.error); return { state: p.state, result: p.version };
  });
  const existing = (await listSenders(c)).find((x) => x.label === "Student researchers");
  await saveSender(c, { label: "Student researchers", name: names, email: replyTo, designation: null, organisation: program, contactDetails: "Bengaluru, India", affiliation: null, intro: `We're ${first.join(" and ")}, students at ${program}, researching how professional-services firms run client outreach.`, approvedClaims: [`We're ${first.join(" and ")}, students at ${program}`, "We're students doing a research project", "We're researching how professional-services firms run client outreach"], isDefault: true }, existing?.id);
  await saveOutreachSettings(c, { maxEmailWords: 110, minEmailWords: 40, maxSendsPerContact: 2, minDaysBetweenSends: 2, batchLimit: 10, variations: 4, qualityThreshold: 95, maxRefineRounds: 1, maxAiCallsPerPackage: 6 });
  console.log(`Applied: instructions published, sender "${names}" (${program}, reply-to ${replyTo}), limits: under 120 words, max 2 emails per person, 2+ days apart.`);
  process.exit(0);
})().catch((e) => { console.error("FAIL", e instanceof Error ? e.message : e); process.exit(1); });
