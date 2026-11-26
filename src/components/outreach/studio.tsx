"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { Badge, Button } from "@/components/ui/primitives";
import { AutoRefresh } from "@/components/research/bits";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { cancelJobAction } from "@/app/actions/outreach";
import { cn } from "@/lib/utils";
import type { AssetKind } from "@/lib/outreach/schemas";
import { Compare } from "./compare";
import { ContextPanel } from "./context-panel";
import { CopilotPanel } from "./copilot-panel";
import { IntelPanel } from "./intel-panel";
import { MessagePanel } from "./message-panel";
import type { ActiveJob, DraftExtra, DraftView, Limits, SenderView, StudioContext } from "./types";

const JOB_LABEL: Record<string, string> = { queued: "Queued", preparing: "Preparing context", generating: "Generating", evaluating: "Evaluating", refining: "Refining", completed: "Completed", partial: "Partially completed", blocked: "Blocked", failed: "Failed", cancelled: "Cancelled", cache_hit: "Cache hit" };
const ACTIVE = ["queued", "preparing", "generating", "evaluating", "refining"];

function JobCard({ job }: { job: NonNullable<ActiveJob> }) {
  const a = useAction(); const active = ACTIVE.includes(job.status);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-primary/40 bg-primary-soft/40 px-3 py-2 text-xs" role="status" data-testid="gen-job">
      <AutoRefresh active={active} everyMs={1500} />{active && <Loader2 className="h-3.5 w-3.5 animate-spin" />}<b>Generation: {JOB_LABEL[job.status] ?? job.status}</b>
      <span className="text-muted">Progress is persisted – stages shown are real, not animated. Nothing is sent.</span>
      {active && <Button size="sm" disabled={a.pending} onClick={() => void a.run(() => cancelJobAction(job.id))}><X className="h-3 w-3" />Cancel</Button>}<ErrorNote error={a.error} />
      {job.items.filter((i) => i.error).map((i, n) => <span key={n} className="text-danger">{i.error}</span>)}
    </div>
  );
}

export function Studio({ ctx, drafts, selectedId, extra, senders, limits, job, initialKinds }: { initialKinds?: AssetKind[]; ctx: StudioContext; drafts: DraftView[]; selectedId: string | null; extra: DraftExtra | null; senders: SenderView[]; limits: Limits; job: ActiveJob }) {
  const router = useRouter(); const [panel, setPanel] = useState<"context" | "message" | "intel">("message"); const [comparing, setComparing] = useState(false); const [inspected, setInspected] = useState<number | null>(null); const [right, setRight] = useState<"intel" | "copilot">("intel");
  const selected = drafts.find((d) => d.id === selectedId) ?? drafts.find((d) => d.status !== "archived") ?? null; const name = ctx.prospect.displayName ?? "Unnamed prospect";
  const [switching, startSwitch] = useTransition(); const [optimistic, setOptimistic] = useState<string | null>(null);
  const select = (id: string) => { setInspected(null); setOptimistic(id); startSwitch(() => router.replace(`/outreach?prospect=${ctx.prospect.id}&draft=${id}`, { scroll: false })); };
  const sender = senders.find((s) => s.isDefault) ?? senders[0]; const senderLabel = sender ? `${sender.name}${sender.designation ? `, ${sender.designation}` : ""}` : "No sender configured (placeholder signature)";
  const active = !!job && ACTIVE.includes(job.status);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold tracking-tight">Outreach Studio</h2><Badge tone="outline">{name}{ctx.company ? ` · ${ctx.company.name}` : ""}</Badge><Badge tone="success" title="Nothing in this app sends email or LinkedIn messages">DRY_RUN · nothing is sent</Badge>
        <div className="ml-auto flex gap-3 text-xs"><Link className="underline" href="/outreach">Change prospect</Link><Link className="underline" href="/outreach/library">Library</Link><Link className="underline" href="/outreach/bulk">Bulk drafts</Link></div></div>
      {job && (active || ["failed", "partial", "blocked", "cancelled"].includes(job.status)) && <JobCard job={job} />}
      <div className="flex gap-1 lg:hidden" role="tablist" aria-label="Studio panels">{([["context", "Context"], ["message", "Message"], ["intel", "Intelligence"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={panel === k} onClick={() => setPanel(k)} className={cn("flex-1 cursor-pointer rounded-md border px-2 py-1.5 text-xs", panel === k ? "border-primary bg-primary-soft font-medium text-primary" : "border-border text-muted")}>{l}</button>)}</div>
      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)_340px] xl:grid-cols-[320px_minmax(0,1fr)_380px]">
        <aside className={cn("min-w-0 lg:max-h-[calc(100vh-170px)] lg:overflow-y-auto lg:pr-1", panel !== "context" && "hidden lg:block")} aria-label="Prospect context"><ContextPanel initial={ctx} initialKinds={initialKinds} senders={senders} limits={limits} activeJob={active} onStarted={() => router.refresh()} /></aside>
        <section className={cn("min-w-0 lg:max-h-[calc(100vh-170px)] lg:overflow-y-auto lg:px-1", panel !== "message" && "hidden lg:block", switching && "pointer-events-none opacity-60")} aria-busy={switching} aria-label="Message workspace">
          {comparing && selected ? <Compare drafts={drafts.filter((d) => d.kind === selected.kind && d.status !== "archived")} targetId={selected.id} onDone={() => router.refresh()} /> : null}
          <MessagePanel drafts={drafts} highlight={switching ? optimistic : null} selected={selected} onSelect={select} limits={limits} prospect={{ id: ctx.prospect.id, name }} company={ctx.company?.name ?? null} senderLabel={senderLabel} inspected={inspected} onInspect={setInspected} comparing={comparing} onCompare={() => setComparing((c) => !c)} />
        </section>
        <aside className={cn("min-w-0 space-y-3 lg:max-h-[calc(100vh-170px)] lg:overflow-y-auto lg:pl-1", panel !== "intel" && "hidden lg:block")} aria-label="AI intelligence and quality">
          <div role="tablist" aria-label="Right panel" className="inline-flex rounded-md border border-border p-0.5 text-xs">{([["intel", "Intelligence"], ["copilot", "Copilot"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={right === k} onClick={() => setRight(k)} className={cn("cursor-pointer rounded px-3 py-1", right === k ? "bg-primary-soft font-medium text-primary" : "text-muted")}>{l}</button>)}</div>
          {right === "intel" ? <IntelPanel d={selected} extra={extra} ctx={ctx} limits={limits} inspected={inspected} /> : <CopilotPanel prospectId={ctx.prospect.id} draftId={selected?.id ?? null} onApplied={() => router.refresh()} />}
        </aside>
      </div>
    </div>
  );
}
