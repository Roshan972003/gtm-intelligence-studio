"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Archive, Check, Loader2, Plus, ShieldBan, Trash2, X } from "lucide-react";
import { Field, Badge, Button, Card, Input, Select, Textarea } from "@/components/ui/primitives";
import { CATEGORIES, CATEGORY_LABELS, SCOPE_LABELS, type Scope } from "@/lib/instructions/types";
import { MANUAL_STATUSES, ENGAGEMENT_LABELS } from "@/lib/crm/types";
import { assignCampaignAction, deleteEntityInstructionAction, liftProspectSuppressionAction, resolveEffectiveAction, saveEntityInstructionAction, setStatusAction, suppressCompanyAction, suppressProspectAction, unassignCampaignAction, liftSuppressionRowAction } from "@/app/actions/crm";
import { ErrorNote, useAction } from "./use-action";
import { StatusBadge } from "./bits";
import { cn, formatDate } from "@/lib/utils";

/* ---------- entity instructions + effective preview ---------- */
type Inst = { id: string; title: string; description: string; category: string; priority: number; enabled: boolean; classification: string; updatedAt: Date | string };
type Preview = Extract<Awaited<ReturnType<typeof resolveEffectiveAction>>, { ok: true }>["data"];

export function EntityInstructions({ kind, entityId, items }: { kind: "campaign" | "company" | "prospect"; entityId: string; items: Inst[] }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const { run, pending, error, fieldErrors } = useAction();
  const blank = { title: "", description: "", category: "other", priority: 3, enabled: true, classification: "preferred" as "preferred" | "mandatory" };
  const [form, setForm] = useState(blank);
  const open = (i?: Inst) => { setForm(i ? { title: i.title, description: i.description, category: i.category, priority: i.priority, enabled: i.enabled, classification: i.classification as "preferred" } : blank); setEditing(i?.id ?? "new"); };
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <p className="max-w-2xl text-[13px] text-muted">Instructions that apply only to this {kind}. They are stored separately and never change the global Master Instructions. These are the <b>only</b> text fields here that act as instructions to the AI.</p>
        <Button variant="primary" size="sm" onClick={() => open()}><Plus className="h-3.5 w-3.5" />Add</Button>
      </div>
      {items.length === 0 && editing !== "new" && <p className="rounded-md border border-dashed border-border-strong px-3 py-6 text-center text-[13px] text-muted">No {kind}-specific instructions yet.</p>}
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.id} className="rounded-lg border border-border bg-surface px-3 py-2.5">
            {editing === i.id ? null : (
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-1.5"><span className={cn("text-[13px] font-medium", !i.enabled && "text-muted line-through")}>{i.title}</span><Badge tone={i.classification === "mandatory" ? "primary" : "neutral"}>{i.classification}</Badge><Badge tone="outline">P{i.priority}</Badge><Badge tone="outline">{CATEGORY_LABELS[i.category as keyof typeof CATEGORY_LABELS] ?? i.category}</Badge></div><p className="mt-1 whitespace-pre-wrap text-[13px] text-muted">{i.description}</p></div>
                <Button size="sm" onClick={() => open(i)}>Edit</Button>
                <Button size="icon" variant="danger-ghost" aria-label={`Delete ${i.title}`} onClick={() => { if (confirm("Delete this instruction?")) void run(() => deleteEntityInstructionAction(kind, entityId, i.id)); }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            )}
            {editing === i.id && instForm()}
          </li>
        ))}
        {editing === "new" && <li className="rounded-lg border border-border bg-surface px-3 py-2.5">{instForm()}</li>}
      </ul>
      <ErrorNote error={editing ? null : error} />
    </div>
  );
  // plain render function (NOT a component): a component defined here would remount on every keystroke and drop focus
  function instForm() {
    return (
      <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void run(() => saveEntityInstructionAction(kind, entityId, form, editing === "new" ? undefined : editing!), { onOk: () => setEditing(null) }); }}>
        <Field label="Title" hint={fieldErrors.title && <p className="text-[11px] text-danger">{fieldErrors.title}</p>}><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus /></Field>
        <Field label="Instruction" hint={fieldErrors.description && <p className="text-[11px] text-danger">{fieldErrors.description}</p>}><Textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="A clear, testable rule…" /></Field>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Field label="Classification"><Select value={form.classification} onChange={(e) => setForm({ ...form, classification: e.target.value as "preferred" })}><option value="preferred">Preferred</option><option value="mandatory">Mandatory</option></Select></Field>
          <Field label="Priority"><Select value={form.priority} onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}>{[5, 4, 3, 2, 1].map((p) => <option key={p}>{p}</option>)}</Select></Field>
          <Field label="Category"><Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</Select></Field>
          <Field label="Status"><Select value={form.enabled ? "on" : "off"} onChange={(e) => setForm({ ...form, enabled: e.target.value === "on" })}><option value="on">Enabled</option><option value="off">Disabled</option></Select></Field>
        </div>
        <ErrorNote error={error} />
        <div className="flex gap-2"><Button variant="primary" type="submit" disabled={pending}>{pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Save</Button><Button type="button" onClick={() => setEditing(null)}>Cancel</Button></div>
      </form>
    );
  }
}

const CHANNELS: Scope[] = ["email", "linkedin", "follow_up", "research", "customer_discovery"];
export function EffectivePreview({ companyId, prospectId, campaignId, refreshKey }: { companyId?: string; prospectId?: string; campaignId?: string; refreshKey: string }) {
  const [scopes, setScopes] = useState<Scope[]>(["email"]);
  const [data, setData] = useState<Preview | null>(null); const [err, setErr] = useState<string | null>(null); const [show, setShow] = useState(false);
  useEffect(() => {
    let live = true;
    void resolveEffectiveAction({ companyId, prospectId, campaignId, scopes }).then((r) => { if (!live) return; if (r.ok) { setData(r.data); setErr(null); } else setErr(r.error); });
    return () => { live = false; };
  }, [companyId, prospectId, campaignId, scopes, refreshKey]);
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2"><h4 className="text-sm font-medium">Effective instructions</h4>
        {data && (data.published ? <Badge tone="success">Global v{data.published.number} · {data.published.contentHash.slice(0, 8)}</Badge> : <Badge tone="warning">No published global version</Badge>)}
        {data && <Badge tone={data.status === "ok" ? "success" : "danger"}>{data.status === "ok" ? "Resolved" : "Blocked – needs your decision"}</Badge>}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Channels">{CHANNELS.map((s) => <button key={s} type="button" aria-pressed={scopes.includes(s)} onClick={() => setScopes((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]))} className={cn("cursor-pointer rounded-md border px-2 py-1 text-xs", scopes.includes(s) ? "border-primary bg-primary-soft text-primary" : "border-border-strong")}>{SCOPE_LABELS[s]}</button>)}</div>
      {err && <ErrorNote error={err} />}
      {!data ? <div className="skeleton h-16" /> : <>
        {!data.published && <p className="rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">Only published global instructions apply. Publish a version in Master Instructions to include your global rules; entity-level rules below still resolve.</p>}
        {data.status === "blocked" && <ul className="space-y-1 rounded-md bg-danger-soft px-3 py-2 text-xs text-danger">{data.blockingReasons.map((r) => <li key={r} className="flex gap-1.5"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{r}</li>)}</ul>}
        <p className="text-xs text-muted">Inherited: {data.inherited.company ? `company “${data.inherited.company.name}”` : "no company"} · {data.inherited.campaigns.length ? `campaigns ${data.inherited.campaigns.map((c) => `“${c.name}”`).join(", ")}` : "no campaigns"}. Order: system rules → global → channel → campaign → company → prospect; mandatory first, then specificity, then priority.</p>
        <div className="overflow-x-auto rounded-md border border-border"><table className="w-full min-w-[560px] text-xs"><thead className="bg-subtle text-left text-muted"><tr><th className="px-2 py-1.5">#</th><th className="px-2 py-1.5">Instruction</th><th className="px-2 py-1.5">Origin</th><th className="px-2 py-1.5">Scope</th><th className="px-2 py-1.5">Class</th><th className="px-2 py-1.5">Pri</th><th className="px-2 py-1.5">Status</th></tr></thead>
          <tbody className="divide-y divide-border">
            <tr><td className="px-2 py-1.5">0</td><td className="px-2 py-1.5">8 system safety rules (non-overridable)</td><td className="px-2 py-1.5">system</td><td className="px-2 py-1.5">–</td><td className="px-2 py-1.5">mandatory</td><td className="px-2 py-1.5">–</td><td className="px-2 py-1.5"><Badge tone="success">Always</Badge></td></tr>
            {data.decisions.length === 0 && <tr><td colSpan={7} className="px-2 py-3 text-center text-muted">No custom instructions apply.</td></tr>}
            {data.decisions.map((d) => <tr key={d.id} title={d.reason}><td className="px-2 py-1.5 tabular-nums">{d.rank ?? "–"}</td><td className="px-2 py-1.5">{d.title}<div className="text-[11px] text-muted">{d.reason}</div></td><td className="px-2 py-1.5">{d.origin}</td><td className="px-2 py-1.5">{SCOPE_LABELS[d.scope as Scope]}</td><td className="px-2 py-1.5">{d.classification}</td><td className="px-2 py-1.5">P{d.priority}</td><td className="px-2 py-1.5"><Badge tone={d.status === "included" ? "success" : d.status === "excluded_safety" ? "danger" : d.status === "superseded" ? "warning" : "neutral"}>{d.status.replace("_", " ")}</Badge></td></tr>)}
          </tbody></table></div>
        {data.conflicts.length > 0 && <ul className="space-y-1.5">{data.conflicts.map((c) => <li key={c.id} className="rounded-md border border-border px-2.5 py-1.5 text-xs"><Badge tone={c.severity === "blocking" ? "danger" : "warning"}>{c.severity}</Badge> {c.message}<div className="text-muted">{c.outcome}</div></li>)}</ul>}
        <button className="cursor-pointer text-xs text-primary underline" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"} compiled text · {data.contentHash}</button>
        {show && <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-subtle p-2.5 font-mono text-[11px]">{data.compiledText}</pre>}
      </>}
    </Card>
  );
}

/* ---------- suppression ---------- */
export function ProspectSuppression({ prospectId, suppressed, status }: { prospectId: string; suppressed: boolean; status: string }) {
  const [reason, setReason] = useState(""); const [open, setOpen] = useState(false); const { run, pending, error } = useAction();
  return (
    <Card className={cn("p-4", suppressed && "border-danger/50")}>
      <div className="flex items-center gap-2"><ShieldBan className={cn("h-4 w-4", suppressed ? "text-danger" : "text-muted")} /><h4 className="text-sm font-medium">{suppressed ? "Suppressed – do not contact" : "Contact safety"}</h4></div>
      <p className="mt-1 text-xs text-muted">{suppressed ? "This person cannot become eligible through edits, imports, merges or campaigns. Only an explicit, audited lift (with a note) can change this." : "Mark as do-not-contact (e.g. after an opt-out). Suppression also protects against re-import."}</p>
      {open ? (
        <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); void run(() => (suppressed ? liftProspectSuppressionAction(prospectId, reason) : suppressProspectAction(prospectId, reason)), { onOk: () => { setOpen(false); setReason(""); } }); }}>
          <Field label={suppressed ? "Why is it safe to lift this suppression? (recorded in the audit log)" : "Reason (e.g. replied asking to stop)"}><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
          <ErrorNote error={error} />
          <div className="flex gap-2"><Button type="submit" variant={suppressed ? "secondary" : "danger"} disabled={pending || reason.trim().length < 3}>{pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{suppressed ? "Lift suppression" : "Suppress contact"}</Button><Button type="button" onClick={() => setOpen(false)}>Cancel</Button></div>
        </form>
      ) : <div className="mt-3"><Button size="sm" variant={suppressed ? "secondary" : "danger-ghost"} onClick={() => setOpen(true)}>{suppressed ? "Lift suppression…" : "Mark do not contact…"}</Button></div>}
      <span className="sr-only">{status}</span>
    </Card>
  );
}
export function CompanySuppression({ companyId, active }: { companyId: string; active: { id: string; reason: string; createdAt: Date | string }[] }) {
  const [reason, setReason] = useState(""); const [open, setOpen] = useState<"add" | string | null>(null); const { run, pending, error } = useAction();
  return (
    <Card className={cn("p-4", active.length > 0 && "border-danger/50")}>
      <div className="flex items-center gap-2"><ShieldBan className={cn("h-4 w-4", active.length ? "text-danger" : "text-muted")} /><h4 className="text-sm font-medium">{active.length ? "Company suppressed" : "Contact safety"}</h4></div>
      <p className="mt-1 text-xs text-muted">{active.length ? "No one at this company is eligible for outreach." : "Suppress the whole company to make everyone linked to it ineligible."}</p>
      {active.map((a) => <p key={a.id} className="mt-2 text-xs">“{a.reason}” · {formatDate(new Date(a.createdAt).toISOString())} <button className="cursor-pointer text-primary underline" onClick={() => setOpen(a.id)}>Lift…</button></p>)}
      {open ? (
        <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); void run(() => (open === "add" ? suppressCompanyAction(companyId, reason) : liftSuppressionRowAction(open, reason)), { onOk: () => { setOpen(null); setReason(""); } }); }}>
          <Field label={open === "add" ? "Reason" : "Why lift it? (audited)"}><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field><ErrorNote error={error} />
          <div className="flex gap-2"><Button type="submit" variant={open === "add" ? "danger" : "secondary"} disabled={pending || reason.trim().length < 3}>Confirm</Button><Button type="button" onClick={() => setOpen(null)}>Cancel</Button></div>
        </form>
      ) : !active.length && <div className="mt-3"><Button size="sm" variant="danger-ghost" onClick={() => setOpen("add")}>Suppress company…</Button></div>}
    </Card>
  );
}

/* ---------- status, campaigns, danger zone ---------- */
export function StatusControl({ prospectId, status, source, changedAt }: { prospectId: string; status: string; source: string; changedAt: Date | string | null }) {
  const [to, setTo] = useState(status); const [note, setNote] = useState(""); const { run, pending, error } = useAction(); const suppressed = status === "suppressed";
  return (
    <Card className="space-y-2 p-4">
      <div className="flex items-center gap-2"><h4 className="text-sm font-medium">Engagement</h4><StatusBadge status={status} /></div>
      <p className="text-xs text-muted">{changedAt ? `Last change ${formatDate(new Date(changedAt).toISOString())} · source: ${source}. ` : ""}Nothing has been drafted, approved or sent by this app. Stages below are only what you record manually (e.g. an email you sent yourself).</p>
      {suppressed ? <p className="text-xs text-danger">Locked while suppressed.</p> : (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void run(() => setStatusAction(prospectId, to, note), { onOk: () => setNote("") }); }}>
          <div className="flex gap-2"><Select aria-label="Record status" value={to} onChange={(e) => setTo(e.target.value)}>{MANUAL_STATUSES.map((s) => <option key={s} value={s}>{ENGAGEMENT_LABELS[s]}{s === "contacted" ? " (recorded manually)" : ""}</option>)}</Select><Button type="submit" disabled={pending || to === status}>Record</Button></div>
          <Input aria-label="Note" placeholder="Optional note (stored with the event)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex flex-wrap gap-1 text-[11px] text-muted"><Badge tone="outline">Outreach drafted · Phase 4</Badge><Badge tone="outline">Awaiting approval · Phase 5</Badge></div>
        </form>
      )}
      <ErrorNote error={error} />
    </Card>
  );
}

export function CampaignMembership({ type, entityId, current, options }: { type: "company" | "prospect"; entityId: string; current: { id: string; name: string; status: string }[]; options: { id: string; name: string }[] }) {
  const [pick, setPick] = useState(""); const { run, pending, error } = useAction();
  const avail = options.filter((o) => !current.some((c) => c.id === o.id));
  const ids = type === "company" ? { companyIds: [entityId] } : { prospectIds: [entityId] };
  return (
    <Card className="space-y-2 p-4">
      <h4 className="text-sm font-medium">Campaigns</h4>
      {current.length === 0 ? <p className="text-xs text-muted">Not in any campaign.</p> : <ul className="flex flex-wrap gap-1.5">{current.map((c) => <li key={c.id} className="flex items-center gap-1 rounded-md bg-subtle px-2 py-1 text-xs"><Link href={`/campaigns/${c.id}`} className="hover:underline">{c.name}</Link><Badge tone="outline">{c.status}</Badge><button aria-label={`Remove from ${c.name}`} className="cursor-pointer text-muted hover:text-danger" onClick={() => void run(() => unassignCampaignAction(c.id, ids))}><X className="h-3 w-3" /></button></li>)}</ul>}
      {avail.length > 0 && <div className="flex gap-2"><Select aria-label="Add to campaign" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Add to campaign…</option>{avail.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select><Button disabled={!pick || pending} onClick={() => void run(() => assignCampaignAction(pick, ids), { onOk: () => setPick("") })}>Add</Button></div>}
      {options.length === 0 && <p className="text-xs text-muted">No campaigns exist yet. <Link href="/campaigns" className="underline">Create one</Link>.</p>}
      <ErrorNote error={error} />
    </Card>
  );
}

export function DangerZone({ noun, archived, confirmLabel, onArchive, onDelete }: { noun: string; archived: boolean; confirmLabel: string; onArchive: (a: boolean) => Promise<import("@/app/actions/crm").R<unknown>>; onDelete: (typed: string) => Promise<import("@/app/actions/crm").R<unknown>> }) {
  const router = useRouter(); const { run, pending, error } = useAction(); const [typed, setTyped] = useState(""); const [open, setOpen] = useState(false);
  return (
    <Card className="space-y-3 p-4">
      <h4 className="flex items-center gap-1.5 text-sm font-medium"><Archive className="h-4 w-4 text-muted" />Archive &amp; deletion</h4>
      <p className="text-xs text-muted"><b>Archiving</b> hides this {noun} from lists but keeps everything (history, notes, memberships) and can be undone. <b>Permanent deletion</b> is only possible for archived records with no dependants, and is irreversible; the activity history is still kept.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void run(() => onArchive(!archived))} disabled={pending}>{archived ? "Restore" : "Archive"} {noun}</Button>
        {archived && <Button variant="danger-ghost" onClick={() => setOpen(!open)}><Trash2 className="h-3.5 w-3.5" />Delete permanently…</Button>}
      </div>
      {open && <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void run(() => onDelete(typed), { onOk: () => router.push(noun === "company" ? "/companies" : "/prospects"), refresh: false }); }}><Field label={`Type “${confirmLabel}” to confirm`}><Input value={typed} onChange={(e) => setTyped(e.target.value)} /></Field><Button variant="danger" type="submit" disabled={pending || !typed}>Delete forever</Button></form>}
      <ErrorNote error={error} />
    </Card>
  );
}
export { Check };
