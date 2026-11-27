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
  "business.productDescription": "A student research project, not a product or a company. We are students studying how US professional-services firms (accounting, tax, legal, compliance) reach and keep clients and prospects: the tools and habits they use for email, newsletters, reminders, referral and reactivation outreach, and where it breaks. We are not selling anything.",
  "business.developmentStage": "Student research project. There is nothing to sell and no product is offered to the people we contact.",
  "business.discoveryObjectives": "Learn the real pain points of how these firms run client and prospect outreach, what they use today (or whether they use anything), who runs it, and what gets in the way.",
  "discovery.objectives": "Understand how professional-services firms decide who to contact and when, where client data lives, what they do between busy seasons, which tools they use or dropped and why, who runs campaigns and how long it takes, the real constraints (confidentiality, advertising rules, consent, staff time, budget), how they know a campaign worked, and the one thing they would fix.",
  "discovery.questions": [
    "How do you decide who to contact and when, and where does that list live?",
    "Where does your client contact data live, and what happens to it across several offices, acquisitions or software systems?",
    "What do you do between busy seasons (tax season, filing deadlines, case cycles) to stay in touch with clients?",
    "Which tools do you use for email or campaigns, which did you try and drop, and why?",
    "Who actually runs outreach at your firm (partner, marketer, admin, agency), and how much time does it take?",
    "What are the real constraints on outreach: client confidentiality, advertising and ethics rules, consent, staff time, budget?",
    "How do you know whether a campaign worked, and what would you want to see that you cannot see today?",
    "If you could fix one thing in how you reach and keep clients, what would it be?",
  ].join("\n"),
  "discovery.hypotheses": ["Client contact data is spread across several systems or offices, so there is no single view of a client.", "Clients go quiet outside busy season and advisory or cross-sell outreach depends on someone remembering to do it.", "Firms use many tools with little integration, so data is re-exported to spreadsheets to send a campaign.", "It is hard to tell which outreach produced which client or revenue.", "Advertising and confidentiality rules make marketing tools harder to adopt."].join("\n"),
  "discovery.capture": "Tools used now and tools dropped (and why); who runs outreach and time spent; where client data lives; constraints (confidentiality, advertising rules, consent); how success is measured; the one thing they would fix; whether we may quote them anonymously; whether they want the summary.",
  "discovery.priorityAreas": "1) Pain points. 2) What they use today, or that they use nothing. 3) Who runs it and how long it takes. 4) Constraints.",
  "discovery.qualification": "US firm in accounting, taxation, legal or compliance; 50 to 2,500 employees; more than $20M revenue; two or more offices; small marketing function (about four people or fewer, or none). Prefer the Managing Partner, then CMO, VP Marketing, Director of Marketing, Head of Growth, COO, Operating Partner. Skip the largest national firms, associations, government, universities and nonprofits.",
  "discovery.outcomes": "A 15-minute call, or a written reply of a line or two. A short written answer is a good outcome.",
  "outreach.general": "We are students doing research, never a vendor, consultant, journalist, analyst firm or recruiter. Never claim a customer, partner, endorsement, result, statistic or past conversation we do not have. Never pretend to know the person. Never describe their problem as a fact: ask about it. At most two emails per person (the first and one follow-up). Individual firms and people are never named in the write-up without permission.",
  "outreach.email": "Plain text, one or two short paragraphs, under 120 words. Start with Hi and the first name, or Hi there if no first name is known. Introduce us as the two students. Ask about their pain points and what they use today (or whether they use anything). One ask only. Mention one real, checkable fact about their firm only if it is in the evidence. End with the sentence about how helpful their answer will be, then the sign-off.",
  "outreach.length": "Under 120 words in the body.",
  "outreach.tone": "Warm, modest and specific: students asking an expert for a favour, not a sales rep. Plain words, no jargon.",
  "outreach.cta": "One ask only: a 15-minute call, or a reply of a sentence or two if easier. Make it easy to say no.",
  "outreach.subjectLines": "Short, honest, lowercase-friendly, no tricks. Never start with Re: or Fwd:. Good: student research: how firms like [Firm] run client outreach; quick question from a student researcher. Avoid: Quick call?, Partnership opportunity, Following up on our conversation, Last chance.",
  "outreach.followUp": "At most ONE follow-up, 5 to 7 days after the first, using the same subject (never Re: or Fwd:). Short and kind, and it keeps the easier option of a one-line answer.",
  "outreach.personalisation": "One real, checkable fact about their firm (number of offices, an acquisition, a service line, recent news) only if it is in the evidence we hold. If there is none, skip it and do not invent one.",
  "outreach.avoidWords": ["revolutionize", "leverage", "synergy", "cutting-edge", "streamline", "unlock", "AI-powered", "TaxDome", "Karbon", "CCH", "QuickBooks", "Clio", "MyCase", "HubSpot", "Mailchimp"].join("\n"),
};
const BLOCKS = [
  { title: "Every email must say who we are, what we ask, and how it ends", scope: "email", category: "content_rules", classification: "mandatory", priority: 1,
    description: 'Every email must include these exact phrases, worked naturally into the text: "We\'re ' + first.join(" and ") + '" (introducing the two of us), "students" (we are students at ' + program + '), "pain points" (we want to hear about their pain points), "I\'m not selling anything", and "just say so and I won\'t follow up". It must also ask what they use today for reaching clients, or whether they use anything at all. The last sentence of the body, just before the sign-off, must be that it will be "really helpful to understand your answer". Greet warmly with Hi and the first name (Hi there when the first name is unknown).' },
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
  await saveSender(c, { label: "Student researchers", name: names, email: replyTo, designation: null, organisation: program, affiliation: null, intro: `We're ${first.join(" and ")}, students at ${program}, researching how professional-services firms run client outreach.`, approvedClaims: [`We're ${first.join(" and ")}, students at ${program}`, "We're students doing a research project", "I'm not selling anything", "We're researching how professional-services firms run client outreach"], isDefault: true }, existing?.id);
  await saveOutreachSettings(c, { maxEmailWords: 120, minEmailWords: 40, maxSendsPerContact: 2, minDaysBetweenSends: 5, batchLimit: 10 });
  console.log(`Applied: instructions published, sender "${names}" (${program}, reply-to ${replyTo}), limits: under 120 words, max 2 emails per person, 5+ days apart.`);
  process.exit(0);
})().catch((e) => { console.error("FAIL", e instanceof Error ? e.message : e); process.exit(1); });
