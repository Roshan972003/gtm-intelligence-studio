import { z } from "zod";

/** URL ⇄ query model shared by the lists, saved views and exports. Multi-values are comma separated. */
const csv = z.string().optional().transform((s) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 50) : []));
const base = {
  q: z.string().trim().max(200).optional().transform((s) => s ?? ""),
  tag: csv, campaign: csv, priority: csv, research: csv, completeness: csv,
  suppressed: z.enum(["", "yes", "no"]).optional().catch("").transform((s) => s ?? ""),
  archived: z.enum(["active", "archived", "all"]).optional().catch("active").transform((s) => s ?? "active"),
  dir: z.enum(["asc", "desc"]).optional().catch("desc").transform((s) => s ?? "desc"),
  page: z.coerce.number().int().min(1).max(100000).optional().catch(1).transform((n) => n ?? 1),
  pageSize: z.coerce.number().int().min(5).max(200).optional().catch(25).transform((n) => n ?? 25),
};
export const CompanyQuerySchema = z.object({ ...base, industry: csv, businessModel: csv, size: csv, geography: csv, icpFit: csv, qualification: csv, sort: z.enum(["name", "created", "updated", "completeness", "priority", "people"]).optional().catch("created").transform((s) => s ?? "created") });
export const ProspectQuerySchema = z.object({ ...base, company: csv, industry: csv, businessModel: csv, size: csv, designation: z.string().max(100).optional().transform((s) => s ?? ""), seniority: csv, geography: csv, engagement: csv, channel: z.enum(["", "email", "linkedin"]).optional().catch("").transform((s) => s ?? ""), sort: z.enum(["name", "created", "updated", "completeness", "priority", "company"]).optional().catch("created").transform((s) => s ?? "created") });
export type CompanyQuery = z.infer<typeof CompanyQuerySchema>;
export type ProspectQuery = z.infer<typeof ProspectQuerySchema>;

type SP = Record<string, string | string[] | undefined>;
const flat = (sp: SP) => Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
export const parseCompanyQuery = (sp: SP): CompanyQuery => CompanyQuerySchema.parse(flat(sp));
export const parseProspectQuery = (sp: SP): ProspectQuery => ProspectQuerySchema.parse(flat(sp));

/** Query → URLSearchParams, omitting defaults, for links / saved views. */
export function toParams(q: Record<string, unknown>, omit: string[] = ["page"]): URLSearchParams {
  const p = new URLSearchParams();
  const defaults: Record<string, unknown> = { archived: "active", dir: "desc", pageSize: 25, sort: "created", page: 1 };
  for (const [k, v] of Object.entries(q)) {
    if (omit.includes(k) || v === "" || v === undefined || (Array.isArray(v) && !v.length) || defaults[k] === v) continue;
    p.set(k, Array.isArray(v) ? v.join(",") : String(v));
  }
  return p;
}
