/**
 * Catalogue of structured Master Instruction fields. All business-specific values start EMPTY —
 * placeholders are guidance only and are never injected into prompts (ADR-0003).
 */
export type FieldDef = {
  key: string;
  label: string;
  placeholder: string;
  help?: string;
  rows?: number;
};
export type SectionDef = {
  id: "business" | "icp" | "outreach" | "discovery";
  title: string;
  description: string;
  fields: FieldDef[];
};

const f = (key: string, label: string, placeholder: string, rows = 3, help?: string): FieldDef => ({
  key, label, placeholder, rows, help,
});

export const SECTIONS: SectionDef[] = [
  {
    id: "business",
    title: "Business context",
    description: "What you are building and why. The AI uses this as grounding and never invents positioning beyond it.",
    fields: [
      f("business.productDescription", "Product description", "In plain words, what is the product (or idea) and who is it for?"),
      f("business.problemStatement", "Problem statement", "Which problem do you believe exists, and for whom? Mark it as a hypothesis if unvalidated."),
      f("business.proposedSolution", "Proposed solution", "How would the product address that problem?"),
      f("business.developmentStage", "Product development stage", "e.g. idea, prototype, private beta — whatever is true today. The AI must not imply more.", 2),
      f("business.valueProposition", "Value proposition", "What outcome do you expect customers to get?"),
      f("business.businessObjectives", "Business objectives", "What the business needs to achieve in this period."),
      f("business.gtmObjectives", "GTM objectives", "What outreach and GTM must achieve (e.g. learning goals, pilot targets)."),
      f("business.discoveryObjectives", "Customer discovery objectives", "What you most need to learn from conversations."),
    ],
  },
  {
    id: "icp",
    title: "Ideal customer profile",
    description: "Who to reach, and who to exclude.",
    fields: [
      f("icp.industries", "Target industries", "One per line or comma separated", 2),
      f("icp.geographies", "Target geographies", "Countries, regions, time zones…", 2),
      f("icp.companySizes", "Company sizes", "Headcount or revenue bands", 2),
      f("icp.businessModels", "Business models", "e.g. B2B SaaS, marketplace, agency…", 2),
      f("icp.designations", "Target designations", "Job titles you want to reach", 2),
      f("icp.personas", "Buyer personas", "Describe each persona: role, goals, constraints."),
      f("icp.excludedSegments", "Excluded customer segments", "Segments that must never be contacted.", 3, "Treated as a hard exclusion list by later phases."),
    ],
  },
  {
    id: "outreach",
    title: "Outreach instructions",
    description: "How messages should read. Mandatory & prohibited content are enforced by the quality critic in Phase 5.",
    fields: [
      f("outreach.general", "General instructions", "Rules that apply to every message."),
      f("outreach.email", "Email writing instructions", "Structure, opening, sign-off…"),
      f("outreach.linkedin", "LinkedIn writing instructions", "Connection note vs DM guidance…"),
      f("outreach.followUp", "Follow-up instructions", "Cadence, angle, when to stop."),
      f("outreach.style", "Preferred communication style", "e.g. direct, warm, formal…", 2),
      f("outreach.tone", "Tone of voice", "Adjectives and anti-adjectives.", 2),
      f("outreach.length", "Preferred email length", "e.g. a word range", 2),
      f("outreach.subjectLines", "Subject line guidelines", "Length, format, things to avoid.", 2),
      f("outreach.personalisation", "Personalisation requirements", "What counts as sufficient personalisation.", 3),
      f("outreach.cta", "Call-to-action preferences", "What to ask for, and how softly.", 2),
      f("outreach.mandatory", "Mandatory content", "Text or elements that must appear in messages.", 3),
      f("outreach.prohibited", "Prohibited content", "Topics, claims or formats that must never appear.", 3),
      f("outreach.avoidWords", "Words and phrases to avoid", "One per line or comma separated", 3, "Checked deterministically in Phase 5."),
      f("outreach.goodExamples", "Example good messages", "Paste messages you consider ideal.", 5),
      f("outreach.badExamples", "Example bad messages", "Paste messages that miss the mark, and why.", 5),
    ],
  },
  {
    id: "discovery",
    title: "Customer discovery",
    description: "What you are trying to learn and how conversations should be judged.",
    fields: [
      f("discovery.objectives", "Research objectives", "The learning goals behind outreach."),
      f("discovery.questions", "Questions to ask", "One per line."),
      f("discovery.hypotheses", "Hypotheses to validate", "One per line, stated falsifiably."),
      f("discovery.capture", "Information to capture", "Fields to extract from every conversation."),
      f("discovery.priorityAreas", "Priority learning areas", "Rank what matters most right now.", 2),
      f("discovery.qualification", "Qualification criteria", "What makes a prospect a good interview or pilot candidate."),
      f("discovery.outcomes", "Desired conversation outcomes", "e.g. a call booked, an introduction, a written answer."),
    ],
  },
];

export const ALL_FIELDS: FieldDef[] = SECTIONS.flatMap((s) => s.fields);
export const FIELD_BY_KEY: Record<string, FieldDef> = Object.fromEntries(ALL_FIELDS.map((x) => [x.key, x]));
