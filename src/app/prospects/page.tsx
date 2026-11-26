import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { companyFacets } from "@/server/services/companies";
import { listProspects, prospectFacets } from "@/server/services/prospects";
import { listViews } from "@/server/services/views";
import { parseProspectQuery } from "@/lib/crm/list-query";
import { ProspectsList } from "@/components/crm/entity-lists";
import { ContactsTabs } from "@/components/crm/contacts-tabs";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Prospects" };

export default async function ProspectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await getContext(); const q = parseProspectQuery(await searchParams);
  const [data, cf, pf, views] = await Promise.all([listProspects(c, q), companyFacets(c), prospectFacets(c), listViews(c, "prospect")]);
  return <><ContactsTabs active="people" /><ProspectsList data={data} facets={{ ...cf, locations: pf.locations, ptags: pf.tags }} views={views.map((v) => ({ id: v.id, name: v.name, config: v.config }))} archived={q.archived} /></>;
}
