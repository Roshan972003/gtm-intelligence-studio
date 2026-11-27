/** One-off cleanup of wrong targets found in the first find-and-draft run (listicle site and software vendor); archives (not deletes) the too-large firm's old draft. */
import { and, eq, inArray } from "drizzle-orm";
import { companies, outreachDrafts, prospects } from "@/db/schema";
import { getDb } from "@/server/db/client";
import { ensureWorkspace } from "@/server/db/context";
import { deleteProspectPermanently, setProspectsArchived } from "@/server/services/prospects";
import { deleteCompanyPermanently, setCompaniesArchived } from "@/server/services/companies";
import { archiveDraft } from "@/server/outreach/drafts";
(async () => {
  const db = await getDb(); const c = { db, ws: await ensureWorkspace(db), actor: "cleanup" };
  for (const domain of ["builtin.com", "vantagepoint.io"]) {
    const [co] = await db.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.domain, domain))); if (!co) { console.log("not found", domain); continue; }
    const ps = await db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.companyId, co.id)));
    for (const p of ps) { await setProspectsArchived(c, [p.id], true); await deleteProspectPermanently(c, p.id, p.displayName ?? p.emailNormalized ?? ""); console.log("deleted prospect", p.displayName, "of", domain); }
    await setCompaniesArchived(c, [co.id], true); await deleteCompanyPermanently(c, co.id, co.name); console.log("deleted company", co.name, domain);
  }
  const [eb] = await db.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.domain, "eidebailly.com")));
  if (eb) { const ps = await db.select({ id: prospects.id }).from(prospects).where(eq(prospects.companyId, eb.id)); const ds = ps.length ? await db.select({ id: outreachDrafts.id }).from(outreachDrafts).where(inArray(outreachDrafts.prospectId, ps.map((p) => p.id))) : []; for (const d of ds) await archiveDraft(c, d.id).catch(() => undefined); console.log("archived", ds.length, "old Eide Bailly draft(s) (firm is above the 2,500-employee range)"); }
  process.exit(0);
})().catch((e) => { console.error("FAIL", e instanceof Error ? e.message : e); process.exit(1); });
