import { z } from "zod";
import type { Ctx } from "../db/context";
import { isDomainError } from "./errors";
import { rateLimit } from "./rate-limit";
import { createCompany, findCompanyMatches, getCompany, type CompanyMatches } from "./companies";
import { createProspect, findProspectMatches, type ProspectMatches } from "./prospects";
import { normalizeDomain } from "@/lib/crm/normalize";
import { assignToCampaign } from "./campaigns";
import { addFact } from "./provenance";

const T = (n: number) => z.string().trim().max(n).optional();
export const QuickAddSchema = z.object({
  channel: z.enum(["email", "linkedin"]),
  companyName: T(200), website: T(2000), email: T(320), name: T(200), designation: T(200), linkedinUrl: T(500),
  /** raw pasted/free text – preserved verbatim as the source note */
  notes: T(50000), campaignId: z.string().uuid().optional(),
  /** fields the user confirmed from Smart Paste (deterministic extraction) – recorded as provenance evidence */
  extracted: z.array(z.object({ field: z.string().max(40), value: z.string().max(500), snippet: z.string().max(300), method: z.string().max(40) })).max(30).optional(),
  companyChoice: z.object({ mode: z.enum(["auto", "link", "new"]), companyId: z.string().uuid().optional() }).default({ mode: "auto" }),
});
export type QuickAddInput = z.input<typeof QuickAddSchema>;

export type LookupResult = { company: CompanyMatches | null; prospect: ProspectMatches | null };
/** Live duplicate/identity hints while typing. Read-only. */
export async function quickAddLookup(c: Ctx, f: { companyName?: string; website?: string; email?: string; linkedinUrl?: string; name?: string; companyId?: string | null }): Promise<LookupResult> {
  rateLimit(`lookup:${c.ws}`, 300, 60_000);
  const company = f.companyName || f.website ? await findCompanyMatches(c, { name: f.companyName, website: f.website }) : null;
  const companyId = f.companyId ?? company?.definitive?.id ?? null;
  const prospect = f.email || f.linkedinUrl || f.name ? await findProspectMatches(c, { email: f.email, linkedinUrl: f.linkedinUrl, name: f.name, companyId }) : null;
  return { company, prospect };
}

export type QuickAddResult =
  | { status: "created"; prospectId: string; companyId: string | null; companyCreated: boolean; linkedExistingCompany: boolean }
  | { status: "needs_company_decision"; similar: CompanyMatches["similar"] }
  | { status: "duplicate"; existingId: string; message: string }
  | { status: "error"; message: string; fieldErrors?: Record<string, string>; code: string };

export async function quickAdd(c: Ctx, raw: unknown): Promise<QuickAddResult> {
  rateLimit(`quickadd:${c.ws}`, 120, 60_000);
  const r = QuickAddSchema.safeParse(raw);
  if (!r.success) return { status: "error", code: "validation", message: r.error.issues[0]?.message ?? "Invalid input", fieldErrors: Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const i = r.data; const fe: Record<string, string> = {};
  // only what the chosen channel needs
  if (i.channel === "email") { if (!i.email) fe.email = "Email is required for email outreach"; if (!i.companyName) fe.companyName = "Company name is required for email outreach"; }
  else if (!i.linkedinUrl) fe.linkedinUrl = "LinkedIn URL is required for LinkedIn outreach";
  if (Object.keys(fe).length) return { status: "error", code: "validation", message: Object.values(fe)[0], fieldErrors: fe };
  if (i.website && !normalizeDomain(i.website)) return { status: "error", code: "validation", message: "Website is not a valid public URL or domain", fieldErrors: { website: "Invalid website" } };

  try {
    return await c.db.transaction(async (tx) => {
      let companyId: string | null = null; let companyCreated = false; let linked = false;
      if (i.companyChoice.mode === "link" && i.companyChoice.companyId) { companyId = (await getCompany(c, i.companyChoice.companyId, tx)).id; linked = true; }
      else if (i.companyName || i.website) {
        const m = await findCompanyMatches(c, { name: i.companyName, website: i.website }, undefined, tx);
        if (m.definitive) { companyId = m.definitive.id; linked = true; }
        else if (m.similar.length && i.companyChoice.mode !== "new") return { status: "needs_company_decision", similar: m.similar } as QuickAddResult;
        else if (i.companyName) {
          const co = await createCompany(c, { name: i.companyName, website: i.website || undefined }, { origin: "user_provided", eventOrigin: "quick_add", sourceNote: i.notes }, tx);
          companyId = co.id; companyCreated = true;
        }
      }
      const p = await createProspect(c, { companyId, displayName: i.name || undefined, email: i.email || undefined, linkedinUrl: i.linkedinUrl || undefined, designation: i.designation || undefined, preferredChannel: i.channel, sourceNote: i.notes }, { origin: "user_provided", eventOrigin: "quick_add", sourceNote: i.notes }, tx);
      if (i.campaignId) await assignToCampaign(c, i.campaignId, { prospectIds: [p.id] }, tx);
      for (const x of i.extracted ?? []) {
        const [kind, field] = x.field.split(".") as ["prospect" | "company", string];
        const target = kind === "company" ? companyId : p.id;
        if (target && (kind === "company" || kind === "prospect") && field) await addFact(tx, c, kind, target, { field: field === "displayName" ? "displayName" : field, value: x.value, origin: "user_provided", sourceNote: `Extracted from pasted text (deterministic ${x.method}); confirmed by user`, evidenceExcerpt: x.snippet });
      }
      return { status: "created", prospectId: p.id, companyId, companyCreated, linkedExistingCompany: linked } as QuickAddResult;
    });
  } catch (e) {
    if (isDomainError(e)) {
      if (e.code === "duplicate" && e.extra.existingId) return { status: "duplicate", existingId: e.extra.existingId, message: e.message };
      return { status: "error", code: e.code, message: e.message, fieldErrors: e.extra.fieldErrors };
    }
    throw e;
  }
}
