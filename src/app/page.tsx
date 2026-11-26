import Link from "next/link";
import { ArrowRight, Building2, CheckCircle2, Circle, Inbox, Megaphone, ShieldBan, Upload, UserCheck, Users } from "lucide-react";
import { Badge, Card, EmptyState } from "@/components/ui/primitives";
import { NAV } from "@/config/nav";
import { runtime } from "@/config/runtime";
import { readState } from "@/server/repos/instructions";
import { getContext } from "@/server/db/context";
import { resolveDbMode } from "@/server/db/client";
import { isDirty, latestVersion } from "@/lib/instructions/state";
import { resolveInstructions } from "@/lib/instructions/resolve";
import { SECTIONS } from "@/lib/instructions/fields";
import { formatDate } from "@/lib/utils";
import { overviewStats } from "@/server/services/dashboard";
import { researchStats, listJobs } from "@/server/research/queries";
import { outreachStats } from "@/server/outreach/queries";
import { DraftStatusBadge } from "@/components/outreach/bits";
import { JobStatusBadge } from "@/components/research/bits";
import { OverviewQuickAdd } from "@/components/crm/overview-quick-add";
import { ActivityTimeline } from "@/components/crm/bits";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const ctx = await getContext(); const state = await readState(ctx); const st = await overviewStats(ctx); const rs = await researchStats(ctx); const os = await outreachStats(ctx); const recentJobs = await listJobs(ctx, { limit: 5 });
  const v = latestVersion(state);
  const res = resolveInstructions(state.draft, { scopes: ["global"] });
  const total = SECTIONS.reduce((n, s) => n + s.fields.length, 0);
  const filled = total - res.emptyFieldCount;
  const checklist = [
    { done: filled > 0, label: "Fill in Master Instructions", detail: `${filled} of ${total} structured fields completed`, href: "/instructions" },
    { done: !!v, label: "Publish the first instruction version", detail: v ? `Published v${v.number} · ${formatDate(v.publishedAt)}` : "Nothing published yet – generation will use no business rules", href: "/instructions?tab=versions" },
    { done: st.prospects > 0, label: "Add your first prospects", detail: `${st.prospects} prospect(s) · ${st.companies} company(ies)`, href: "/import" },
    { done: st.campaigns > 0, label: "Create a campaign", detail: st.campaigns ? `${st.campaigns} campaign(s), ${st.activeCampaigns} active` : "Group prospects around a learning goal", href: "/campaigns" },
  ];
  const tiles: [string, number, React.ElementType, string, string?][] = [
    ["Companies", st.companies, Building2, "/companies"], ["Prospects", st.prospects, Users, "/prospects"], ["Active campaigns", st.activeCampaigns, Megaphone, "/campaigns"],
    ["With email", st.withEmail, UserCheck, "/prospects?channel=email"], ["With LinkedIn", st.withLinkedin, UserCheck, "/prospects?channel=linkedin"], ["Research-ready", st.researchReady, UserCheck, "/prospects?completeness=high,medium", "Completeness ≥ 60% with a contact channel. Not a quality or response signal."],
    ["Need more info", st.needsInfo, Users, "/prospects?completeness=low", "Low completeness or no contact channel"], ["Suppressed", st.suppressed, ShieldBan, "/prospects?suppressed=yes"],
  ];
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold tracking-tight">Overview</h2><Badge tone="primary">Phase 2 · Intelligence foundation</Badge></div><p className="mt-1 max-w-2xl text-[13px] text-muted">Everything below is real, persisted data from your workspace. No replies, drafts or findings exist yet, so none are shown.</p></div>
        <div className="flex flex-wrap gap-2"><OverviewQuickAdd /><Link href="/import" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] font-medium hover:bg-subtle"><Upload className="h-3.5 w-3.5" />Import CSV</Link></div>
      </div>

      <section aria-labelledby="stats">
        <h3 id="stats" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Your data</h3>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {tiles.map(([label, n, Icon, href, hint]) => <Link key={label} href={href} title={hint} className="rounded-lg border border-border bg-surface px-3.5 py-3 hover:bg-subtle"><div className="flex items-center justify-between text-muted"><span className="text-xs">{label}</span><Icon className="h-3.5 w-3.5" /></div><div className="mt-1 text-2xl font-semibold tabular-nums">{n}</div></Link>)}
        </div>
        {st.prospects === 0 && <div className="mt-3"><EmptyState icon={<Inbox className="h-5 w-5" />} title="No prospects yet" action={<OverviewQuickAdd />}>Add one in under 30 seconds with Quick Add, or import a CSV. Reply rates and funnels will appear in later phases, and only ever from real data with sample sizes.</EmptyState></div>}
      </section>

      <section aria-labelledby="research-stats">
        <div className="mb-2 flex items-center justify-between"><h3 id="research-stats" className="text-xs font-medium uppercase tracking-wide text-muted">Research (real runs only)</h3><Link href="/research" className="text-xs text-primary underline">Research Studio</Link></div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {([["Companies researched", rs.companiesResearched], ["Prospects researched", rs.prospectsResearched], ["Completed / partial", `${rs.completed} / ${rs.partial}`], ["Failures", rs.failed], ["Awaiting refresh", rs.awaitingRefresh], ["Evidence-backed findings", rs.evidenceBacked], ["Personalisation opportunities", rs.opportunities], ["Unresolved contradictions", rs.contradictions], ["AI requests", rs.aiRequests], ["Cache hits", rs.cacheHits], ["Tokens used", rs.tokens.toLocaleString()], ["Active runs", rs.active]] as [string, number | string][]).map(([k, v]) => <Link key={k} href="/research" className="rounded-lg border border-border bg-surface px-3.5 py-3 hover:bg-subtle"><div className="text-xs text-muted">{k}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{v}</div></Link>)}
        </div>
        {rs.simulatedRuns > 0 && <p className="mt-2 text-xs text-warning">{rs.simulatedRuns} run(s) used the mock provider. Simulated results are stored separately and excluded from every figure above.</p>}
        {recentJobs.length > 0 && <Card className="mt-3 divide-y divide-border">{recentJobs.map((r) => <Link key={r.j.id} href={`/research/${r.j.id}`} className="flex flex-wrap items-center gap-2 px-4 py-2 text-[13px] hover:bg-subtle"><span className="min-w-0 flex-1 truncate font-medium">{r.companyName}</span><JobStatusBadge status={r.j.status} /><Badge tone="outline">{r.j.mode}</Badge>{r.j.simulated && <Badge tone="warning">Simulated</Badge>}<span className="text-xs text-muted">{formatDate(r.j.createdAt.toISOString())}</span></Link>)}</Card>}
      </section>

      <section aria-labelledby="outreach-stats">
        <div className="mb-2 flex items-center justify-between"><h3 id="outreach-stats" className="text-xs font-medium uppercase tracking-wide text-muted">Outreach drafts (real data only; nothing is sent by this app)</h3><Link href="/outreach" className="text-xs text-primary underline">Outreach Studio</Link></div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {([["Prospects ready for generation", os.readyForGeneration], ["Prospects with drafts", os.prospectsWithDrafts], ["Emails generated", os.emails], ["LinkedIn messages generated", os.linkedin], ["Drafts requiring review", os.requireReview], ["Quality-blocked drafts", os.qualityBlocked], ["Approved drafts", os.approved], ["Manually reported sent", os.manuallySent], ["Avg internal quality score", os.avgScore === null ? "–" : `${os.avgScore} (n=${os.scoreSample})`], ["AI requests (outreach)", os.aiCalls], ["Cache hits (outreach)", os.cacheHits], ["Active generation jobs", os.activeJobs]] as [string, number | string][]).map(([k, v]) => <Link key={k} href="/outreach/library" className="rounded-lg border border-border bg-surface px-3.5 py-3 hover:bg-subtle"><div className="text-[11px] text-muted">{k}</div><div className="text-xl font-semibold tabular-nums">{v}</div></Link>)}
        </div>
        <p className="mt-2 text-xs text-muted">Reply rate, conversion rate and discovery outcomes are unavailable until replies and conversations are actually collected (Phase 6+). The score is an internal heuristic, not a prediction.</p>
        {os.simulatedDrafts > 0 && <p className="mt-1 text-xs text-warning">{os.simulatedDrafts} simulated draft(s) (mock provider) are excluded from every figure above.</p>}
        {os.recent.length > 0 && <Card className="mt-3 divide-y divide-border">{os.recent.map((r) => <Link key={r.id} href="/outreach/library" className="flex flex-wrap items-center gap-2 px-4 py-2 text-[13px] hover:bg-subtle"><span className="min-w-0 flex-1 truncate font-medium">{r.prospectName}</span><Badge tone="outline">{r.kind.replace(/_/g, " ")}</Badge><DraftStatusBadge status={r.status} />{r.simulated && <Badge tone="warning">Simulated</Badge>}<span className="text-xs text-muted">{formatDate(r.createdAt.toISOString())}</span></Link>)}</Card>}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="setup" className="min-w-0"><h3 id="setup" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Setup</h3>
          <Card className="divide-y divide-border">{checklist.map((c) => (
            <Link key={c.label} href={c.href} className="flex items-center gap-3 px-4 py-3 hover:bg-subtle">{c.done ? <CheckCircle2 className="h-4 w-4 text-success" aria-label="Done" /> : <Circle className="h-4 w-4 text-muted" aria-label="To do" />}<div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{c.label}</div><div className="truncate text-xs text-muted">{c.detail}</div></div><ArrowRight className="h-3.5 w-3.5 text-muted" /></Link>))}</Card></section>
        <section aria-labelledby="recent" className="min-w-0"><h3 id="recent" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Recently added companies</h3>
          {st.recentCompanies.length === 0 ? <p className="rounded-lg border border-dashed border-border-strong px-4 py-8 text-center text-[13px] text-muted">None yet.</p> : <Card className="divide-y divide-border">{st.recentCompanies.map((c) => <Link key={c.id} href={`/companies/${c.id}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px] hover:bg-subtle"><span className="min-w-0 flex-1 truncate font-medium">{c.name}<span className="ml-2 text-xs font-normal text-muted">{c.domain}</span></span><span className="text-xs text-muted">{formatDate(c.createdAt.toISOString())}</span></Link>)}</Card>}</section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="activity" className="min-w-0"><h3 id="activity" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Recent activity</h3><Card className="p-4"><ActivityTimeline events={st.recentActivity} empty="No activity yet. Events appear as you add and edit records." /></Card></section>
        <section aria-labelledby="runtime" className="min-w-0"><h3 id="runtime" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Runtime</h3>
          <Card className="divide-y divide-border text-[13px]">
            <Row k="Sending" v={<Badge tone="success">Disabled · no send code exists</Badge>} />
            <Row k="DRY_RUN" v={<Badge tone={runtime.dryRun ? "success" : "warning"}>{runtime.dryRun ? "On" : "Off"}</Badge>} />
            <Row k="AI provider" v={<Badge>{runtime.aiProvider}</Badge>} />
            <Row k="Database" v={<span className="text-muted">{resolveDbMode() === "postgres" ? "PostgreSQL (Neon)" : "Local Postgres (PGlite)"}</span>} />
            <Row k="Instruction draft" v={<Badge tone={isDirty(state) ? "warning" : "neutral"}>{isDirty(state) ? "Unpublished changes" : "Matches published"}</Badge>} />
          </Card></section>
      </div>

      <section aria-labelledby="modules"><h3 id="modules" className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Modules</h3>
        <Card className="grid divide-y divide-border sm:grid-cols-2 sm:divide-y-0">{NAV.filter((n) => n.href !== "/").map((n) => (
          <Link key={n.href} href={n.href} className="flex items-center gap-3 border-border px-4 py-2 hover:bg-subtle sm:border-b"><n.icon className="h-4 w-4 text-muted" /><span className="flex-1 text-[13px]">{n.label}</span>{n.status === "live" ? <Badge tone="success">Live</Badge> : <Badge tone="outline">Phase {n.phase}</Badge>}</Link>))}</Card></section>
    </div>
  );
}
function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3 px-4 py-2"><span className="text-muted">{k}</span><span className="text-right">{v}</span></div>;
}
