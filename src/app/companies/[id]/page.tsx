import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { getCompany } from "@/server/services/companies";
import { companyProspects } from "@/server/services/prospects";
import { campaignsOf, listCampaigns } from "@/server/services/campaigns";
import { listEvents } from "@/server/services/activity";
import { getFieldInfo, listFacts } from "@/server/services/provenance";
import { listFieldDefs } from "@/server/services/custom-fields";
import { listEntityInstructions } from "@/server/services/entity-instructions";
import { listSuppressions } from "@/server/services/suppression";
import { companyOutreach } from "@/server/outreach/queries";
import { isDomainError } from "@/server/services/errors";
import { CompanyProfile } from "@/components/crm/company-profile";
import { companyIntelligence } from "@/server/research/queries";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Company" };

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const c = await getContext();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let company; try { company = await getCompany(c, id); } catch (e) { if (isDomainError(e)) notFound(); throw e; }
  const [people, campaigns, options, events, info, facts, defs, instructions, sups, intel] = await Promise.all([
    companyProspects(c, id), campaignsOf(c, { companyId: id }), listCampaigns(c), listEvents(c, { entityType: "company", entityId: id, includeCompanyScope: true, limit: 100 }),
    getFieldInfo(c, "company", id), listFacts(c, "company", id), listFieldDefs(c, "company"), listEntityInstructions(c, "company", id), listSuppressions(c), companyIntelligence(c, id),
  ]);
  const active = sups.filter((x) => x.s.companyId === id).map((x) => ({ id: x.s.id, reason: x.s.reason, createdAt: x.s.createdAt }));
  const domainSup = company.domain ? sups.some((x) => x.s.kind === "domain" && x.s.value === company.domain) : false;
  return <CompanyProfile apolloConfigured={Boolean(process.env.APOLLO_API_KEY)} hunterConfigured={Boolean(process.env.HUNTER_API_KEY)} company={company} people={people.map((x) => ({ id: x.p.id, displayName: x.p.displayName, email: x.p.email, designation: x.p.designation, engagementStatus: x.p.engagementStatus, linkedinCanonical: x.p.linkedinCanonical, suppressed: x.suppressed }))}
    campaigns={campaigns} campaignOptions={options.filter((o) => o.status !== "archived").map((o) => ({ id: o.id, name: o.name }))} events={events} intel={intel as never} info={info} facts={facts as never} defs={defs} instructions={instructions} suppressions={active} suppressed={active.length > 0 || domainSup} outreach={await companyOutreachProps(c, id)} />;
}

async function companyOutreachProps(c: Awaited<ReturnType<typeof getContext>>, id: string) {
  const o = await companyOutreach(c, id);
  return { companyId: id, data: { ...o, recent: o.recent.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })) } };
}
