import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { listCampaigns } from "@/server/services/campaigns";
import { ContactsTabs } from "@/components/crm/contacts-tabs";
import { CampaignsList } from "@/components/crm/campaigns-ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaigns" };

export default async function CampaignsPage() {
  const c = await getContext();
  return <><ContactsTabs active="campaigns" /><CampaignsList campaigns={(await listCampaigns(c)).map((x) => ({ id: x.id, name: x.name, status: x.status, priority: x.priority, targetSegment: x.targetSegment, startDate: x.startDate, endDate: x.endDate, companyCount: x.companyCount, prospectCount: x.prospectCount, discoveryObjective: x.discoveryObjective }))} /></>;
}
