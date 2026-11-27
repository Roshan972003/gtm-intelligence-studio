import { getContext } from "@/server/db/context";
import { researchReport } from "@/server/conversations/report";

export const dynamic = "force-dynamic";
export default async function ReportPage() {
  const md = await researchReport(await getContext());
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-xl font-semibold">Research report</h1><a className="text-sm underline" href="/api/export/report" download>Download Markdown</a></div>
      <pre className="glass-card whitespace-pre-wrap rounded-3xl p-5 text-[13px] leading-6" data-testid="report">{md}</pre>
    </div>
  );
}
