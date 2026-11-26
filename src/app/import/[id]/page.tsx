import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { getImportBatch } from "@/server/services/import";
import { isDomainError } from "@/server/services/errors";
import { ImportReview } from "@/components/crm/import-ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Import review" };

export default async function ImportBatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params; const sp = await searchParams; const c = await getContext();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const status = typeof sp.status === "string" && /^[a-z_]{2,30}$/.test(sp.status) ? sp.status : "";
  let data;
  try { data = await getImportBatch(c, id, { status: status || undefined, limit: 300 }); } catch (e) { if (isDomainError(e)) notFound(); throw e; }
  const { batch, rows } = data;
  return <ImportReview batch={{ id: batch.id, filename: batch.filename, kind: batch.kind, mode: batch.mode, status: batch.status, counts: batch.counts as Record<string, number>, createdAt: batch.createdAt, committedAt: batch.committedAt }} rows={rows as never} filter={status} />;
}
