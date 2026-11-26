/**
 * Profile COMPLETENESS and outreach READINESS. These measure how much information we hold, nothing else:
 * not research quality, not verified facts, not likelihood of a response.
 */
type P = Record<string, unknown>;
const has = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === "number" ? true : typeof v === "string" ? v.trim().length > 0 : !!v);

export type Check = { key: string; label: string; ok: boolean; weight: number; missing: string };

export function prospectChecks(p: P, company: P | null): Check[] {
  const c = (key: string, label: string, ok: boolean, weight: number, missing: string): Check => ({ key, label, ok, weight, missing });
  return [
    c("channel", "A contact channel (email or LinkedIn)", has(p.email) || has(p.linkedinUrl), 20, "Add an email address or LinkedIn profile URL – nothing can be sent or researched without one."),
    c("name", "Name", has(p.firstName) || has(p.displayName), 10, "Add the person's name. It is never guessed from an email address."),
    c("role", "Designation", has(p.designation), 10, "Add their job title so messages can be relevant to their role."),
    c("company", "Linked company", has(p.companyId), 10, "Link a company so company context can be used."),
    c("companyId", "Company website or domain known", !!company && (has(company.domain) || has(company.website)), 10, "Add the company website – it anchors research in Phase 3."),
    c("why", "Reason for contacting", has(p.outreachReason), 15, "Write why this person is relevant to your customer discovery."),
    c("objective", "Discovery objective or questions", has(p.discoveryObjectives) || has(p.questions), 10, "State what you want to learn from them."),
    c("context", "Professional context or notes", has(p.professionalContext) || has(p.background) || has(p.notes) || has(p.roleResponsibilities), 10, "Add anything you know about their role, background or work."),
    c("personalisation", "Personalisation notes", has(p.personalisationNotes), 5, "Add observations that make outreach specific to them."),
  ];
}
export const companyChecks = (p: P): Check[] => {
  const c = (key: string, label: string, ok: boolean, weight: number, missing: string): Check => ({ key, label, ok, weight, missing });
  return [
    c("domain", "Website / domain", has(p.domain), 25, "Add the website; it is the strongest identity signal."),
    c("industry", "Industry", has(p.industry), 15, "Add the industry."),
    c("model", "Business model", has(p.businessModel), 10, "Add the business model."),
    c("desc", "Description", has(p.description), 15, "Add what the company does."),
    c("size", "Size", has(p.sizeRange) || has(p.employeeCount), 10, "Add an employee count or size band."),
    c("hq", "Location", has(p.headquarters) || has(p.geographies), 10, "Add headquarters or geographies."),
    c("li", "LinkedIn company page", has(p.linkedinUrl), 5, "Add the company LinkedIn URL."),
    c("mkt", "Marketing information supplied", Object.values((p.marketing as P) ?? {}).some(has), 10, "Add any known marketing team, tools or workflows."),
  ];
};
export const score = (checks: Check[]) => { const total = checks.reduce((n, x) => n + x.weight, 0); return Math.round((checks.filter((x) => x.ok).reduce((n, x) => n + x.weight, 0) / total) * 100); };
export const completenessBucket = (n: number) => (n >= 75 ? "high" : n >= 40 ? "medium" : "low");
/** research readiness = same checks, ≥ 60% and has a channel; explicitly says nothing about evidence */
export const isResearchReady = (checks: Check[]) => checks.find((c) => c.key === "channel")!.ok && score(checks) >= 60;
