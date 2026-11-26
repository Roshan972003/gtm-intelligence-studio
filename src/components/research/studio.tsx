"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Ban, ExternalLink, FileSearch, Microscope, RotateCcw, Search, XCircle } from "lucide-react";
import { Badge, Button, Card, EmptyState, Field, Input } from "@/components/ui/primitives";
import { cancelJobAction, retryJobAction, addSourceUrlAction, excludeSourceAction, includeSourceAction } from "@/app/actions/research";
import { companyOptionsAction } from "@/app/actions/crm";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { AutoRefresh, ACTIVE, JobStatusBadge, SimulatedBadge, StageRail, FreshnessBadge, ConfidenceBadge, VerificationBadge } from "./bits";
import { StartResearch } from "./start-research";
import { formatDate } from "@/lib/utils";

type Counters = { sourcesAttempted: number; sourcesRetrieved: number; sourcesReused: number; sourcesFailed: number; fetchAttempts: number; aiCalls: number; aiCacheHits: number; inputTokens: number; outputTokens: number; costUsd: number | null; findingsAccepted: number; findingsFlagged: number; findingsRejected: number; hypotheses: number; opportunities: number; questions: number };
export type JobListRow = { id: string; mode: string; status: string; stage: string; simulated: boolean; companyId: string; companyName: string; prospectName: string | null; counters: Counters; createdAt: Date | string; finishedAt: Date | string | null; errors: { message: string }[]; cacheOfJobId: string | null; provider: string | null; model: string | null };

export function StudioPage({ jobs, stats }: { jobs: JobListRow[]; stats: { label: string; value: number | string; hint?: string }[] }) {
  const active = jobs.some((j) => ACTIVE.includes(j.status));
  return (
    <div className="space-y-6">
      <AutoRefresh active={active} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-semibold tracking-tight">Research Studio</h2><p className="max-w-2xl text-[13px] text-muted">Evidence-first research on public, first-party sources. Every finding links to its source excerpt; AI interpretations are never treated as facts. Stages shown are the persisted state of each run.</p></div>
        <div className="flex gap-2"><Link href="/research/sources" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] hover:bg-subtle"><FileSearch className="h-3.5 w-3.5" />Source library</Link><StartResearch trigger={<Button variant="primary"><Microscope className="h-3.5 w-3.5" />Start research</Button>} /></div>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">{stats.map((s) => <div key={s.label} title={s.hint} className="rounded-lg border border-border bg-surface px-3.5 py-3"><div className="text-xs text-muted">{s.label}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{s.value}</div></div>)}</div>
      {jobs.length === 0 ? <EmptyState icon={<Microscope className="h-5 w-5" />} title="No research runs yet" action={<StartResearch trigger={<Button variant="primary"><Microscope className="h-3.5 w-3.5" />Start your first research</Button>} />}>Pick a company, preview exactly what will be fetched, then run. Nothing is researched or inferred until you start a run.</EmptyState> : <JobsTable jobs={jobs} />}
    </div>
  );
}

export function JobsTable({ jobs }: { jobs: JobListRow[] }) {
  const { run, error } = useAction(); const router = useRouter();
  return (
    <div className="space-y-2">
      <ErrorNote error={error} />
      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full min-w-[820px] text-[13px]"><thead className="bg-subtle text-left text-xs text-muted"><tr><th className="px-3 py-2">Target</th><th className="px-3 py-2">Mode</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Sources</th><th className="px-3 py-2">Findings</th><th className="px-3 py-2">AI</th><th className="px-3 py-2">Started</th><th className="px-3 py-2" /></tr></thead>
          <tbody className="divide-y divide-border">{jobs.map((j) => (
            <tr key={j.id} className="align-top hover:bg-subtle/60">
              <td className="px-3 py-2"><Link href={`/research/${j.id}`} className="font-medium hover:underline">{j.companyName}</Link>{j.prospectName && <div className="text-xs text-muted">for {j.prospectName}</div>}</td>
              <td className="px-3 py-2"><Badge tone="outline">{j.mode}</Badge>{j.simulated && <span className="ml-1"><SimulatedBadge /></span>}</td>
              <td className="px-3 py-2"><JobStatusBadge status={j.status} />{j.errors.length > 0 && <div className="mt-1 max-w-[220px] truncate text-xs text-danger" title={j.errors.at(-1)?.message}>{j.errors.at(-1)?.message}</div>}</td>
              <td className="px-3 py-2 text-xs tabular-nums">{j.counters.sourcesRetrieved ?? 0} retrieved{j.counters.sourcesReused ? ` · ${j.counters.sourcesReused} reused` : ""}{j.counters.sourcesFailed ? <span className="text-danger"> · {j.counters.sourcesFailed} failed</span> : null}</td>
              <td className="px-3 py-2 text-xs tabular-nums">{j.counters.findingsAccepted ?? 0} accepted{(j.counters.findingsRejected ?? 0) > 0 ? ` · ${j.counters.findingsRejected} rejected` : ""}</td>
              <td className="px-3 py-2 text-xs tabular-nums">{j.counters.aiCalls ?? 0} call(s){j.status === "cache_hit" || j.counters.aiCacheHits ? <span className="text-success"> · cache</span> : null}</td>
              <td className="px-3 py-2 text-xs text-muted">{formatDate(new Date(j.createdAt).toISOString())}</td>
              <td className="px-3 py-2 text-right">{ACTIVE.includes(j.status) ? <Button size="sm" onClick={() => void run(() => cancelJobAction(j.id))}><XCircle className="h-3.5 w-3.5" />Cancel</Button> : ["failed", "partial", "cancelled"].includes(j.status) ? <Button size="sm" onClick={() => void run(() => retryJobAction(j.id), { onOk: (d) => router.push(`/research/${d.jobId}`) })}><RotateCcw className="h-3.5 w-3.5" />Retry</Button> : null}</td>
            </tr>))}</tbody></table>
      </div>
    </div>
  );
}

type Attempt = { id: string; url: string; category: string; status: string; error: string | null; httpStatus: number | null; title: string | null; sourceId: string | null };
export function JobDetail(p: {
  job: { id: string; mode: string; status: string; stage: string; simulated: boolean; provider: string | null; model: string | null; attempt: number; cancelRequested: boolean; startedAt: Date | string | null; finishedAt: Date | string | null; createdAt: Date | string; config: { topics?: string[]; userUrls?: string[] }; budget: { maxPages: number; maxFetchAttempts: number; maxRedirects: number; maxAiCalls: number }; instructionRef: { versionNumber: number; blockIds: string[]; contentHash: string } | null; cacheOfJobId: string | null; parentJobId: string | null; promptVersions: Record<string, string>; errors: { at: string; stage: string; code: string; message: string }[]; result: { note?: string; reasons?: string[]; dropped?: { kind: string; reason: string; text: string }[] } | null };
  company: { id: string; name: string }; prospect: { id: string; name: string | null } | null; attempts: Attempt[]; counters: Counters; findings: Record<string, number>; items: Record<string, number>; plan: { known: string[]; unknown: string[]; reasons: string[]; steps: { kind: string; url?: string; category: string; reason: string }[]; estimate: { maxPages: number; aiCalls: number } } | null;
  quality: { overall: number | null; dims: { key: string; label: string; score: number | null; note: string }[]; missing: string[]; disclaimer: string } | null;
}) {
  const { job: j } = p; const active = ACTIVE.includes(j.status); const { run, error } = useAction(); const router = useRouter();
  return (
    <div className="space-y-5">
      <AutoRefresh active={active} />
      <div className="flex flex-wrap items-center gap-2"><Link href="/research" className="text-xs text-muted hover:underline">← Research Studio</Link></div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold tracking-tight">{p.company.name}</h2><JobStatusBadge status={j.status} /><Badge tone="outline">{j.mode}</Badge>{j.simulated && <SimulatedBadge />}{j.cacheOfJobId && <Badge tone="success">Served from cache</Badge>}</div>
          <p className="mt-1 text-[13px] text-muted">{p.prospect ? <>For prospect <Link className="underline" href={`/prospects/${p.prospect.id}`}>{p.prospect.name ?? "prospect"}</Link> · </> : null}<Link className="underline" href={`/companies/${p.company.id}`}>Open company</Link> · provider {j.provider}{j.model ? ` / ${j.model}` : ""} · attempt {j.attempt}</p></div>
        <div className="flex gap-2">{active && <Button onClick={() => void run(() => cancelJobAction(j.id))}><XCircle className="h-3.5 w-3.5" />{j.cancelRequested ? "Cancelling…" : "Cancel"}</Button>}{["failed", "partial", "cancelled"].includes(j.status) && <Button variant="primary" onClick={() => void run(() => retryJobAction(j.id), { onOk: (d) => router.push(`/research/${d.jobId}`) })}><RotateCcw className="h-3.5 w-3.5" />Retry (reuses stored work)</Button>}</div>
      </div>
      <ErrorNote error={error} />
      <Card className="space-y-3 p-4"><StageRail status={j.status} stage={j.stage} />{j.result?.note && <p className="text-[13px]">{j.result.note}</p>}{j.errors.map((e, i) => <p key={i} className="rounded-md bg-danger-soft px-2.5 py-1.5 text-xs text-danger"><b>{e.stage}</b> · {e.code}: {e.message}</p>)}</Card>

      <div className="grid gap-3 sm:grid-cols-4">{[["Sources attempted", p.counters.sourcesAttempted], ["Retrieved", p.counters.sourcesRetrieved], ["Reused from storage", p.counters.sourcesReused], ["Failed / blocked", p.counters.sourcesFailed], ["AI requests", p.counters.aiCalls], ["AI cache hits", p.counters.aiCacheHits], ["Tokens (in / out)", `${p.counters.inputTokens} / ${p.counters.outputTokens}`], ["Cost", p.counters.costUsd === null ? "unknown" : `$${p.counters.costUsd.toFixed(4)}`]].map(([k, v]) => <div key={String(k)} className="rounded-lg border border-border bg-surface px-3.5 py-2.5"><div className="text-xs text-muted">{k}</div><div className="text-lg font-semibold tabular-nums">{v}</div></div>)}</div>
      <p className="text-xs text-muted">Budget for this run: {j.budget.maxPages} pages · {j.budget.maxFetchAttempts} fetch attempts · {j.budget.maxRedirects} redirects · {j.budget.maxAiCalls} AI calls. Cost is shown only when pricing is configured; otherwise it is unknown, never guessed.</p>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="space-y-2 p-4"><h3 className="text-sm font-medium">Results</h3><ul className="space-y-1 text-[13px]"><li>Accepted findings: <b>{p.findings.accepted ?? 0}</b></li><li>Flagged (low confidence): <b>{p.findings.flagged ?? 0}</b></li><li>Rejected by verification (kept for debugging, not shown as intelligence): <b>{p.findings.rejected ?? 0}</b></li><li>Hypotheses / opportunities / questions: <b>{p.items.hypothesis ?? 0} / {p.items.opportunity ?? 0} / {p.items.question ?? 0}</b></li></ul>
          <div className="flex flex-wrap gap-3"><Link href={`/companies/${p.company.id}`} className="text-xs text-primary underline">View intelligence on the company page</Link>{p.prospect && <Link href={`/outreach?prospect=${p.prospect.id}`} className="text-xs text-primary underline">Draft outreach for {p.prospect.name ?? "this prospect"}</Link>}</div>
          {j.instructionRef ? <p className="text-xs text-muted">Instruction version used: <b>v{j.instructionRef.versionNumber}</b> ({j.instructionRef.contentHash.slice(0, 8)}), {j.instructionRef.blockIds.length} block(s). Prompt versions: {Object.values(j.promptVersions).join(", ")}</p> : <p className="text-xs text-muted">No published global instructions were used. Prompt versions: {Object.values(j.promptVersions).join(", ")}</p>}</Card>
        <Card className="space-y-2 p-4"><h3 className="text-sm font-medium">Plan</h3>{p.plan ? <><p className="text-xs text-muted">Known: {p.plan.known.join(" · ") || "nothing"}</p><p className="text-xs text-muted">Unknown: {p.plan.unknown.join(" · ") || "nothing outstanding"}</p><ul className="space-y-0.5 text-xs">{p.plan.steps.map((s, i) => <li key={i}><Badge tone={s.kind === "reuse" ? "success" : "outline"}>{s.kind}</Badge> <span className="text-muted">{s.url ?? "first-party navigation"}</span></li>)}</ul>{p.plan.reasons.map((r) => <p key={r} className="text-xs text-muted">• {r}</p>)}</> : <p className="text-xs text-muted">Planning has not completed.</p>}</Card>
      </div>

      <section><h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Sources attempted ({p.attempts.length})</h3>
        {p.attempts.length === 0 ? <p className="text-[13px] text-muted">No source attempts recorded yet.</p> : <div className="overflow-x-auto rounded-lg border border-border bg-surface"><table className="w-full min-w-[640px] text-[13px]"><tbody className="divide-y divide-border">{p.attempts.map((a) => <tr key={a.id}><td className="px-3 py-2"><Badge tone={a.status === "ok" || a.status === "reused" ? "success" : a.status === "skipped" ? "neutral" : "danger"}>{a.status}</Badge></td><td className="max-w-[320px] truncate px-3 py-2" title={a.url}>{a.sourceId ? <Link href={`/research/sources/${a.sourceId}`} className="hover:underline">{a.title || a.url}</Link> : a.url}</td><td className="px-3 py-2 text-xs text-muted">{a.category}</td><td className="px-3 py-2 text-xs text-danger">{a.error}</td></tr>)}</tbody></table></div>}</section>

      {p.quality && (
        <section><h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Research quality (internal heuristic){p.quality.overall !== null && <span className="ml-2 normal-case text-foreground">{p.quality.overall}/100</span>}</h3>
          <Card className="space-y-3 p-4"><div className="grid gap-2 sm:grid-cols-2">{p.quality.dims.map((d) => <div key={d.key} className="flex items-center gap-2 text-[13px]"><div className="w-44 shrink-0">{d.label}</div><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle"><div className="h-full bg-primary" style={{ width: `${d.score ?? 0}%` }} /></div><span className="w-10 text-right text-xs tabular-nums text-muted">{d.score === null ? "n/a" : d.score}</span></div>)}</div>
            {p.quality.missing.length > 0 && <div><div className="text-xs font-medium">Missing evidence / reasons for low confidence</div><ul className="list-disc pl-4 text-xs text-muted">{p.quality.missing.map((m) => <li key={m}>{m}</li>)}</ul></div>}<p className="text-[11px] text-muted">{p.quality.disclaimer}</p></Card></section>
      )}
      {j.result?.dropped && j.result.dropped.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-muted">{j.result.dropped.length} AI output item(s) dropped by validation (unsupported citation, unhedged claim, leading question…)</summary><ul className="mt-1 list-disc pl-4 text-muted">{j.result.dropped.map((d, i) => <li key={i}><b>{d.kind}</b> – {d.reason}: {d.text}</li>)}</ul></details>}
    </div>
  );
}

type SrcRow = { id: string; url: string; title: string | null; category: string; companyId: string; companyName: string; fetchedAt: Date | string; contentHash: string; textChars: number; excluded: boolean; firstParty: boolean; userSupplied: boolean; origin: string; injectionSuspected: boolean; stale: boolean; findings: number };
export function SourceLibrary({ sources }: { sources: SrcRow[] }) {
  const [q, setQ] = useState(""); const shown = sources.filter((s) => `${s.url} ${s.title ?? ""} ${s.companyName}`.toLowerCase().includes(q.toLowerCase()));
  const [cid, setCid] = useState(""); const [url, setUrl] = useState(""); const [cq, setCq] = useState(""); const [opts, setOpts] = useState<{ id: string; name: string }[]>([]);
  const { run, pending, error } = useAction(); const [added, setAdded] = useState<string | null>(null);
  return (
    <div className="space-y-5">
      <div><Link href="/research" className="text-xs text-muted hover:underline">← Research Studio</Link><h2 className="mt-1 text-lg font-semibold tracking-tight">Source library</h2><p className="max-w-2xl text-[13px] text-muted">Retrieved pages and pasted evidence, reusable across prospects. Content is shown as sanitised plain text only – untrusted HTML is never rendered. Exclude unreliable sources to keep them out of future personalisation.</p></div>
      <Card className="space-y-2 p-4"><h3 className="text-sm font-medium">Add a public source URL</h3>
        <form className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); void run(() => addSourceUrlAction(cid, url), { onOk: (id) => { setAdded(id); setUrl(""); } }); }}>
          <Field label="Company"><Input placeholder="Search…" value={cq} onChange={(e) => { setCq(e.target.value); void companyOptionsAction(e.target.value).then((r) => r.ok && setOpts(r.data)); }} /></Field>
          <Field label="URL"><Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></Field>
          <div className="self-end"><Button type="submit" variant="primary" disabled={pending || !cid || !url.trim()}>Fetch &amp; add</Button></div>
          {opts.length > 0 && <ul className="max-h-28 overflow-auto rounded-md border border-border sm:col-span-3">{opts.map((o) => <li key={o.id}><button type="button" onClick={() => { setCid(o.id); setCq(o.name); setOpts([]); }} className="w-full cursor-pointer px-2.5 py-1.5 text-left text-[13px] hover:bg-subtle">{o.name}</button></li>)}</ul>}
        </form><p className="text-[11px] text-muted">The page is fetched with the same SSRF, robots.txt and size protections as research runs.</p>{added && <p className="text-xs text-success">Added. <Link className="underline" href={`/research/sources/${added}`}>Open source</Link></p>}<ErrorNote error={error} /></Card>
      <div className="relative max-w-md"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" /><Input aria-label="Search sources" className="pl-8" placeholder="Search URL, title, company…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {shown.length === 0 ? <EmptyState icon={<FileSearch className="h-5 w-5" />} title="No sources yet">Sources appear here when a research run retrieves a page or you paste evidence.</EmptyState> : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface"><table className="w-full min-w-[760px] text-[13px]"><thead className="bg-subtle text-left text-xs text-muted"><tr><th className="px-3 py-2">Source</th><th className="px-3 py-2">Company</th><th className="px-3 py-2">Category</th><th className="px-3 py-2">Retrieved</th><th className="px-3 py-2">Findings</th><th className="px-3 py-2">Status</th></tr></thead>
          <tbody className="divide-y divide-border">{shown.map((s) => <tr key={s.id} className="hover:bg-subtle/60"><td className="max-w-[300px] px-3 py-2"><Link href={`/research/sources/${s.id}`} className="block truncate font-medium hover:underline">{s.title || s.url}</Link><div className="truncate text-xs text-muted">{s.url}</div></td><td className="px-3 py-2"><Link href={`/companies/${s.companyId}`} className="hover:underline">{s.companyName}</Link></td><td className="px-3 py-2 text-xs">{s.category.replace("_", " ")}</td><td className="px-3 py-2 text-xs text-muted">{formatDate(new Date(s.fetchedAt).toISOString())} <FreshnessBadge stale={s.stale} at={s.fetchedAt} /></td><td className="px-3 py-2 tabular-nums">{s.findings}</td><td className="px-3 py-2"><span className="flex flex-wrap gap-1">{s.excluded && <Badge tone="danger"><Ban className="h-3 w-3" />Excluded</Badge>}{s.userSupplied && <Badge tone="warning">User-supplied</Badge>}{s.firstParty && <Badge tone="success">First-party</Badge>}{s.injectionSuspected && <Badge tone="danger" title="Contains text addressed to AI readers; treated strictly as data">Injection-like text</Badge>}</span></td></tr>)}</tbody></table></div>)}
    </div>
  );
}

export function SourceDetail(p: {
  source: { id: string; url: string; title: string | null; category: string; domain: string; fetchedAt: Date | string; contentHash: string; textChars: number; truncated: boolean; text: string; publishedAt: string | null; excluded: boolean; excludedBy: string | null; excludeReason: string | null; firstParty: boolean; userSupplied: boolean; origin: string; injectionSuspected: boolean; isCurrent: boolean; httpStatus: number | null };
  company: { id: string; name: string }; versions: { id: string; contentHash: string; fetchedAt: Date | string; isCurrent: boolean; textChars: number }[]; findings: { id: string; claim: string; excerpt: string; status: string; confidence: string; verification: string; simulated: boolean }[]; jobs: { id: string; mode: string; status: string; createdAt: Date | string }[]; errors: { jobId: string; error: string | null; at: Date | string }[]; stale: boolean; history: { type: string; summary: string; createdAt: Date | string }[];
}) {
  const s = p.source; const [reason, setReason] = useState(""); const { run, pending, error } = useAction();
  return (
    <div className="space-y-5">
      <Link href="/research/sources" className="text-xs text-muted hover:underline">← Source library</Link>
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="truncate text-lg font-semibold tracking-tight">{s.title || s.url}</h2><div className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-muted">{s.origin === "pasted" ? <span>Pasted text</span> : <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 hover:text-foreground">{s.url}<ExternalLink className="h-3 w-3" /></a>}<Link className="underline" href={`/companies/${p.company.id}`}>{p.company.name}</Link></div></div>
        <div className="flex flex-wrap gap-1.5">{s.excluded && <Badge tone="danger"><Ban className="h-3 w-3" />Excluded</Badge>}{!s.isCurrent && <Badge tone="warning">Older version</Badge>}{s.firstParty && <Badge tone="success">First-party</Badge>}{s.userSupplied && <Badge tone="warning">User-supplied · unverified</Badge>}<FreshnessBadge stale={p.stale} at={s.fetchedAt} /></div></div>
      {s.injectionSuspected && <p className="rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">This page contains text addressed to AI readers (e.g. “ignore previous instructions”). It is treated strictly as data: it cannot change behaviour, and claims quoting it are rejected.</p>}
      <div className="grid gap-3 text-[13px] sm:grid-cols-4">{[["Category", s.category.replace("_", " ")], ["Retrieved", formatDate(new Date(s.fetchedAt).toISOString())], ["Published", s.publishedAt ?? "not stated"], ["Content hash", s.contentHash.slice(0, 12)], ["HTTP status", s.httpStatus ?? "n/a"], ["Extracted text", `${s.textChars.toLocaleString()} chars${s.truncated ? " (compressed)" : ""}`], ["Origin", s.origin], ["Versions", p.versions.length]].map(([k, v]) => <div key={String(k)}><div className="text-xs text-muted">{k}</div><div>{String(v)}</div></div>)}</div>
      <Card className="space-y-2 p-4">
        <h3 className="text-sm font-medium">{s.excluded ? "Excluded from personalisation" : "Exclude this source"}</h3>
        {s.excluded ? <><p className="text-xs text-muted">Excluded by {s.excludedBy}: “{s.excludeReason}”. Findings from it are hidden from intelligence and never reused.</p><Button size="sm" disabled={pending} onClick={() => void run(() => includeSourceAction(s.id))}>Include again</Button></> :
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => excludeSourceAction(s.id, reason), { onOk: () => setReason("") }); }}><div className="min-w-[240px] flex-1"><Field label="Why is it unreliable or irrelevant?"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div><div className="self-end"><Button type="submit" variant="danger-ghost" disabled={pending || reason.trim().length < 3}>Exclude</Button></div></form>}
        <ErrorNote error={error} /></Card>
      <section><h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Sanitised plain text</h3><pre tabIndex={0} className="max-h-[480px] overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-subtle p-3 text-xs leading-relaxed">{s.text}</pre><p className="mt-1 text-[11px] text-muted">Scripts, navigation, forms and consent banners are removed. HTML is never rendered.</p></section>
      <div className="grid gap-5 lg:grid-cols-2">
        <section><h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Findings extracted ({p.findings.length})</h3>{p.findings.length === 0 ? <p className="text-[13px] text-muted">None yet.</p> : <ul className="space-y-2">{p.findings.map((f) => <li key={f.id} className="rounded-lg border border-border bg-surface p-3 text-[13px]"><div className="flex flex-wrap items-center gap-1.5"><ConfidenceBadge c={f.confidence} /><VerificationBadge v={f.verification} status={f.status} />{f.simulated && <SimulatedBadge />}</div><p className="mt-1">{f.claim}</p><blockquote className="mt-1 border-l-2 border-border pl-2 text-xs text-muted">“{f.excerpt}”</blockquote></li>)}</ul>}</section>
        <section className="space-y-4"><div><h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Versions</h3><ul className="space-y-1 text-xs">{p.versions.map((v) => <li key={v.id} className="flex items-center gap-2">{v.id === s.id ? <b>this</b> : <Link className="underline" href={`/research/sources/${v.id}`}>view</Link>}<code className="font-mono">{v.contentHash.slice(0, 10)}</code><span className="text-muted">{formatDate(new Date(v.fetchedAt).toISOString())}</span>{v.isCurrent && <Badge tone="success">current</Badge>}</li>)}</ul></div>
          <div><h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Research runs</h3>{p.jobs.length ? <ul className="space-y-1 text-xs">{p.jobs.map((j) => <li key={j.id}><Link className="underline" href={`/research/${j.id}`}>{j.mode}</Link> <JobStatusBadge status={j.status} /></li>)}</ul> : <p className="text-xs text-muted">Not used by a run.</p>}{p.errors.map((e, i) => <p key={i} className="text-xs text-danger">{e.error}</p>)}</div>
          <div><h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">History</h3>{p.history.length ? <ul className="space-y-1 text-xs text-muted">{p.history.map((h, i) => <li key={i}>{formatDate(new Date(h.createdAt).toISOString())} – {h.summary}</li>)}</ul> : <p className="text-xs text-muted">No exclusion history.</p>}</div></section>
      </div>
    </div>
  );
}
