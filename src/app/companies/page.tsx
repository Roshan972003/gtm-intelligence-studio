import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { companyFacets, listCompanies } from "@/server/services/companies";
import { listViews } from "@/server/services/views";
import { parseCompanyQuery } from "@/lib/crm/list-query";
import { CompaniesList } from "@/components/crm/entity-lists";
import { ContactsTabs } from "@/components/crm/contacts-tabs";
import { FindCompanies } from "@/components/crm/find-companies";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Companies" };

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await getContext(); const q = parseCompanyQuery(await searchParams);
  const [data, facets, views] = await Promise.all([listCompanies(c, q), companyFacets(c), listViews(c, "company")]);
  return <><ContactsTabs active="companies" /><div className="mb-4"><FindCompanies configured={Boolean(process.env.SERPER_API_KEY || process.env.SERPAPI_API_KEY)} /></div><CompaniesList data={data} facets={facets} views={views.map((v) => ({ id: v.id, name: v.name, config: v.config }))} archived={q.archived} /></>;
}
