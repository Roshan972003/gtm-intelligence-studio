import Link from "next/link";
import type { Metadata } from "next";
import { and, eq } from "drizzle-orm";
import { campaignCompanies, campaignProspects, prospects } from "@/db/schema";
import { getContext } from "@/server/db/context";
import { listProspects } from "@/server/services/prospects";
import { listCampaigns } from "@/server/services/campaigns";
import { parseProspectQuery } from "@/lib/crm/list-query";
import { getOutreachSettings } from "@/server/outreach/settings";
import { BulkClient } from "@/components/outreach/bulk";
import { Badge } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bulk drafts" };
type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || null;

export default async function BulkPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams; const c = await getContext(); const campaign = one(sp.campaign); const company = one(sp.company);
  const [list, camps, s] = await Promise.all([listProspects(c, parseProspectQuery({ pageSize: "100", sort: "updated", dir: "desc" })), listCampaigns(c), getOutreachSettings(c)]);
  let pre: string[] = one(sp.prospect) ? [one(sp.prospect)!] : [];
  if (campaign && /^[0-9a-f-]{36}$/i.test(campaign)) { const a = await c.db.select({ id: campaignProspects.prospectId }).from(campaignProspects).where(and(eq(campaignProspects.workspaceId, c.ws), eq(campaignProspects.campaignId, campaign))); const b = await c.db.select({ id: prospects.id }).from(campaignCompanies).innerJoin(prospects, eq(prospects.companyId, campaignCompanies.companyId)).where(and(eq(campaignCompanies.workspaceId, c.ws), eq(campaignCompanies.campaignId, campaign))); pre = [...new Set([...a, ...b].map((x) => x.id))].slice(0, s.batchLimit); }
  if (company && /^[0-9a-f-]{36}$/i.test(company)) pre = list.rows.filter((p) => p.companyId === company).map((p) => p.id).slice(0, s.batchLimit);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold tracking-tight">Bulk draft generation</h2><Badge tone="success">Drafts only · nothing is approved or sent</Badge><div className="ml-auto flex gap-3 text-xs"><Link className="underline" href="/outreach">Studio</Link><Link className="underline" href="/outreach/library">Library</Link></div></div>
      <p className="max-w-3xl text-[13px] text-muted">Each prospect is generated independently with its own evidence, instructions and suppression check. Initial batch limit: {s.batchLimit} (configurable in Settings).</p>
      <BulkClient prospects={list.rows.map((p) => ({ id: p.id, name: p.displayName ?? p.email ?? "Unnamed", company: p.companyName, suppressed: !!p.suppressed }))} campaigns={camps.map((x) => ({ id: x.id, name: x.name }))} preselected={pre} campaignId={campaign} limit={s.batchLimit} jobId={one(sp.job)} />
    </div>
  );
}
