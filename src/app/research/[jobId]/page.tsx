import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { getJobDetail } from "@/server/research/queries";
import { isDomainError } from "@/server/services/errors";
import { JobDetail } from "@/components/research/studio";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Research run" };

export default async function JobPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params; const c = await getContext();
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) notFound();
  let d; try { d = await getJobDetail(c, jobId); } catch (e) { if (isDomainError(e)) notFound(); throw e; }
  return <JobDetail job={d.job as never} company={{ id: d.company.id, name: d.company.name }} prospect={d.prospect} attempts={d.attempts.map((a) => ({ id: a.a.id, url: a.a.url, category: a.a.category, status: a.a.status, error: a.a.error, httpStatus: a.a.httpStatus, title: a.title, sourceId: a.a.sourceId }))} counters={d.counters} findings={d.findings} items={d.items} plan={d.job.plan as never} quality={d.quality as never} />;
}
