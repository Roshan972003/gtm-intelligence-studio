import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getContext } from "@/server/db/context";
import { readState } from "@/server/repos/instructions";
import { latestVersion } from "@/lib/instructions/state";
import { outreachStats } from "@/server/outreach/queries";
import { getProviderStatus } from "@/server/ai/provider";
import { Orb } from "@/components/ui/primitives";
import { Attention } from "@/components/outreach/attention";
import { followUpsDue, reviewQueue } from "@/server/outreach/queue";
import { QuickStart } from "@/components/outreach/quick-start";
import { DraftStatusBadge, SimBadge } from "@/components/outreach/bits";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function Home() {
  const c = await getContext(); const [state, os, provider, review, due] = await Promise.all([readState(c), outreachStats(c), getProviderStatus(c), reviewQueue(c), followUpsDue(c)]);
  const published = !!latestVersion(state);
  return (
    <div className="mx-auto max-w-3xl space-y-8 py-2 sm:py-8">
      <header className="flex flex-col items-center space-y-4 text-center"><Orb size={84} /><a href="/demo" className="rounded-full border border-border-strong px-3 py-1 text-xs hover:bg-subtle" data-testid="demo-link">Demo mode</a><div><h2 className="text-4xl font-light tracking-tight sm:text-5xl">Who do you want to reach?</h2><p className="mx-auto mt-3 max-w-xl text-[15px] text-muted">Enter a company and a recipient. We research them and write a warm, human first email for you to read, edit and approve.</p></div></header>
      {provider.simulated && <p role="status" className="rounded-lg bg-warning-soft px-3.5 py-2.5 text-[13px]"><b>Demo mode.</b> The AI provider is the built-in mock, so research and drafts are <b>simulated</b> templates, not real AI output. To use real AI: add <code className="font-mono">GEMINI_API_KEY=…</code> to <code className="font-mono">.env.local</code>, restart the app, then choose Gemini in <Link href="/settings" className="underline">Settings</Link> and press Test connection.</p>}
      <div className="glass-card rounded-[2rem] p-5 sm:p-7"><QuickStart published={published} /></div>
      <Attention review={review} followUps={due.map((d) => ({ ...d, sentAt: d.sentAt.toISOString() }))} />
      {!published && <p className="text-[13px] text-muted">Tip: tell the AI about your product and tone in <Link href="/instructions" className="underline">AI Instructions</Link> to get better drafts.</p>}
      {os.recent.length > 0 && (
        <section className="space-y-2"><div className="flex items-baseline justify-between"><h3 className="text-sm font-medium">Recent drafts</h3><Link href="/outreach/library" className="inline-flex items-center gap-1 text-xs text-muted hover:text-foreground">All drafts <ArrowRight className="h-3 w-3" /></Link></div>
          <ul className="glass-card divide-y divide-border overflow-hidden rounded-3xl">{os.recent.slice(0, 5).map((r) => <li key={r.id}><Link href="/outreach/library" className="flex items-center gap-3 px-3.5 py-2.5 text-[13px] hover:bg-subtle"><span className="min-w-0 flex-1 truncate font-medium">{r.prospectName}</span><span className="text-xs text-muted">{r.kind.replace(/_/g, " ")}</span><DraftStatusBadge status={r.status} />{r.simulated && <SimBadge />}<span className="hidden text-xs text-muted sm:inline">{formatDate(r.createdAt.toISOString())}</span></Link></li>)}</ul></section>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted"><span className="glass-card rounded-full px-3 py-1.5" data-metric>{os.approved} approved</span><span className="glass-card rounded-full px-3 py-1.5" data-metric>{os.requireReview} to review</span><span className="glass-card rounded-full px-3 py-1.5">Every email is read and approved by you before it can be sent</span></div>
    </div>
  );
}
