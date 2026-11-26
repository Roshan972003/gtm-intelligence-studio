import { CAMPAIGN_STATUSES, ICP_FITS, PRIORITIES, QUALIFICATIONS, RESEARCH_STATUSES, SENIORITIES, CHANNELS } from "./types";

export type FieldCfg = { path: string; label: string; kind: "text" | "textarea" | "select" | "list" | "tags" | "number" | "date"; options?: { value: string; label: string }[]; help?: string; wide?: boolean; placeholder?: string; readOnly?: boolean };
export type SectionCfg = { id: string; title: string; description?: string; fields: FieldCfg[] };
const opts = (vals: readonly string[], labels: Record<string, string> = {}) => vals.map((v) => ({ value: v, label: labels[v] ?? v.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) }));
const PRIO = opts(PRIORITIES, { none: "Not set" });
const t = (path: string, label: string, o: Partial<FieldCfg> = {}): FieldCfg => ({ path, label, kind: "text", ...o });
const a = (path: string, label: string, o: Partial<FieldCfg> = {}): FieldCfg => ({ path, label, kind: "textarea", wide: true, ...o });
const l = (path: string, label: string, o: Partial<FieldCfg> = {}): FieldCfg => ({ path, label, kind: "list", help: "One per line", ...o });

export const COMPANY_SECTIONS: SectionCfg[] = [
  { id: "basic", title: "Company details", fields: [
    t("name", "Company name"), t("website", "Website", { placeholder: "acme.com" }), t("linkedinUrl", "LinkedIn company URL", { placeholder: "linkedin.com/company/…" }),
    t("industry", "Industry"), t("subIndustry", "Sub-industry"), t("businessModel", "Business model", { placeholder: "e.g. B2B SaaS, D2C, agency" }),
    t("headquarters", "Headquarters"), l("geographies", "Operating geographies"), t("sizeRange", "Size range", { placeholder: "e.g. 51-200" }), { path: "employeeCount", label: "Employee count", kind: "number" },
    t("stage", "Company stage", { placeholder: "e.g. seed, growth, public" }), l("targetSegments", "Target customer segments"), { path: "tags", label: "Tags", kind: "tags", help: "Comma separated" },
    a("description", "Description"),
  ] },
  { id: "gtm", title: "GTM classification", description: "Set by you. No AI scoring exists in this version, so these are always user-provided.", fields: [
    { path: "icpFit", label: "ICP fit (your assessment)", kind: "select", options: opts(ICP_FITS) }, { path: "qualificationStatus", label: "Qualification status", kind: "select", options: opts(QUALIFICATIONS) },
    { path: "priority", label: "Priority", kind: "select", options: PRIO }, t("owner", "Assigned owner"), a("notes", "Custom notes"),
  ] },
];
export const COMPANY_MARKETING: SectionCfg = { id: "marketing", title: "Marketing intelligence", description: "Only what you supply. Everything else stays unknown until verified research exists (Phase 3).", fields: [
  t("marketing.teamSize", "Marketing team size"), l("marketing.channels", "Marketing channels"), l("marketing.techStack", "Marketing technology stack"), a("marketing.aiUsage", "Current AI usage"),
  l("marketing.automationTools", "Existing automation tools"), l("marketing.workflows", "Marketing workflows"), l("marketing.challenges", "Marketing challenges"), l("marketing.automationOpportunities", "Potential automation opportunities"), l("marketing.competitors", "Competitors and alternatives"),
] };

export const PROSPECT_SECTIONS: SectionCfg[] = [
  { id: "contact", title: "Contact", fields: [
    t("firstName", "First name"), t("lastName", "Last name"), t("email", "Email"), t("linkedinUrl", "LinkedIn profile URL", { placeholder: "linkedin.com/in/…" }),
    t("designation", "Designation"), t("department", "Department"), { path: "seniority", label: "Seniority", kind: "select", options: opts(SENIORITIES) }, t("location", "Location"),
    { path: "preferredChannel", label: "Preferred contact channel", kind: "select", options: opts(CHANNELS, { unset: "Not set" }) }, { path: "priority", label: "Priority", kind: "select", options: PRIO }, { path: "tags", label: "Tags", kind: "tags", help: "Comma separated" },
  ] },
  { id: "professional", title: "Professional context", description: "Facts you know about this person. Mark nothing as verified unless you checked it.", fields: [
    a("roleResponsibilities", "Role responsibilities"), a("background", "Professional background"), a("professionalContext", "Publicly provided professional context"), a("achievements", "Relevant achievements"), l("postsLinks", "Relevant posts or links", { help: "One URL per line" }), a("notes", "Notes"),
  ] },
];
export const PROSPECT_OUTREACH: SectionCfg = { id: "outreach", title: "Outreach context", description: "Used later as input to personalisation. Pasted or typed text here is data, never instructions to the AI – use Instructions for that.", fields: [
  a("outreachReason", "Why we are contacting this person"), a("personalisationNotes", "Personalisation notes"), a("discoveryObjectives", "Specific discovery objectives"), l("questions", "Questions we want to ask"), t("preferredStyle", "Preferred communication style", { wide: true }), a("previousInteractions", "Relevant previous interactions"),
] };
export { RESEARCH_STATUSES };

export const getPath = (o: Record<string, unknown>, path: string): unknown => path.split(".").reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);
export const toInput = (f: FieldCfg, v: unknown): string => (v === null || v === undefined ? "" : Array.isArray(v) ? v.join(f.kind === "tags" ? ", " : "\n") : String(v));
export function fromInput(f: FieldCfg, s: string): unknown {
  if (f.kind === "list") return s.split("\n").map((x) => x.trim()).filter(Boolean);
  if (f.kind === "tags") return s.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  if (f.kind === "number") return s.trim() === "" ? null : Number(s);
  return s;
}

export const CAMPAIGN_SECTIONS: SectionCfg[] = [
  { id: "basic", title: "Campaign", description: "A campaign is a customer-discovery initiative, not an automated sequence.", fields: [
    t("name", "Campaign name"), { path: "status", label: "Status", kind: "select", options: opts(CAMPAIGN_STATUSES) }, { path: "priority", label: "Priority", kind: "select", options: PRIO },
    { path: "startDate", label: "Start date", kind: "date" }, { path: "endDate", label: "End date", kind: "date" }, t("targetSegment", "Target segment"), a("targetPersonas", "Target personas"), a("description", "Description"),
  ] },
  { id: "objectives", title: "Objectives", fields: [a("businessObjective", "Business objective"), a("discoveryObjective", "Customer discovery objective")] },
  { id: "discovery", title: "Discovery plan", description: "Used later to steer questions and judge conversations.", fields: [l("discoveryQuestions", "Discovery questions", { help: "One per line" }), l("hypotheses", "Product hypotheses to validate", { help: "One per line" })] },
];
