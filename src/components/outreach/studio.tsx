"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { AutoRefresh } from "@/components/research/bits";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { cancelJobAction, startGenerationAction } from "@/app/actions/outreach";
import { cn } from "@/lib/utils";
import type { AssetKind } from "@/lib/outreach/schemas";
import { Compare } from "./compare";
import { ContextPanel } from "./context-panel";
import { CopilotPanel } from "./copilot-panel";
import { IntelPanel } from "./intel-panel";
import { MessagePanel } from "./message-panel";
import { SignalsPane } from "./signals-pane";
import type { ActiveJob, DraftExtra, DraftView, Limits, ResearchProgress, SenderView, StudioContext } from "./types";

const ACTIVE = ["queued", "preparing", "generating", "evaluating", "refining"]; const R_ACTIVE = ["queued", "planning", "fetching", "extracting", "verifying", "analysing"];
const GEN_LABEL: Record<string, string> = { queued: "Waiting to start", preparing: "Preparing", generating: "Writing drafts", evaluating: "Checking quality and evidence", refining: "Polishing" };
const R_LABEL: Record<string, string> = { queued: "Waiting to start", planning: "Planning research", fetching: "Reading their website", extracting: "Finding facts", verifying: "Checking facts against sources", analysing: "Finding conversation angles" };

function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden />
      <div className="relative flex h-full w-full max-w-[420px] flex-col border-l border-border bg-background shadow-xl"><div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4"><h3 className="text-sm font-medium">{title}</h3><Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}><X className="h-4 w-4" /></Button></div><div className="flex-1 overflow-y-auto p-4">{children}</div></div>
    </div>
  );
}

function Progress({ job, research, started, hasDrafts }: { job: ActiveJob; research: ResearchProgress; started: boolean; hasDrafts: boolean }) {
  const a = useAction(); const genActive = !!job && ACTIVE.includes(job.status); const resActive = !!research && R_ACTIVE.includes(research.status);
  const waiting = started && !hasDrafts && !genActive && !resActive && !(job && ["failed", "blocked", "cancelled", "partial"].includes(job.status));
  const failed = job && ["failed", "blocked", "cancelled"].includes(job.status) && !hasDrafts;
  if (!genActive && !resActive && !waiting && !failed) return null;
  const steps: [string, "done" | "now" | "todo"][] = [["Research", resActive ? "now" : "done"], ["Write drafts", genActive ? "now" : resActive || waiting ? "todo" : "done"]];
  return (
    <div className="space-y-2 rounded-lg bg-subtle px-4 py-3 text-[13px]" role="status" data-testid="gen-job"><AutoRefresh active={genActive || resActive || waiting} everyMs={1500} />
      {failed ? <p className="text-danger">{job?.items[0]?.error ?? "Generation could not run."} Open Options to review readiness.</p> : <>
        <div className="flex flex-wrap items-center gap-4">{steps.map(([l, st]) => <span key={l} className={cn("flex items-center gap-1.5", st === "todo" && "text-muted")}>{st === "now" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <span className={cn("h-2 w-2 rounded-full", st === "done" ? "bg-success" : "bg-border-strong")} />}{l}</span>)}
          {genActive && job && <Button size="sm" variant="ghost" disabled={a.pending} onClick={() => void a.run(() => cancelJobAction(job.id))}>Cancel</Button>}</div>
        <p className="text-xs text-muted">{resActive && research ? R_LABEL[research.status] : genActive && job ? GEN_LABEL[job.status] : "Starting…"} · real progress, nothing is sent.</p></>}
      <ErrorNote error={a.error} />
    </div>
  );
}

export function Studio({ review, ctx, drafts, selectedId, extra, senders, limits, job, research, initialKinds }: { review: { left: number; next: { prospectId: string; draftId: string; name: string } | null }; initialKinds?: AssetKind[]; ctx: StudioContext; drafts: DraftView[]; selectedId: string | null; extra: DraftExtra | null; senders: SenderView[]; limits: Limits; job: ActiveJob; research: ResearchProgress }) {
  const router = useRouter(); const started = useSearchParams().get("started") === "1"; const gen = useAction();
  const [drawer, setDrawer] = useState<"options" | "details" | null>(null); const [right, setRight] = useState<"intel" | "copilot">("intel"); const [comparing, setComparing] = useState(false); const [inspected, setInspected] = useState<number | null>(null);
  const selected = drafts.find((d) => d.id === selectedId) ?? drafts.find((d) => d.status !== "archived") ?? null; const name = ctx.prospect.displayName ?? "Unnamed contact";
  const [switching, startSwitch] = useTransition(); const [optimistic, setOptimistic] = useState<string | null>(null);
  const select = (id: string) => { setInspected(null); setOptimistic(id); startSwitch(() => router.replace(`/outreach?prospect=${ctx.prospect.id}&draft=${id}`, { scroll: false })); };
  const sender = senders.find((s) => s.isDefault) ?? senders[0]; const senderLabel = sender ? `${sender.name}${sender.designation ? `, ${sender.designation}` : ""}` : "No sender set (placeholder signature)";
  const live = drafts.filter((d) => d.status !== "archived"); const genActive = !!job && ACTIVE.includes(job.status);
  const quick = () => void gen.run(() => startGenerationAction({ prospectId: ctx.prospect.id, kinds: ctx.prospect.hasLinkedin ? ["email", "linkedin_dm"] : ["email"] }), { onOk: (r) => { if (r.blocked) gen.setError(r.blocked); } });
  return (
    <div className={cn("mx-auto space-y-5", live.length ? "max-w-6xl" : "max-w-3xl")}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="text-xl font-semibold tracking-tight">{name}</h2><p className="text-[13px] text-muted">{[ctx.prospect.designation, ctx.company?.name].filter(Boolean).join(" · ") || "No role or company on file"} · <Link className="underline-offset-2 hover:underline" href={`/prospects/${ctx.prospect.id}`}>Contact profile</Link></p></div>
        <div className="flex flex-wrap items-center gap-1.5">{review.next && <Link href={`/outreach?prospect=${review.next.prospectId}&draft=${review.next.draftId}`} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-[13px] font-medium text-primary-fg" data-testid="review-next" title={`Next: ${review.next.name}`}>Review next<span className="opacity-70" data-metric>· {review.left - (selected && review.left ? 0 : 0)} left</span></Link>}<Button variant="ghost" size="sm" onClick={() => setDrawer("options")}><SlidersHorizontal className="h-3.5 w-3.5" />Options</Button><Button variant="ghost" size="sm" onClick={() => setDrawer("details")} disabled={!selected}>Details</Button><Link href="/outreach/library" className="px-2 text-[13px] text-muted hover:text-foreground">All drafts</Link></div>
      </header>
      {ctx.provider?.simulated && <p role="status" className="rounded-lg bg-warning-soft px-3.5 py-2 text-[13px]"><b>Demo mode:</b> these drafts are <b>simulated</b> by the built-in mock AI – templated text, not real writing.</p>}
      {!ctx.readiness.canGenerate && <p role="alert" className="rounded-lg bg-danger-soft px-3.5 py-2 text-[13px] text-danger" data-testid="blocked-note">Can&apos;t write for this contact: {ctx.readiness.blockingReasons[0]}</p>}
      <Progress job={job} research={research} started={started} hasDrafts={live.length > 0} />
      {!live.length && !genActive && !(research && R_ACTIVE.includes(research.status)) && !started ? (
        <div className="space-y-3 rounded-xl border border-dashed border-border-strong p-10 text-center"><p className="text-[15px] font-medium">No drafts yet</p><p className="text-[13px] text-muted">We&apos;ll write {ctx.prospect.hasLinkedin ? "an email and a LinkedIn message" : "an email"} using what we know about {ctx.company?.name ?? "them"}.</p>
          <Button variant="primary" disabled={gen.pending || !ctx.readiness.canGenerate} onClick={quick}>{gen.pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Generate outreach</Button><ErrorNote error={gen.error} /></div>
      ) : (
        <div className="lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start lg:gap-8"><div className="hidden lg:block"><SignalsPane ctx={ctx} extra={extra} /></div>
        <section className={cn("mx-auto w-full max-w-3xl", switching && "pointer-events-none opacity-60")} aria-busy={switching} aria-label="Message workspace">
          {comparing && selected ? <Compare drafts={drafts.filter((d) => d.kind === selected.kind && d.status !== "archived")} targetId={selected.id} onDone={() => router.refresh()} /> : null}
          <MessagePanel rules={ctx.rules} drafts={drafts} highlight={switching ? optimistic : null} selected={selected} onSelect={select} limits={limits} prospect={{ id: ctx.prospect.id, name }} company={ctx.company?.name ?? null} senderLabel={senderLabel} inspected={inspected} onInspect={(i) => { setInspected(i); if (i !== null) { setRight("intel"); setDrawer("details"); } }} comparing={comparing} onCompare={() => setComparing((c) => !c)} />
        </section></div>
      )}
      {drawer === "options" && <Drawer title="Options & context" onClose={() => setDrawer(null)}><ContextPanel initial={ctx} initialKinds={initialKinds} senders={senders} limits={limits} activeJob={genActive} onStarted={() => { setDrawer(null); router.refresh(); }} /></Drawer>}
      {drawer === "details" && <Drawer title="Details: evidence, quality, history" onClose={() => setDrawer(null)}>
        <div role="tablist" aria-label="Details views" className="mb-3 inline-flex gap-1 border-b border-border text-[13px]">{([["intel", "Quality & evidence"], ["copilot", "Ask AI"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={right === k} onClick={() => setRight(k)} className={cn("-mb-px cursor-pointer border-b-2 px-3 py-1.5", right === k ? "border-primary font-medium" : "border-transparent text-muted")}>{l}</button>)}</div>
        {right === "intel" ? <IntelPanel d={selected} extra={extra} ctx={ctx} limits={limits} inspected={inspected} /> : <CopilotPanel prospectId={ctx.prospect.id} draftId={selected?.id ?? null} onApplied={() => router.refresh()} />}
      </Drawer>}
    </div>
  );
}
