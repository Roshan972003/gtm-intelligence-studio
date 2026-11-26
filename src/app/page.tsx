import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getContext } from "@/server/db/context";
import { readState } from "@/server/repos/instructions";
import { latestVersion } from "@/lib/instructions/state";
import { outreachStats } from "@/server/outreach/queries";
import { getProviderStatus } from "@/server/ai/provider";
import { QuickStart } from "@/components/outreach/quick-start";
import { DraftStatusBadge, SimBadge } from "@/components/outreach/bits";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function Home() {
  const c = await getContext(); const [state, os, provider] = await Promise.all([readState(c), outreachStats(c), getProviderStatus(c)]);
  const published = !!latestVersion(state);
  return (
    <div className="mx-auto max-w-2xl space-y-10 py-4 sm:py-10">
      <header className="space-y-2"><h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Who do you want to reach?</h2><p className="text-[15px] text-muted">Enter a company and a recipient. We research them and write personalised email and LinkedIn drafts for you to edit and approve.</p></header>
      {provider.simulated && <p role="status" className="rounded-lg bg-warning-soft px-3.5 py-2.5 text-[13px]"><b>Demo mode.</b> The AI provider is the built-in mock, so research and drafts are <b>simulated</b> templates, not real AI output. To use real AI: add <code className="font-mono">GEMINI_API_KEY=…</code> to <code className="font-mono">.env.local</code>, restart the app, then choose Gemini in <Link href="/settings" className="underline">Settings</Link> and press Test connection.</p>}
      <QuickStart published={published} />
      {!published && <p className="text-[13px] text-muted">Tip: tell the AI about your product and tone in <Link href="/instructions" className="underline">AI Instructions</Link> to get better drafts.</p>}
      {os.recent.length > 0 && (
        <section className="space-y-2"><div className="flex items-baseline justify-between"><h3 className="text-sm font-medium">Recent drafts</h3><Link href="/outreach/library" className="inline-flex items-center gap-1 text-xs text-muted hover:text-foreground">All drafts <ArrowRight className="h-3 w-3" /></Link></div>
          <ul className="divide-y divide-border rounded-lg border border-border">{os.recent.slice(0, 5).map((r) => <li key={r.id}><Link href="/outreach/library" className="flex items-center gap-3 px-3.5 py-2.5 text-[13px] hover:bg-subtle"><span className="min-w-0 flex-1 truncate font-medium">{r.prospectName}</span><span className="text-xs text-muted">{r.kind.replace(/_/g, " ")}</span><DraftStatusBadge status={r.status} />{r.simulated && <SimBadge />}<span className="hidden text-xs text-muted sm:inline">{formatDate(r.createdAt.toISOString())}</span></Link></li>)}</ul></section>
      )}
      <p className="text-xs text-muted">{os.approved} approved · {os.requireReview} to review · replies and insights arrive in later phases. DRY_RUN is on: nothing is sent by this app.</p>
    </div>
  );
}
