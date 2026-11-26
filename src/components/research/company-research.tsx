"use client";
import Link from "next/link";
import { AlertTriangle, Microscope, RefreshCw } from "lucide-react";
import { Badge, Button, Card, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/primitives";
import { AutoRefresh, ACTIVE, FreshnessBadge, JobStatusBadge, SimulatedBadge } from "./bits";
import { ConflictsPanel, FindingsPanel, IntelItems, type Finding, type Item } from "./intel";
import { StartResearch } from "./start-research";
import { PastePanel } from "./paste-panel";
import { formatDate } from "@/lib/utils";

type Intel = {
  findings: Finding[]; hiddenExcludedCount: number; rejectedCount: number; items: { hypotheses: Item[]; opportunities: Item[]; questions: Item[]; avoid: Item[] }; conflicts: [string, Finding[]][];
  byArea: Record<string, { count: number; newest: Date | string; stale: boolean }>; sources: { id: string; url: string; title: string | null; category: string; fetchedAt: Date | string; excluded: boolean; firstParty: boolean; userSupplied: boolean }[];
  jobs: { j: { id: string; mode: string; status: string; simulated: boolean; createdAt: Date | string; counters: { aiCalls?: number; sourcesRetrieved?: number; findingsAccepted?: number } } }[]; quality: { overall: number | null; dims: { key: string; label: string; score: number | null; note: string }[]; missing: string[]; disclaimer: string } | null; missing: string[];
  activeJob: { id: string; status: string } | null; lastJob: { id: string; status: string; finishedAt: Date | string | null; simulated: boolean } | null;
};
const AREA: Record<string, string> = { company: "Company fundamentals", marketing: "Marketing intelligence", signal: "Business signals", prospect: "Individual" };

export function StartButtons({ companyId, companyName, prospectId, prospectName }: { companyId: string; companyName: string; prospectId?: string | null; prospectName?: string | null }) {
  const p = { companyId, companyName, prospectId, prospectName };
  return (
    <div className="flex flex-wrap gap-2">
      <StartResearch {...p} defaultMode="quick" trigger={<Button variant="primary"><Microscope className="h-3.5 w-3.5" />Quick research</Button>} />
      <StartResearch {...p} defaultMode="deep" trigger={<Button>Deep research</Button>} />
      <StartResearch {...p} defaultMode="custom" trigger={<Button>Custom…</Button>} />
      <StartResearch {...p} defaultMode="refresh" trigger={<Button><RefreshCw className="h-3.5 w-3.5" />Refresh</Button>} />
    </div>
  );
}

export function CompanyResearch({ company, intel, factsSlot }: { company: { id: string; name: string }; intel: Intel; factsSlot: React.ReactNode }) {
  const f = intel.findings; const accepted = f.filter((x) => x.status === "accepted"); const real = accepted.filter((x) => !x.simulated).length; const sim = accepted.length - real;
  return (
    <div className="space-y-5">
      <AutoRefresh active={!!intel.activeJob && ACTIVE.includes(intel.activeJob.status)} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1"><h3 className="text-sm font-medium">Research &amp; evidence</h3>
          <p className="text-xs text-muted">{accepted.length} accepted finding(s){sim > 0 && <> · <b>{sim} simulated</b> (mock provider – kept out of real intelligence &amp; analytics)</>}{intel.rejectedCount > 0 && <> · {intel.rejectedCount} rejected (kept for audit)</>}</p>
          {intel.activeJob ? <p className="text-xs">Run in progress: <Link className="underline" href={`/research/${intel.activeJob.id}`}>view live stages</Link> <JobStatusBadge status={intel.activeJob.status} /></p> : intel.lastJob ? <p className="text-xs text-muted">Last run <JobStatusBadge status={intel.lastJob.status} /> {intel.lastJob.simulated && <SimulatedBadge />} <Link className="underline" href={`/research/${intel.lastJob.id}`}>details</Link></p> : <p className="text-xs text-muted">Not researched yet.</p>}</div>
        <StartButtons companyId={company.id} companyName={company.name} />
      </div>
      <Tabs defaultValue="summary">
        <TabsList aria-label="Research sections">{[["summary", "Summary"], ["findings", `Findings (${f.length})`], ["conflicts", `Conflicts (${intel.conflicts.length})`], ["intelligence", "Hypotheses & opportunities"], ["sources", `Sources (${intel.sources.length})`], ["history", "History"], ["facts", "Facts & provenance"], ["paste", "Paste evidence"]].map(([v, l]) => <TabsTrigger key={v} value={v}>{l}</TabsTrigger>)}</TabsList>
        <div className="pt-4">
          <TabsContent value="summary"><div className="grid gap-4 lg:grid-cols-2">
            <Card className="space-y-2 p-4"><h4 className="text-sm font-medium">Coverage &amp; freshness</h4>{Object.keys(AREA).filter((a) => a !== "prospect").map((a) => { const x = intel.byArea[a]; return <div key={a} className="flex items-center justify-between gap-2 text-[13px]"><span>{AREA[a]}</span>{x ? <span className="flex items-center gap-1.5"><b className="tabular-nums">{x.count}</b> finding(s) <FreshnessBadge stale={x.stale} at={x.newest} /><span className="text-xs text-muted">{formatDate(new Date(x.newest).toISOString())}</span></span> : <span className="text-xs text-muted">No evidence yet</span>}</div>; })}</Card>
            <Card className="space-y-2 p-4"><h4 className="text-sm font-medium">Research quality <span className="text-xs font-normal text-muted">(internal heuristic{intel.quality?.overall != null ? `, ${intel.quality.overall}/100` : ""})</span></h4>
              {intel.quality ? <><div className="space-y-1">{intel.quality.dims.map((d) => <div key={d.key} className="flex items-center gap-2 text-xs"><span className="w-44 shrink-0">{d.label}</span><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle"><div className="h-full bg-primary" style={{ width: `${d.score ?? 0}%` }} /></div><span className="w-8 text-right tabular-nums text-muted">{d.score ?? "n/a"}</span></div>)}</div><p className="text-[11px] text-muted">{intel.quality.disclaimer}</p></> : <p className="text-xs text-muted">Available after the first completed run.</p>}</Card>
            <Card className="space-y-2 p-4 lg:col-span-2"><h4 className="text-sm font-medium">Missing information</h4>{intel.missing.length ? <ul className="space-y-1 text-[13px]">{intel.missing.map((m) => <li key={m} className="flex gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />{m}</li>)}</ul> : <p className="text-[13px] text-muted">{accepted.length ? "No gaps were recorded by the last run." : "Everything is unknown until research or pasted evidence exists."}</p>}</Card>
          </div></TabsContent>
          <TabsContent value="findings"><FindingsPanel findings={f} hidden={intel.hiddenExcludedCount} /></TabsContent>
          <TabsContent value="conflicts"><ConflictsPanel groups={intel.conflicts} /></TabsContent>
          <TabsContent value="intelligence"><IntelItems items={intel.items} findings={f} /></TabsContent>
          <TabsContent value="sources">{intel.sources.length === 0 ? <p className="text-[13px] text-muted">No sources stored.</p> : <Card className="divide-y divide-border">{intel.sources.slice(0, 40).map((s) => <Link key={s.id} href={`/research/sources/${s.id}`} className="flex flex-wrap items-center gap-2 px-4 py-2 text-[13px] hover:bg-subtle"><span className="min-w-0 flex-1 truncate">{s.title || s.url}</span><Badge tone="outline">{s.category.replace("_", " ")}</Badge>{s.firstParty && <Badge tone="success">First-party</Badge>}{s.userSupplied && <Badge tone="warning">User-supplied</Badge>}{s.excluded && <Badge tone="danger">Excluded</Badge>}<span className="text-xs text-muted">{formatDate(new Date(s.fetchedAt).toISOString())}</span></Link>)}</Card>}<p className="mt-2 text-xs"><Link href="/research/sources" className="underline">Open the source library</Link></p></TabsContent>
          <TabsContent value="history">{intel.jobs.length === 0 ? <p className="text-[13px] text-muted">No research runs yet.</p> : <Card className="divide-y divide-border">{intel.jobs.map(({ j }) => <Link key={j.id} href={`/research/${j.id}`} className="flex flex-wrap items-center gap-2 px-4 py-2 text-[13px] hover:bg-subtle"><JobStatusBadge status={j.status} /><Badge tone="outline">{j.mode}</Badge>{j.simulated && <SimulatedBadge />}<span className="text-xs text-muted">{j.counters.sourcesRetrieved ?? 0} sources · {j.counters.findingsAccepted ?? 0} findings · {j.counters.aiCalls ?? 0} AI call(s)</span><span className="ml-auto text-xs text-muted">{formatDate(new Date(j.createdAt).toISOString())}</span></Link>)}</Card>}</TabsContent>
          <TabsContent value="facts">{factsSlot}</TabsContent>
          <TabsContent value="paste"><PastePanel companyId={company.id} hint="company" /></TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
