import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { getCompany } from "@/server/services/companies";
import { getProspect } from "@/server/services/prospects";
import { campaignsOf, listCampaigns } from "@/server/services/campaigns";
import { listEvents } from "@/server/services/activity";
import { getFieldInfo, listFacts } from "@/server/services/provenance";
import { listFieldDefs } from "@/server/services/custom-fields";
import { listEntityInstructions } from "@/server/services/entity-instructions";
import { contactEligibility } from "@/server/services/suppression";
import { isDomainError } from "@/server/services/errors";
import { isResearchReady, prospectChecks, score } from "@/lib/crm/readiness";
import { ProspectProfile } from "@/components/crm/prospect-profile";
import { prospectIntelligence } from "@/server/research/queries";
import { prospectOutreach } from "@/server/outreach/queries";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Prospect" };

export default async function ProspectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const c = await getContext();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let prospect; try { prospect = await getProspect(c, id); } catch (e) { if (isDomainError(e)) notFound(); throw e; }
  const company = prospect.companyId ? await getCompany(c, prospect.companyId).catch(() => null) : null;
  const [campaigns, options, events, info, facts, defs, instructions, eligibility] = await Promise.all([
    campaignsOf(c, { prospectId: id }), listCampaigns(c), listEvents(c, { entityType: "prospect", entityId: id, limit: 100 }), getFieldInfo(c, "prospect", id), listFacts(c, "prospect", id),
    listFieldDefs(c, "prospect"), listEntityInstructions(c, "prospect", id), contactEligibility(c, id),
  ]);
  const checks = prospectChecks(prospect, company);
  const suppressed = eligibility.reasons.some((r) => r.startsWith("Suppressed"));
  return <ProspectProfile prospect={prospect} company={company ? { id: company.id, name: company.name, domain: company.domain } : null} checks={checks} readyPct={score(checks)} ready={isResearchReady(checks)} eligibility={eligibility}
    campaigns={campaigns} campaignOptions={options.filter((o) => o.status !== "archived").map((o) => ({ id: o.id, name: o.name }))} events={events} info={info} facts={facts as never} defs={defs} instructions={instructions} suppressed={suppressed} intelligence={(await prospectIntelligence(c, id)) as never} outreach={await outreachProps(c, id, eligibility.eligible)} />;
}

async function outreachProps(c: Awaited<ReturnType<typeof getContext>>, id: string, canGenerate: boolean) {
  const o = await prospectOutreach(c, id);
  return { prospectId: id, canGenerate, drafts: o.drafts.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })), events: o.events.map((e) => ({ id: e.id, type: e.type, channel: e.channel, occurredAt: e.occurredAt.toISOString(), notes: e.notes, editedAfterApproval: e.editedAfterApproval, subject: e.subject })), packages: o.packages.map((k) => ({ id: k.id, strategy: k.strategy as never, createdAt: k.createdAt.toISOString(), simulated: k.simulated, exploratory: k.exploratory, instructionRef: k.instructionRef as never })) };
}
