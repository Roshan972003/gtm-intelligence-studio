import { redirect } from "next/navigation";
export default async function Contacts({ searchParams }: { searchParams: Promise<{ tab?: string }> }) { redirect((await searchParams).tab === "companies" ? "/companies" : "/prospects"); }
