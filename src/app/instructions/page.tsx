import type { Metadata } from "next";
import { readState } from "@/server/store";
import { Studio } from "@/components/instructions/studio";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Master Instructions" };

export default async function InstructionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const tab = typeof sp.tab === "string" ? sp.tab : "business";
  const state = await readState();
  return <Studio initialState={state} initialTab={tab} />;
}
