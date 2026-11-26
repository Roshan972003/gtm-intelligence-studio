import { z } from "zod";
import { buildDisplayName, canonicalLinkedIn, canonicalWebsite, normalizeDomain, normalizeEmail, normalizeTags, splitName } from "./normalize";

export const CSV_LIMITS = { maxBytes: 5 * 1024 * 1024, maxRows: 5000, maxColumns: 100, maxCell: 20000 } as const;

export type ParsedCsv = { headers: string[]; rows: string[][]; delimiter: string; warnings: string[] } | { error: string };

/** RFC 4180 parser: quotes, escaped quotes, CRLF/LF, embedded newlines, BOM, auto-detected delimiter (, ; tab). */
export function parseCsv(input: string): ParsedCsv {
  if (new TextEncoder().encode(input).length > CSV_LIMITS.maxBytes) return { error: `File is larger than the ${CSV_LIMITS.maxBytes / 1024 / 1024} MB limit.` };
  const text = input.replace(/^﻿/, "");
  if (!text.trim()) return { error: "The file is empty." };
  if (text.includes("\u0000")) return { error: "This does not look like a text CSV file (binary content found)." };
  const first = text.split(/\r?\n/, 1)[0];
  const delimiter = [",", ";", "\t"].map((d) => ({ d, n: first.split(d).length })).sort((a, b) => b.n - a.n)[0].d;
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let inQ = false; let i = 0;
  for (; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += c;
    } else if (c === '"' && cell === "") inQ = true;
    else if (c === delimiter) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); cell = ""; rows.push(row); row = []; }
    else cell += c;
    if (rows.length > CSV_LIMITS.maxRows + 1) return { error: `Too many rows (limit ${CSV_LIMITS.maxRows}). Split the file and import in parts.` };
  }
  if (inQ) return { error: "Malformed CSV: a quoted field is never closed." };
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  const [headerRow, ...body] = rows;
  const headers = headerRow.map((h) => h.trim());
  if (headers.length > CSV_LIMITS.maxColumns) return { error: `Too many columns (limit ${CSV_LIMITS.maxColumns}).` };
  if (headers.every((h) => !h)) return { error: "The first row must contain column headers." };
  const warnings: string[] = [];
  let ragged = 0;
  const norm = body.map((r) => { if (r.length !== headers.length) ragged++; return Array.from({ length: headers.length }, (_, k) => (r[k] ?? "").slice(0, CSV_LIMITS.maxCell)); });
  if (ragged) warnings.push(`${ragged} row(s) had a different number of columns than the header; missing cells were treated as empty and extras ignored.`);
  return { headers, rows: norm, delimiter, warnings };
}

export const IMPORT_KINDS = ["companies", "prospects", "combined"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const TARGETS = [
  "company.name", "company.website", "company.domain", "company.linkedinUrl", "company.industry", "company.businessModel", "company.description", "company.headquarters", "company.sizeRange", "company.tags", "company.notes",
  "prospect.firstName", "prospect.lastName", "prospect.displayName", "prospect.email", "prospect.linkedinUrl", "prospect.designation", "prospect.department", "prospect.seniority", "prospect.location", "prospect.tags", "prospect.notes",
  "campaign",
] as const;
export type Target = (typeof TARGETS)[number];
export const TARGET_LABELS: Record<Target, string> = {
  "company.name": "Company name", "company.website": "Company website", "company.domain": "Company domain", "company.linkedinUrl": "Company LinkedIn", "company.industry": "Industry", "company.businessModel": "Business model", "company.description": "Company description", "company.headquarters": "Headquarters", "company.sizeRange": "Company size", "company.tags": "Company tags", "company.notes": "Company notes",
  "prospect.firstName": "First name", "prospect.lastName": "Last name", "prospect.displayName": "Full name", "prospect.email": "Email", "prospect.linkedinUrl": "Prospect LinkedIn", "prospect.designation": "Designation / title", "prospect.department": "Department", "prospect.seniority": "Seniority", "prospect.location": "Location", "prospect.tags": "Prospect tags", "prospect.notes": "Prospect notes",
  campaign: "Campaign",
};
export type Mapping = Record<string, Target | "ignore">;

const key = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");
/** header (normalised) → target; some depend on the import kind. */
export function detectMapping(headers: string[], kind: ImportKind): Mapping {
  const person = kind !== "companies";
  const table: Record<string, Target> = {
    companyname: "company.name", company: "company.name", organization: "company.name", organisation: "company.name", account: "company.name", accountname: "company.name",
    website: "company.website", companywebsite: "company.website", url: "company.website", site: "company.website", domain: "company.domain", companydomain: "company.domain", companylinkedin: "company.linkedinUrl", companylinkedinurl: "company.linkedinUrl",
    industry: "company.industry", sector: "company.industry", businessmodel: "company.businessModel", description: "company.description", companydescription: "company.description", about: "company.description",
    headquarters: "company.headquarters", hq: "company.headquarters", size: "company.sizeRange", companysize: "company.sizeRange", employees: "company.sizeRange", employeecount: "company.sizeRange",
    firstname: "prospect.firstName", givenname: "prospect.firstName", lastname: "prospect.lastName", surname: "prospect.lastName", familyname: "prospect.lastName", name: person ? "prospect.displayName" : "company.name", fullname: "prospect.displayName", contactname: "prospect.displayName",
    email: "prospect.email", emailaddress: "prospect.email", workemail: "prospect.email", jobtitle: "prospect.designation", title: "prospect.designation", designation: "prospect.designation", role: "prospect.designation", position: "prospect.designation",
    linkedin: person ? "prospect.linkedinUrl" : "company.linkedinUrl", linkedinurl: person ? "prospect.linkedinUrl" : "company.linkedinUrl", linkedinprofile: "prospect.linkedinUrl", profileurl: "prospect.linkedinUrl",
    department: "prospect.department", seniority: "prospect.seniority", location: person ? "prospect.location" : "company.headquarters", city: person ? "prospect.location" : "company.headquarters", country: person ? "prospect.location" : "company.headquarters",
    notes: person ? "prospect.notes" : "company.notes", note: person ? "prospect.notes" : "company.notes", comments: person ? "prospect.notes" : "company.notes",
    tags: person ? "prospect.tags" : "company.tags", labels: person ? "prospect.tags" : "company.tags", campaign: "campaign", campaigns: "campaign", campaignname: "campaign",
  };
  const used = new Set<Target>(); const out: Mapping = {};
  for (const h of headers) {
    const t = table[key(h)];
    if (t && !used.has(t) && (kind !== "companies" || !t.startsWith("prospect.")) && (kind !== "prospects" || t !== "company.notes")) { out[h] = t; used.add(t); } else out[h] = "ignore";
  }
  return out;
}

export type MappedRow = { company: Record<string, unknown>; prospect: Record<string, unknown>; campaigns: string[] };
export type RowIssue = { severity: "error" | "warning"; field?: string; message: string };
export type ValidatedRow = { rowNumber: number; blank: boolean; data: MappedRow; issues: RowIssue[]; ok: boolean; hasProspect: boolean; hasCompany: boolean };

const SENIORITY = new Set(["founder", "c_level", "vp", "director", "manager", "individual_contributor", "other", "unknown"]);
const seniorityOf = (v: string) => { const s = v.toLowerCase().replace(/[^a-z]+/g, "_").replace(/^_|_$/g, ""); return SENIORITY.has(s) ? s : null; };
const clip = (s: string, n: number) => s.trim().slice(0, n);

/** Map + validate one raw row. Unknown stays unknown: empty cells produce no field at all. */
export function validateRow(raw: string[], headers: string[], mapping: Mapping, kind: ImportKind, rowNumber: number): ValidatedRow {
  const get = (t: Target) => { const i = headers.findIndex((h) => mapping[h] === t); return i >= 0 ? (raw[i] ?? "").trim() : ""; };
  const blank = raw.every((c) => !c.trim());
  const issues: RowIssue[] = []; const company: Record<string, unknown> = {}; const prospect: Record<string, unknown> = {};
  const err = (field: string, message: string) => issues.push({ severity: "error", field, message });
  const set = (o: Record<string, unknown>, k: string, v: string, max: number) => { if (v) o[k] = clip(v, max); };

  set(company, "name", get("company.name"), 200);
  const web = get("company.website"); const dom = get("company.domain");
  if (web) { const c = canonicalWebsite(web); if (c) { company.website = c.website; company.domain = c.domain; } else err("company.website", `Invalid website URL "${clip(web, 60)}"`); }
  if (dom) { const d = normalizeDomain(dom); if (d) { if (company.domain && company.domain !== d) err("company.domain", "Website and domain columns disagree"); company.domain = d; } else err("company.domain", `Invalid domain "${clip(dom, 60)}"`); }
  const cli = get("company.linkedinUrl"); if (cli) { const c = canonicalLinkedIn(cli, "company"); if (c) company.linkedinUrl = c; else err("company.linkedinUrl", "Not a LinkedIn company URL"); }
  set(company, "industry", get("company.industry"), 200); set(company, "businessModel", get("company.businessModel"), 200); set(company, "description", get("company.description"), 5000);
  set(company, "headquarters", get("company.headquarters"), 200); set(company, "sizeRange", get("company.sizeRange"), 100); set(company, "notes", get("company.notes"), 20000);
  const ct = normalizeTags(get("company.tags")); if (ct.length) company.tags = ct;

  const em = get("prospect.email");
  if (em) { const e = normalizeEmail(em); if (e) prospect.email = e; else err("prospect.email", `Invalid email address "${clip(em, 60)}"`); }
  const pl = get("prospect.linkedinUrl"); if (pl) { const c = canonicalLinkedIn(pl, "person"); if (c) prospect.linkedinUrl = c; else err("prospect.linkedinUrl", "Not a LinkedIn profile URL (expected linkedin.com/in/…)"); }
  set(prospect, "firstName", get("prospect.firstName"), 100); set(prospect, "lastName", get("prospect.lastName"), 100);
  const full = get("prospect.displayName");
  if (full && !prospect.firstName && !prospect.lastName) { const s = splitName(clip(full, 200)); prospect.firstName = s.firstName; if (s.lastName) prospect.lastName = s.lastName; }
  const dn = buildDisplayName(prospect.firstName as string, prospect.lastName as string) ?? (full ? clip(full, 200) : null); if (dn) prospect.displayName = dn;
  set(prospect, "designation", get("prospect.designation"), 200); set(prospect, "department", get("prospect.department"), 200); set(prospect, "location", get("prospect.location"), 200); set(prospect, "notes", get("prospect.notes"), 20000);
  const sen = get("prospect.seniority"); if (sen) { const s = seniorityOf(sen); if (s) prospect.seniority = s; else issues.push({ severity: "warning", field: "prospect.seniority", message: `Seniority "${clip(sen, 30)}" not recognised; left unknown` }); }
  const pt = normalizeTags(get("prospect.tags")); if (pt.length) prospect.tags = pt;
  const campaigns = normalizeTags(get("campaign"));

  const hasProspect = !!(prospect.email || prospect.linkedinUrl);
  // a "Notes"/"Tags" column in a combined file belongs to the person; on a company-only row it belongs to the company (never silently dropped)
  if (!hasProspect && kind === "combined") {
    if (prospect.notes && !company.notes) { company.notes = prospect.notes; delete prospect.notes; }
    if (prospect.tags && !company.tags) { company.tags = prospect.tags; delete prospect.tags; }
  }
  const hasCompany = !!company.name;
  if (!blank) {
    if (kind === "companies" && !hasCompany) err("company.name", "Company name is required");
    if (kind === "prospects" && !hasProspect) err("prospect.email", "Each prospect needs an email address or a LinkedIn URL");
    if (kind === "combined" && !hasCompany) err("company.name", "Company name is required");
    if (kind !== "companies" && !hasProspect && (prospect.firstName || prospect.lastName || prospect.designation)) issues.push({ severity: "warning", message: "Person details without an email or LinkedIn URL – only the company will be imported" });
  }
  return { rowNumber, blank, data: { company, prospect, campaigns }, issues, ok: !issues.some((i) => i.severity === "error"), hasProspect, hasCompany };
}

export const SAMPLE_CSV = [
  "Company Name,Website,Industry,First Name,Last Name,Email,Job Title,LinkedIn URL,Tags,Campaign,Notes",
  "Example Co (sample),https://example.com,Software,Jane,Doe,jane.doe@example.com,Head of Marketing,https://www.linkedin.com/in/example-jane,sample;demo,Sample campaign,SAMPLE ROW – delete before importing real data",
  "Sample Industries,sample-industries.test,Manufacturing,,,,,,sample,,Company-only row (no person)",
].join("\r\n") + "\r\n";

export const ImportOptionsSchema = z.object({ kind: z.enum(IMPORT_KINDS), mode: z.enum(["skip", "review"]), filename: z.string().max(255).optional() });
