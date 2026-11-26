import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { findPotentialDuplicates } from "@/server/services/duplicates";
import { DuplicatesReview } from "@/components/crm/duplicates-ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Duplicates" };

export default async function DuplicatesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams; const type = sp.type === "prospect" ? "prospect" : "company"; const c = await getContext();
  return <DuplicatesReview type={type} pairs={await findPotentialDuplicates(c, type)} />;
}
