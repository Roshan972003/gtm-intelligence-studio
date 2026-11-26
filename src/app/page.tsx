import Link from "next/link";
import { ArrowRight, CheckCircle2, Circle, Inbox } from "lucide-react";
import { Badge, Card, EmptyState } from "@/components/ui/primitives";
import { NAV } from "@/config/nav";
import { runtime } from "@/config/runtime";
import { readState } from "@/server/repos/instructions";
import { getContext } from "@/server/db/context";
import { isDirty, latestVersion } from "@/lib/instructions/state";
import { resolveInstructions } from "@/lib/instructions/resolve";
import { SECTIONS } from "@/lib/instructions/fields";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const state = await readState(await getContext());
  const v = latestVersion(state);
  const res = resolveInstructions(state.draft, { scopes: ["global"] });
  const total = SECTIONS.reduce((n, s) => n + s.fields.length, 0);
  const filled = total - res.emptyFieldCount;
  const checklist = [
    { done: filled > 0, label: "Fill in Master Instructions", detail: `${filled} of ${total} structured fields completed`, href: "/instructions" },
    { done: state.draft.blocks.some((b) => b.enabled && !b.sample), label: "Add custom instruction blocks", detail: `${state.draft.blocks.length} block(s) in draft`, href: "/instructions?tab=custom" },
    { done: !!v, label: "Publish the first instruction version", detail: v ? `Published v${v.number} · ${formatDate(v.publishedAt)}` : "Nothing published yet – generation will use no business rules", href: "/instructions?tab=versions" },
    { done: !res.hasBlockingConflicts, label: "Resolve blocking conflicts", detail: res.hasBlockingConflicts ? "Blocking conflicts need attention" : "No blocking conflicts detected", href: "/instructions?tab=preview" },
  ];
  return (
    <div className="space-y-8">
      <div>
        <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold tracking-tight">Overview</h2><Badge tone="primary">Phase 1 · Foundation</Badge></div>
        <p className="mt-1 max-w-2xl text-[13px] text-muted">A customer discovery workspace. Outreach quality depends on the instructions you define, so start there. No data on this page is synthetic.</p>
      </div>

      <section aria-labelledby="setup">
        <h3 id="setup" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Setup</h3>
        <Card className="divide-y divide-border">
          {checklist.map((c) => (
            <Link key={c.label} href={c.href} className="flex items-center gap-3 px-4 py-3 hover:bg-subtle">
              {c.done ? <CheckCircle2 className="h-4 w-4 text-success" aria-label="Done" /> : <Circle className="h-4 w-4 text-muted" aria-label="To do" />}
              <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{c.label}</div><div className="truncate text-xs text-muted">{c.detail}</div></div>
              <ArrowRight className="h-3.5 w-3.5 text-muted" />
            </Link>
          ))}
        </Card>
      </section>

      <section aria-labelledby="pipeline">
        <h3 id="pipeline" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Outreach pipeline</h3>
        <EmptyState icon={<Inbox className="h-5 w-5" />} title="No prospects yet">Prospect intake arrives in Phase 2. Reply rates, funnels and learnings will only ever show real data, with sample sizes.</EmptyState>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="modules">
          <h3 id="modules" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Modules</h3>
          <Card className="divide-y divide-border">
            {NAV.filter((n) => n.href !== "/").map((n) => (
              <Link key={n.href} href={n.href} className="flex items-center gap-3 px-4 py-2 hover:bg-subtle">
                <n.icon className="h-4 w-4 text-muted" /><span className="flex-1 text-[13px]">{n.label}</span>
                {n.status === "live" ? <Badge tone="success">Live</Badge> : <Badge tone="outline">Phase {n.phase}</Badge>}
              </Link>
            ))}
          </Card>
        </section>
        <section aria-labelledby="runtime">
          <h3 id="runtime" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Runtime & activity</h3>
          <Card className="divide-y divide-border text-[13px]">
            <Row k="Sending" v={<Badge tone="success">Disabled · no send code exists</Badge>} />
            <Row k="DRY_RUN" v={<Badge tone={runtime.dryRun ? "success" : "warning"}>{runtime.dryRun ? "On" : "Off"}</Badge>} />
            <Row k="AI provider" v={<Badge>{runtime.aiProvider}</Badge>} />
            <Row k="Database" v={<span className="text-muted">Local JSON store (schema ready for Neon)</span>} />
            <Row k="Draft" v={<Badge tone={isDirty(state) ? "warning" : "neutral"}>{isDirty(state) ? "Unpublished changes" : "Matches published"}</Badge>} />
            {state.audit.slice(-3).reverse().map((a) => <Row key={a.at + a.action} k={formatDate(a.at)} v={<span>{a.detail}</span>} />)}
          </Card>
        </section>
      </div>
    </div>
  );
}
function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3 px-4 py-2"><span className="text-muted">{k}</span><span className="text-right">{v}</span></div>;
}
