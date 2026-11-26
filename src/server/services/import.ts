import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { campaigns, companies, importBatches, importRows, prospects } from "@/db/schema";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";
import { detectMapping, parseCsv, validateRow, type ImportKind, type Mapping, type RowIssue, type Target, type ValidatedRow, IMPORT_KINDS } from "@/lib/crm/csv";
import { emailDomain } from "@/lib/crm/normalize";
import { DomainError, isDomainError } from "./errors";
import { logEvent } from "./activity";
import { createCompany, findCompanyMatches, updateCompany, type CompanyRow } from "./companies";
import { createProspect, findProspectMatches, updateProspect, type ProspectRow } from "./prospects";
import { activeSuppressionsFor } from "./suppression";
import { assignToCampaign } from "./campaigns";

type Row = typeof importRows.$inferSelect;
export type RowStatus = "new" | "invalid" | "blank" | "duplicate_in_file" | "unchanged" | "conflict" | "blocked_suppressed" | "imported" | "filled" | "skipped" | "failed";
export type Resolution = "skip" | "fill_empty" | "create_new" | "link_existing";
export type ConflictInfo = { type: "existing_record" | "possible_duplicate_company"; entity: "company" | "prospect"; existingId: string; existingName: string | null; diffs: { field: string; existing: unknown; incoming: unknown }[] };

const EMPTY = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);
const COMPANY_FIELDS = ["name", "website", "domain", "linkedinUrl", "industry", "businessModel", "description", "headquarters", "sizeRange", "tags", "notes"] as const;
const PROSPECT_FIELDS = ["firstName", "lastName", "displayName", "email", "linkedinUrl", "designation", "department", "seniority", "location", "tags", "notes"] as const;

/** Compare incoming vs existing: `fills` = fields we could fill without overwriting; `differs` = fields that disagree (never overwritten). */
function compare(existing: Record<string, unknown>, incoming: Record<string, unknown>, fields: readonly string[]) {
  const fills: { field: string; existing: unknown; incoming: unknown }[] = []; const differs: typeof fills = [];
  for (const f of fields) {
    const inc = incoming[f]; if (EMPTY(inc)) continue;
    const ex = existing[f];
    if (EMPTY(ex)) fills.push({ field: f, existing: null, incoming: inc });
    else if (Array.isArray(inc) ? (inc as string[]).some((t) => !(ex as string[]).map((x) => x.toLowerCase()).includes(t.toLowerCase())) : JSON.stringify(ex).toLowerCase() !== JSON.stringify(inc).toLowerCase()) differs.push({ field: f, existing: ex, incoming: inc });
  }
  return { fills, differs };
}

export async function createImportBatch(c: Ctx, i: { csvText: string; filename?: string; kind: ImportKind; mode: "skip" | "review"; mapping?: Mapping }) {
  if (!IMPORT_KINDS.includes(i.kind)) throw new DomainError("validation", "Unknown import type.");
  const parsed = parseCsv(i.csvText);
  if ("error" in parsed) throw new DomainError("validation", parsed.error);
  const mapping = i.mapping ?? detectMapping(parsed.headers, i.kind);
  const mapped = new Set(Object.values(mapping));
  const need: Target[] = i.kind === "companies" ? ["company.name"] : i.kind === "combined" ? ["company.name"] : [];
  const missing = need.filter((t) => !mapped.has(t));
  if (missing.length) throw new DomainError("validation", `Map a column to: ${missing.join(", ")}`);
  if (i.kind !== "companies" && !mapped.has("prospect.email") && !mapped.has("prospect.linkedinUrl")) throw new DomainError("validation", "Map an Email or LinkedIn URL column so prospects can be identified.");
  const fileHash = createHash("sha256").update(i.csvText).digest("hex");
  const prior = await c.db.select({ at: importBatches.committedAt }).from(importBatches).where(and(eq(importBatches.workspaceId, c.ws), eq(importBatches.fileHash, fileHash), eq(importBatches.status, "committed"))).orderBy(desc(importBatches.committedAt)).limit(1);

  const rows: ValidatedRow[] = parsed.rows.map((r, idx) => validateRow(r, parsed.headers, mapping, i.kind, idx + 2));
  const seenCompany = new Set<string>(); const seenProspect = new Set<string>();
  const out: { rowNumber: number; status: RowStatus; resolution: string | null; data: object; issues: object[]; matchCompanyId: string | null; matchProspectId: string | null }[] = [];

  for (const v of rows) {
    const base = { rowNumber: v.rowNumber, data: v.data, issues: v.issues as object[], matchCompanyId: null as string | null, matchProspectId: null as string | null, resolution: null as string | null };
    if (v.blank) { out.push({ ...base, status: "blank" }); continue; }
    if (!v.ok) { out.push({ ...base, status: "invalid" }); continue; }
    const co = v.data.company as Record<string, unknown>; const pr = v.data.prospect as Record<string, unknown>;
    const cKey = co.domain ? `d:${co.domain}` : co.linkedinUrl ? `l:${co.linkedinUrl}` : co.name ? `n:${String(co.name).toLowerCase()}` : null;
    const pKey = pr.email ? `e:${pr.email}` : pr.linkedinUrl ? `l:${pr.linkedinUrl}` : null;
    if (i.kind === "companies" && cKey && seenCompany.has(cKey)) { out.push({ ...base, status: "duplicate_in_file", issues: [...base.issues, { severity: "warning", message: "Duplicate of an earlier row in this file – skipped" }] }); continue; }
    if (i.kind !== "companies" && v.hasProspect && pKey && seenProspect.has(pKey)) { out.push({ ...base, status: "duplicate_in_file", issues: [...base.issues, { severity: "warning", message: "Duplicate of an earlier row in this file – skipped" }] }); continue; }
    if (cKey) seenCompany.add(cKey); if (pKey) seenProspect.add(pKey);

    const issues: object[] = [...base.issues]; let status: RowStatus = "new"; let resolution: string | null = null;
    let matchCompanyId: string | null = null; let matchProspectId: string | null = null;
    // company side
    const cm = v.hasCompany ? await findCompanyMatches(c, { name: co.name as string, website: co.website as string, domain: co.domain as string, linkedinUrl: co.linkedinUrl as string }) : null;
    if (cm?.definitive) matchCompanyId = cm.definitive.id;
    // prospect side
    const pm = v.hasProspect ? await findProspectMatches(c, { email: pr.email as string, linkedinUrl: pr.linkedinUrl as string, name: pr.displayName as string, companyId: matchCompanyId }) : null;
    if (pm?.definitive) matchProspectId = pm.definitive.id;

    if (v.hasProspect) {
      const sup = await activeSuppressionsFor(c.db, c, { email: pr.email as string, prospectId: matchProspectId, companyId: matchCompanyId, domain: pr.email ? emailDomain(pr.email as string) : (co.domain as string) });
      if (sup.length || pm?.suppressed.length) { out.push({ ...base, issues: [...issues, { severity: "error", message: `Blocked: this contact/domain is on the suppression list (${(sup[0]?.kind ?? pm?.suppressed[0])})` }], status: "blocked_suppressed", matchCompanyId, matchProspectId }); continue; }
    }
    if (i.kind === "companies") {
      if (cm?.definitive) {
        const [ex] = await c.db.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, cm.definitive.id)));
        const cmp = compare(ex as never, co, COMPANY_FIELDS);
        if (!cmp.fills.length && !cmp.differs.length) status = "unchanged";
        else { status = "conflict"; issues.push({ severity: "warning", message: "Matches an existing company", conflict: { type: "existing_record", entity: "company", existingId: ex.id, existingName: ex.name, diffs: [...cmp.fills, ...cmp.differs] } as ConflictInfo }); }
      } else if (cm?.similar.length) {
        status = "conflict"; issues.push({ severity: "warning", message: `Similar company name: "${cm.similar[0].name}" (different or unknown domain)`, conflict: { type: "possible_duplicate_company", entity: "company", existingId: cm.similar[0].id, existingName: cm.similar[0].name, diffs: [] } as ConflictInfo }); matchCompanyId = cm.similar[0].id;
      }
    } else if (v.hasProspect) {
      if (pm?.definitive) {
        const [ex] = await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, pm.definitive.id)));
        const cmp = compare(ex as never, pr, PROSPECT_FIELDS);
        if (!cmp.fills.length && !cmp.differs.length) status = "unchanged";
        else { status = "conflict"; issues.push({ severity: "warning", message: "Matches an existing prospect", conflict: { type: "existing_record", entity: "prospect", existingId: ex.id, existingName: ex.displayName, diffs: [...cmp.fills, ...cmp.differs] } as ConflictInfo }); }
      } else if (!cm?.definitive && cm?.similar.length && v.hasCompany) {
        status = "conflict"; matchCompanyId = cm.similar[0].id;
        issues.push({ severity: "warning", message: `Company "${co.name}" is similar to existing "${cm.similar[0].name}"`, conflict: { type: "possible_duplicate_company", entity: "company", existingId: cm.similar[0].id, existingName: cm.similar[0].name, diffs: [] } as ConflictInfo });
      }
    } else if (v.hasCompany && cm?.definitive) status = "unchanged"; // combined row with company only
    if (status === "conflict" && i.mode === "skip") resolution = "skip";
    out.push({ ...base, issues, status, resolution, matchCompanyId, matchProspectId });
  }

  const counts = tally(out.map((r) => ({ status: r.status, resolution: r.resolution })), rows.length);
  return c.db.transaction(async (tx) => {
    const [b] = await tx.insert(importBatches).values({ workspaceId: c.ws, kind: i.kind, filename: i.filename?.slice(0, 255) ?? null, fileHash, mode: i.mode, mapping, counts: { ...counts, warnings: parsed.warnings, previouslyImportedAt: prior[0]?.at ?? null } }).returning();
    for (let k = 0; k < out.length; k += 200) await tx.insert(importRows).values(out.slice(k, k + 200).map((r) => ({ ...r, batchId: b.id, workspaceId: c.ws })));
    await logEvent(tx, c, { entityType: "import", entityId: b.id, type: "import.created", summary: `CSV import prepared (${rows.length} rows)`, meta: { ...counts, kind: i.kind }, origin: "csv_import" });
    return b;
  });
}

function tally(rows: { status: string; resolution: string | null }[], total: number) {
  const n = (s: string) => rows.filter((r) => r.status === s).length;
  return { total, new: n("new"), invalid: n("invalid"), blank: n("blank"), duplicateInFile: n("duplicate_in_file"), unchanged: n("unchanged"), blockedSuppressed: n("blocked_suppressed"), conflicts: rows.filter((r) => r.status === "conflict").length, conflictsUnresolved: rows.filter((r) => r.status === "conflict" && !r.resolution).length, imported: n("imported"), filled: n("filled"), skipped: n("skipped"), failed: n("failed") };
}

export async function setRowResolutions(c: Ctx, batchId: string, rowIds: string[] | "all", resolution: Resolution) {
  const [b] = await c.db.select().from(importBatches).where(and(eq(importBatches.workspaceId, c.ws), eq(importBatches.id, batchId)));
  if (!b) throw new DomainError("not_found", "Import not found");
  if (b.status === "committed") throw new DomainError("conflict", "This import is already committed.");
  await c.db.update(importRows).set({ resolution }).where(and(eq(importRows.batchId, batchId), eq(importRows.status, "conflict"), rowIds === "all" ? undefined : inArray(importRows.id, rowIds)));
  await refreshCounts(c.db, batchId);
}
async function refreshCounts(q: Q, batchId: string) {
  const rows = await q.select({ status: importRows.status, resolution: importRows.resolution }).from(importRows).where(eq(importRows.batchId, batchId));
  const [b] = await q.select().from(importBatches).where(eq(importBatches.id, batchId));
  const keep = b.counts as Record<string, unknown>;
  await q.update(importBatches).set({ counts: { ...keep, ...tally(rows, rows.length) } }).where(eq(importBatches.id, batchId));
}

async function campaignIdsByName(q: Q, c: Ctx, names: string[]) {
  if (!names.length) return { ids: [] as string[], missing: [] as string[] };
  const rows = await q.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(and(eq(campaigns.workspaceId, c.ws), sql`lower(${campaigns.name}) = any(${sql`ARRAY[${sql.join(names.map((n) => sql`${n.toLowerCase()}`), sql`, `)}]::text[]`})`));
  return { ids: rows.map((r) => r.id), missing: names.filter((n) => !rows.some((r) => r.name.toLowerCase() === n.toLowerCase())) };
}

/** Apply a prepared batch. One savepoint per row: a failing row is recorded and rolled back without affecting the others. Existing data is only ever filled, never overwritten. */
export async function commitImportBatch(c: Ctx, batchId: string) {
  return c.db.transaction(async (tx) => {
    const [b] = await tx.select().from(importBatches).where(and(eq(importBatches.workspaceId, c.ws), eq(importBatches.id, batchId))).for("update");
    if (!b) throw new DomainError("not_found", "Import not found");
    if (b.status === "committed") throw new DomainError("conflict", "This import was already committed (imports are applied once).");
    const rows = await tx.select().from(importRows).where(eq(importRows.batchId, batchId)).orderBy(asc(importRows.rowNumber));
    const kind = b.kind as ImportKind;
    for (const r of rows) {
      let status: RowStatus = r.status as RowStatus; let note = r.resultNote;
      if (status === "new" || (status === "conflict" && r.resolution && r.resolution !== "skip")) {
        try {
          const res = await tx.transaction((sp) => applyRow(sp, c, r, kind));
          status = res.status; note = res.note;
        } catch (e) {
          status = isDomainError(e) && (e.code === "duplicate" || e.code === "suppressed") ? "skipped" : "failed";
          note = e instanceof Error ? e.message.slice(0, 300) : "Unknown error";
        }
      } else if (status === "conflict") { status = "skipped"; note = r.resolution === "skip" ? "Skipped (conflict)" : "Conflict left unresolved – skipped"; }
      else if (["unchanged", "duplicate_in_file", "blocked_suppressed"].includes(status)) { note = note ?? (status === "unchanged" ? "Already up to date" : null); }
      await tx.update(importRows).set({ status: ["imported", "filled", "skipped", "failed", "invalid", "blank", "unchanged", "duplicate_in_file", "blocked_suppressed"].includes(status) ? status : "skipped", resultNote: note }).where(eq(importRows.id, r.id));
    }
    const final = await tx.select({ status: importRows.status, resolution: importRows.resolution }).from(importRows).where(eq(importRows.batchId, batchId));
    const counts = tally(final, final.length);
    await tx.update(importBatches).set({ status: "committed", committedAt: new Date(), counts: { ...(b.counts as object), ...counts, conflictsUnresolved: 0 } }).where(eq(importBatches.id, batchId));
    await logEvent(tx, c, { entityType: "import", entityId: batchId, type: "import.committed", summary: `CSV import committed: ${counts.imported} imported, ${counts.filled} updated (empty fields only), ${counts.skipped + counts.unchanged + counts.duplicateInFile} skipped, ${counts.invalid} invalid`, meta: { ...counts }, origin: "csv_import" });
    return { batchId, counts };
  });
}

async function applyRow(tx: Q, c: Ctx, r: Row, kind: ImportKind): Promise<{ status: RowStatus; note: string }> {
  const d = r.data as { company: Record<string, unknown>; prospect: Record<string, unknown>; campaigns: string[] };
  const co = d.company; const pr = d.prospect; const res = r.resolution as Resolution | null;
  const hasProspect = kind !== "companies" && !!(pr.email || pr.linkedinUrl);
  let company: CompanyRow | null = null; let created = false; const notes: string[] = [];

  // 1. existing-record conflict + fill_empty → fill only empty fields
  if (r.status === "conflict" && res === "fill_empty") {
    if (kind === "companies" && r.matchCompanyId) {
      const [ex] = await tx.select().from(companies).where(eq(companies.id, r.matchCompanyId));
      const patch = Object.fromEntries(compare(ex as never, co, COMPANY_FIELDS).fills.filter((f) => f.field !== "name").map((f) => [f.field === "domain" ? "website" : f.field, f.incoming]));
      delete patch.domain;
      if (co.tags) patch.tags = [...new Set([...(ex.tags ?? []), ...(co.tags as string[])])];
      if (Object.keys(patch).length) await updateCompany(c, ex.id, patch, { origin: "imported", eventOrigin: "csv_import" }, tx);
      await assignCampaigns(tx, c, d.campaigns, { companyIds: [ex.id] }, notes);
      return { status: "filled", note: `Filled empty fields on the existing company${notes.length ? ` · ${notes.join("; ")}` : ""}` };
    }
    if (r.matchProspectId) {
      const [ex] = await tx.select().from(prospects).where(eq(prospects.id, r.matchProspectId));
      const patch = Object.fromEntries(compare(ex as never, pr, PROSPECT_FIELDS).fills.filter((f) => !["displayName", "email"].includes(f.field) || !ex.displayName).map((f) => [f.field, f.incoming]));
      if (pr.tags) patch.tags = [...new Set([...(ex.tags ?? []), ...(pr.tags as string[])])];
      if (Object.keys(patch).length) await updateProspect(c, ex.id, patch, { origin: "imported", eventOrigin: "csv_import" }, tx);
      await assignCampaigns(tx, c, d.campaigns, { prospectIds: [ex.id] }, notes);
      return { status: "filled", note: `Filled empty fields on the existing prospect${notes.length ? ` · ${notes.join("; ")}` : ""}` };
    }
  }

  // 2. company
  if (co.name || co.domain) {
    if (r.matchCompanyId && (r.status === "new" || res === "link_existing")) { [company] = await tx.select().from(companies).where(eq(companies.id, r.matchCompanyId)); }
    else {
      const m = await findCompanyMatches(c, { name: co.name as string, website: co.website as string, domain: co.domain as string, linkedinUrl: co.linkedinUrl as string }, undefined, tx);
      if (m.definitive) [company] = await tx.select().from(companies).where(eq(companies.id, m.definitive.id));
      else if (co.name) { company = await createCompany(c, { ...co, website: co.website ?? co.domain }, { origin: "imported", eventOrigin: "csv_import" }, tx); created = true; }
    }
  }
  if (kind === "companies") {
    if (company) await assignCampaigns(tx, c, d.campaigns, { companyIds: [company.id] }, notes);
    return { status: created ? "imported" : "unchanged", note: `${created ? "Company created" : "Existing company"}${notes.length ? ` · ${notes.join("; ")}` : ""}` };
  }
  // 3. prospect
  if (!hasProspect) {
    if (company) await assignCampaigns(tx, c, d.campaigns, { companyIds: [company.id] }, notes);
    return { status: created ? "imported" : "unchanged", note: "Company only (no email/LinkedIn on this row)" };
  }
  const p: ProspectRow = await createProspect(c, { ...pr, companyId: company?.id ?? null }, { origin: "imported", eventOrigin: "csv_import" }, tx);
  await assignCampaigns(tx, c, d.campaigns, { prospectIds: [p.id], ...(created && company ? { companyIds: [company.id] } : {}) }, notes);
  return { status: "imported", note: `${created ? "Company + prospect created" : company ? "Prospect created and linked to existing company" : "Prospect created"}${notes.length ? ` · ${notes.join("; ")}` : ""}` };
}
async function assignCampaigns(tx: Q, c: Ctx, names: string[], target: { companyIds?: string[]; prospectIds?: string[] }, notes: string[]) {
  if (!names.length) return;
  const { ids, missing } = await campaignIdsByName(tx, c, names);
  for (const id of ids) await assignToCampaign(c, id, target, tx);
  if (missing.length) notes.push(`campaign not found, not assigned: ${missing.join(", ")}`);
}

export async function getImportBatch(c: Ctx, id: string, o: { status?: string; limit?: number } = {}) {
  const [b] = await c.db.select().from(importBatches).where(and(eq(importBatches.workspaceId, c.ws), eq(importBatches.id, id)));
  if (!b) throw new DomainError("not_found", "Import not found");
  const rows = await c.db.select().from(importRows).where(and(eq(importRows.batchId, id), o.status ? eq(importRows.status, o.status) : undefined)).orderBy(asc(importRows.rowNumber)).limit(o.limit ?? 300);
  return { batch: b, rows };
}
export const listImportBatches = (c: Ctx, limit = 20) => c.db.select().from(importBatches).where(eq(importBatches.workspaceId, c.ws)).orderBy(desc(importBatches.createdAt)).limit(limit);
export type { RowIssue };
