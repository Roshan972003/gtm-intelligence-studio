import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { campaignMembers, getCampaign } from "@/server/services/campaigns";
import { listEvents } from "@/server/services/activity";
import { listEntityInstructions } from "@/server/services/entity-instructions";
import { isDomainError } from "@/server/services/errors";
import { CampaignProfile } from "@/components/crm/campaigns-ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign" };

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const c = await getContext();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let campaign; try { campaign = await getCampaign(c, id); } catch (e) { if (isDomainError(e)) notFound(); throw e; }
  const [members, instructions, events] = await Promise.all([campaignMembers(c, id), listEntityInstructions(c, "campaign", id), listEvents(c, { entityType: "campaign", entityId: id })]);
  return <CampaignProfile campaign={campaign} members={members} instructions={instructions} events={events} />;
}
