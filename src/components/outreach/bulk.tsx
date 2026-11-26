"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Loader2, RefreshCw, X } from "lucide-react";
import { Badge, Button, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { cancelJobAction, jobStatusAction, previewBatchAction, retryJobAction, startBatchAction } from "@/app/actions/outreach";
import { ASSET_KINDS, KIND_LABELS, STRATEGY_LABELS, STRATEGIES, type AssetKind } from "@/lib/outreach/schemas";
import { READINESS, SimBadge } from "./bits";
import type { BatchPreview } from "@/server/outreach/jobs";

type P = { id: string; name: string; company: string | null; suppressed: boolean };
const KINDS: AssetKind[] = ASSET_KINDS.filter((k) => ["email", "linkedin_connection", "linkedin_dm", "email_followup", "linkedin_followup"].includes(k));
const ACTIVE = ["queued", "preparing", "generating", "evaluating", "refining"];
const LABEL: Record<string, string> = { queued: "Queued", preparing: "Preparing context", generating: "Generating", evaluating: "Evaluating", refining: "Refining", completed: "Completed", partial: "Partially completed", blocked: "Blocked", failed: "Failed", cancelled: "Cancelled", cache_hit: "Cache hit" };

function Progress({ jobId }: { jobId: string }) {
  const a = useAction(); const [s, setS] = useState<{ status: string; counters: Record<string, number>; items: { id: string; prospectId: string; name: string | null; status: string; error: string | null; packageId: string | null }[] } | null>(null);
  const [tick, setTick] = useState(0); const poll = () => setTick((t) => t + 1);
  useEffect(() => { let on = true; const run = () => void jobStatusAction(jobId).then((r) => { if (on && r.ok) setS(r.data as never); }); const t0 = setTimeout(run, 0); const t = setInterval(run, 1500); return () => { on = false; clearTimeout(t0); clearInterval(t); }; }, [jobId, tick]);
  if (!s) return <p className="text-xs text-muted">Loading job…</p>; const active = ACTIVE.includes(s.status);
  return (
    <div className="space-y-2 rounded-md border border-primary/40 bg-primary-soft/30 p-3 text-xs" data-testid="bulk-progress">
      <div className="flex flex-wrap items-center gap-2">{active && <Loader2 className="h-3.5 w-3.5 animate-spin" />}<b>Job: {LABEL[s.status] ?? s.status}</b><span className="text-muted">{s.counters.itemsCompleted ?? 0}/{s.counters.itemsTotal ?? 0} completed · {s.counters.aiCalls ?? 0} AI call(s) · {s.counters.aiCacheHits ?? 0} cache hit(s)</span>
        {active && <Button size="sm" disabled={a.pending} onClick={() => void a.run(() => cancelJobAction(jobId), { refresh: false, onOk: () => poll() })}><X className="h-3 w-3" />Cancel</Button>}
        {!active && s.items.some((i) => ["failed", "cancelled"].includes(i.status)) && <Button size="sm" disabled={a.pending} onClick={() => void a.run(() => retryJobAction(jobId), { refresh: false, onOk: () => poll() })}><RefreshCw className="h-3 w-3" />Retry failed</Button>}</div>
      <ErrorNote error={a.error} />
      <ul className="divide-y divide-border rounded-md border border-border bg-surface">{s.items.map((i) => <li key={i.id} className="flex flex-wrap items-center gap-2 px-2 py-1.5"><span className="font-medium">{i.name ?? "Prospect"}</span><Badge tone={i.status === "completed" || i.status === "cache_hit" ? "success" : i.status === "failed" ? "danger" : i.status === "blocked" || i.status === "cancelled" ? "warning" : "primary"}>{LABEL[i.status] ?? i.status}</Badge>{i.error && <span className="text-danger">{i.error}</span>}{i.packageId && <Link className="ml-auto underline" href={`/outreach?prospect=${i.prospectId}`}>Review drafts</Link>}</li>)}</ul>
      <p className="text-muted">Drafts are never approved or sent automatically. Each prospect is generated independently.</p>
    </div>
  );
}

export function BulkClient({ prospects, campaigns, preselected, campaignId, limit, jobId }: { prospects: P[]; campaigns: { id: string; name: string }[]; preselected: string[]; campaignId: string | null; limit: number; jobId: string | null }) {
  const a = useAction(); const b = useAction(); const [sel, setSel] = useState<Set<string>>(new Set(preselected)); const [kinds, setKinds] = useState<AssetKind[]>(["email"]); const [strategy, setStrategy] = useState("auto"); const [camp, setCamp] = useState(campaignId ?? ""); const [variations, setVariations] = useState("1"); const [temp, setTemp] = useState(""); const [prev, setPrev] = useState<BatchPreview | null>(null); const [ok, setOk] = useState(false); const [job, setJob] = useState<string | null>(jobId);
  const cfg = () => ({ prospectIds: [...sel], config: { kinds, strategy: strategy as never, campaignId: camp || null, temporaryInstructions: temp.trim() || null, variations: Number(variations) || 1 } });
  const toggle = (id: string) => { setPrev(null); setOk(false); setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="space-y-2"><h3 className="text-sm font-medium">1. Select prospects <span className="text-xs font-normal text-muted">({sel.size}/{limit} max per batch)</span></h3>
          <div className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">{prospects.map((p) => <label key={p.id} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-subtle"><input type="checkbox" checked={sel.has(p.id)} onChange={() => toggle(p.id)} /><span className="font-medium">{p.name}</span><span className="text-xs text-muted">{p.company}</span>{p.suppressed && <Badge tone="danger">Suppressed</Badge>}</label>)}{!prospects.length && <p className="p-4 text-center text-xs text-muted">No prospects.</p>}</div></section>
        <section className="space-y-3"><h3 className="text-sm font-medium">2. Configure</h3>
          <Field label="Campaign (optional)"><Select value={camp} onChange={(e) => { setCamp(e.target.value); setPrev(null); }}><option value="">None</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <fieldset className="space-y-1"><legend className="text-xs font-medium">Channels / assets</legend>{KINDS.map((k) => <label key={k} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={kinds.includes(k)} onChange={() => { setPrev(null); setKinds((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k])); }} />{KIND_LABELS[k]}</label>)}</fieldset>
          <div className="grid grid-cols-2 gap-2"><Field label="Strategy"><Select value={strategy} onChange={(e) => { setStrategy(e.target.value); setPrev(null); }}><option value="auto">Automatic</option>{STRATEGIES.filter((s) => s !== "custom").map((s) => <option key={s} value={s}>{STRATEGY_LABELS[s]}</option>)}</Select></Field><Field label="Email variations"><Input type="number" min={1} max={3} value={variations} onChange={(e) => { setVariations(e.target.value); setPrev(null); }} /></Field></div>
          <Field label="Temporary instructions (this batch only)"><Textarea rows={2} value={temp} onChange={(e) => { setTemp(e.target.value); setPrev(null); }} /></Field>
          <Button disabled={!sel.size || !kinds.length || a.pending} onClick={() => void a.run(() => previewBatchAction(cfg()), { refresh: false, onOk: (p) => { setPrev(p); setOk(false); } })}>{a.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}3. Preview readiness &amp; budget</Button><ErrorNote error={a.error} /></section>
      </div>
      {prev && (
        <section className="space-y-2 rounded-lg border border-border p-3" aria-label="Batch preview" data-testid="bulk-preview">
          <div className="flex flex-wrap items-center gap-2 text-xs"><b>Preview</b>{prev.provider ? (prev.provider.simulated ? <SimBadge /> : <Badge tone="success">Live · {prev.provider.id}/{prev.provider.model}</Badge>) : <Badge tone="danger">No AI provider</Badge>}<Badge tone="outline">Instructions: {prev.effectiveInstructions.mode === "published" ? `published v${prev.effectiveInstructions.versionNumber}` : prev.effectiveInstructions.mode} · {prev.effectiveInstructions.blockCount} block(s)</Badge>{prev.effectiveInstructions.conflicts > 0 && <Badge tone="warning">{prev.effectiveInstructions.conflicts} conflict(s)</Badge>}</div>
          <ul className="divide-y divide-border rounded-md border border-border">{prev.items.map((i) => <li key={i.prospectId} className="flex flex-wrap items-center gap-2 px-2 py-1.5 text-xs"><span className="font-medium">{i.name}</span><Badge tone={READINESS[i.readiness.level].tone}>{READINESS[i.readiness.level].label}</Badge><span className="text-muted">{i.readiness.blockingReasons[0] ?? i.readiness.items.find((x) => x.severity === "limit")?.message ?? ""}</span></li>)}</ul>
          <p className="text-xs">{prev.ready} will be generated, {prev.blocked} blocked (never generated). Estimated AI requests: <b>{prev.estimatedAiCalls.min}–{prev.estimatedAiCalls.max}</b>. Cached identical requests cost nothing. Cost is shown after the run only if pricing is configured.</p>
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={ok} onChange={(e) => setOk(e.target.checked)} />I confirm: generate drafts for {prev.ready} prospect(s). Nothing will be approved or sent.</label>
          <Button variant="primary" disabled={!ok || !prev.ready || b.pending || !!prev.providerError} onClick={() => void b.run(() => startBatchAction({ ...cfg(), confirmed: true }), { refresh: false, onOk: (r) => setJob(r.jobId) })}>{b.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Generate drafts</Button><ErrorNote error={b.error} />
        </section>
      )}
      {job && <Progress jobId={job} />}
    </div>
  );
}
