"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Info, Loader2, Microscope } from "lucide-react";
import { Badge, Button, Dialog, DialogContent, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { companyOptionsAction } from "@/app/actions/crm";
import { previewPlanAction, prospectOptionsAction, startResearchAction } from "@/app/actions/research";
import { ErrorNote } from "@/components/crm/use-action";
import { SimulatedBadge } from "./bits";
import { cn } from "@/lib/utils";

type Mode = "quick" | "deep" | "custom" | "refresh";
const MODES: { v: Mode; label: string; hint: string }[] = [
  { v: "quick", label: "Quick", hint: "Essentials and a few business signals (small page budget)." },
  { v: "deep", label: "Deep", hint: "Broader company and marketing intelligence within the configured budget." },
  { v: "custom", label: "Custom", hint: "You describe what to research." },
  { v: "refresh", label: "Refresh", hint: "Re-collect stale or selected areas; history is kept." },
];
type Preview = Extract<Awaited<ReturnType<typeof previewPlanAction>>, { ok: true }>["data"];

/** Start-research dialog with a scope preview that makes NO network or AI calls. Used by Research Studio, Company 360, Prospect 360 and Quick Add. */
export function StartResearch({ companyId, companyName, prospectId, prospectName, defaultMode = "quick", trigger }: { companyId?: string; companyName?: string; prospectId?: string | null; prospectName?: string | null; defaultMode?: Mode; trigger: React.ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [cid, setCid] = useState(companyId ?? ""); const [cname, setCname] = useState(companyName ?? ""); const [pid, setPid] = useState(prospectId ?? "");
  const [mode, setMode] = useState<Mode>(defaultMode); const [topics, setTopics] = useState(""); const [urls, setUrls] = useState(""); const [maxPages, setMaxPages] = useState("");
  const [q, setQ] = useState(""); const [opts, setOpts] = useState<{ id: string; name: string }[]>([]); const [pros, setPros] = useState<{ id: string; label: string }[]>([]);
  const [prev, setPrev] = useState<Preview | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState<"preview" | "start" | null>(null);
  useEffect(() => { if (open && !companyId) void companyOptionsAction(q).then((r) => r.ok && setOpts(r.data)); }, [open, q, companyId]);
  useEffect(() => { if (open && cid && !prospectId) void prospectOptionsAction(cid).then((r) => r.ok && setPros(r.data)); }, [open, cid, prospectId]);
  const input = () => ({ companyId: cid, prospectId: pid || null, mode, topics: topics.split("\n").map((t) => t.trim()).filter(Boolean), userUrls: urls.split("\n").map((t) => t.trim()).filter(Boolean), maxPages: maxPages ? Number(maxPages) : undefined });
  const touch = (fn: () => void) => { fn(); setPrev(null); };
  const preview = async () => { setBusy("preview"); setErr(null); const r = await previewPlanAction(input()); setBusy(null); if (r.ok) setPrev(r.data); else { setPrev(null); setErr(r.error); } };
  const start = async () => {
    setBusy("start"); setErr(null); const r = await startResearchAction(input()); setBusy(null);
    if (!r.ok) { setErr(r.existingId ? `${r.error} Open it from the Research Studio.` : r.error); return; }
    setOpen(false); router.push(`/research/${r.data.jobId}`); router.refresh();
  };
  return (
    <>
      <span onClick={() => setOpen(true)} role="presentation">{trigger}</span>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Start research" description="Public, first-party information only. Review the scope first – previewing makes no network or AI calls." className="top-[4vh] max-h-[92vh] max-w-2xl overflow-y-auto">
          <div className="space-y-3 text-[13px]">
            {companyId ? <p>Company: <b>{companyName}</b>{prospectName && <> · Prospect: <b>{prospectName}</b></>}</p> : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Company"><Input placeholder="Search companies…" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
                <Field label="Prospect (optional)"><Select value={pid} onChange={(e) => touch(() => setPid(e.target.value))} disabled={!cid}><option value="">Company-level research</option>{pros.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
                <ul className="max-h-32 overflow-auto rounded-md border border-border sm:col-span-2" aria-label="Companies">{opts.map((o) => <li key={o.id}><button type="button" className={cn("w-full cursor-pointer px-2.5 py-1.5 text-left hover:bg-subtle", cid === o.id && "bg-primary-soft font-medium")} onClick={() => touch(() => { setCid(o.id); setCname(o.name); setPid(""); })}>{o.name}</button></li>)}{!opts.length && <li className="px-2.5 py-2 text-xs text-muted">No companies</li>}</ul>
                {cname && <p className="text-xs text-muted sm:col-span-2">Selected: <b>{cname}</b></p>}
              </div>
            )}
            <div role="radiogroup" aria-label="Research mode" className="grid gap-2 sm:grid-cols-4">{MODES.map((m) => <button key={m.v} type="button" role="radio" aria-checked={mode === m.v} onClick={() => touch(() => setMode(m.v))} className={cn("cursor-pointer rounded-md border p-2 text-left", mode === m.v ? "border-primary bg-primary-soft" : "border-border-strong hover:bg-subtle")}><div className="font-medium">{m.label}</div><div className="mt-0.5 text-[11px] text-muted">{m.hint}</div></button>)}</div>
            {(mode === "custom" || mode === "refresh") && <Field label={mode === "custom" ? "What should be researched? (one per line)" : "Optional focus (one per line)"}><Textarea rows={3} value={topics} onChange={(e) => touch(() => setTopics(e.target.value))} placeholder={"marketing technology stack\nrecent marketing campaigns\nmarketing leadership"} /></Field>}
            <details><summary className="cursor-pointer text-xs text-muted">Optional: extra URLs and page limit</summary>
              <div className="mt-2 grid gap-3 sm:grid-cols-[1fr_140px]"><Field label="Public URLs to include (one per line, http/https only)"><Textarea rows={2} value={urls} onChange={(e) => touch(() => setUrls(e.target.value))} /></Field><Field label="Max pages (lowers the default)"><Input type="number" min={1} max={30} value={maxPages} onChange={(e) => touch(() => setMaxPages(e.target.value))} /></Field></div></details>
            <div className="flex items-center gap-2"><Button disabled={!cid || busy !== null} onClick={() => void preview()}>{busy === "preview" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Info className="h-3.5 w-3.5" />}Preview scope</Button></div>
            <ErrorNote error={err} />
            {prev && (
              <div className="space-y-2 rounded-md border border-border bg-subtle p-3" aria-label="Research scope preview">
                <div className="flex flex-wrap items-center gap-1.5">{prev.provider ? (prev.provider.simulated ? <SimulatedBadge /> : <Badge tone="success">Live · {prev.provider.id}</Badge>) : <Badge tone="danger">No AI provider</Badge>}{prev.provider && <Badge tone="outline">{prev.provider.model}</Badge>}{prev.instructionStatus === "blocked" && <Badge tone="danger">Instructions blocked</Badge>}{prev.existingActive && <Badge tone="warning">A run is already active</Badge>}</div>
                {prev.providerError && <p className="flex gap-1.5 text-xs text-danger"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{prev.providerError}</p>}
                {prev.blockingReasons.map((r) => <p key={r} className="flex gap-1.5 text-xs text-danger"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{r}</p>)}
                {prev.provider?.simulated && <p className="text-xs text-warning">Mock provider: results are simulated, stored separately and never blended into real intelligence.</p>}
                <div className="grid gap-3 sm:grid-cols-2"><div><div className="text-xs font-medium">Already known</div><ul className="list-disc pl-4 text-xs text-muted">{prev.plan.known.length ? prev.plan.known.map((k) => <li key={k}>{k}</li>) : <li>Nothing researched yet</li>}</ul></div><div><div className="text-xs font-medium">Still unknown</div><ul className="list-disc pl-4 text-xs text-muted">{prev.plan.unknown.length ? prev.plan.unknown.map((k) => <li key={k}>{k}</li>) : <li>Nothing outstanding</li>}</ul></div></div>
                <div><div className="text-xs font-medium">Planned steps</div><ul className="mt-1 space-y-0.5 text-xs">{prev.plan.steps.map((s, i) => <li key={i} className="flex gap-1.5"><Badge tone={s.kind === "reuse" ? "success" : "outline"}>{s.kind}</Badge><span className="min-w-0 flex-1 truncate text-muted">{s.url ?? "first-party navigation"} – {s.reason}</span></li>)}</ul></div>
                {prev.plan.reasons.map((r) => <p key={r} className="text-xs text-muted">• {r}</p>)}
                <p className="text-xs">Up to <b>{prev.budget.maxPages}</b> pages · <b>{prev.budget.maxFetchAttempts}</b> fetch attempts · <b>{prev.plan.estimate.aiCalls}</b> AI call(s) · {prev.budget.maxRedirects} redirects max. <span className="text-muted">{prev.plan.estimate.note}</span></p>
                {!prev.plan.justified && <p className="text-xs text-warning">Existing research is still fresh – starting reuses it. Use Refresh to re-collect.</p>}
              </div>
            )}
            <div className="flex flex-wrap gap-2 pt-1"><Button variant="primary" disabled={!cid || busy !== null || !!prev?.existingActive || prev?.instructionStatus === "blocked" || (!!prev && !prev.provider)} onClick={() => void start()}>{busy === "start" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}<Microscope className="h-3.5 w-3.5" />Start {mode} research</Button><Button onClick={() => setOpen(false)}>Cancel</Button></div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
