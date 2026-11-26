import type { Metadata } from "next";
import { Suspense } from "react";
import { getContext } from "@/server/db/context";
import { listImportBatches } from "@/server/services/import";
import { ImportWizard } from "@/components/crm/import-ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Import CSV" };

export default async function ImportPage() {
  const c = await getContext(); const b = await listImportBatches(c);
  return <Suspense><ImportWizard batches={b.map((x) => ({ id: x.id, filename: x.filename, kind: x.kind, status: x.status, counts: x.counts as Record<string, number>, createdAt: x.createdAt }))} /></Suspense>;
}
