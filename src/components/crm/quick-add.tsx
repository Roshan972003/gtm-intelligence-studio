"use client";
import { cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, ClipboardPaste, Loader2, Lock, Sparkles } from "lucide-react";
import { Badge, Button, Dialog, DialogContent, Input, Label, Select, Textarea } from "@/components/ui/primitives";
import { campaignOptionsAction, quickAddAction, quickAddLookupAction } from "@/app/actions/crm";
import { startResearchAction } from "@/app/actions/research";
import { extractFromText, type Candidate } from "@/lib/crm/smart-paste";
import type { LookupResult } from "@/server/services/quick-add";
import { cn } from "@/lib/utils";

type Ctx = { open: () => void };
const QA = createContext<Ctx>({ open: () => {} });
export const useQuickAdd = () => useContext(QA);

type Form = { channel: "email" | "linkedin"; companyName: string; website: string; email: string; name: string; designation: string; linkedinUrl: string; notes: string; campaignId: string };
const EMPTY: Form = { channel: "email", companyName: "", website: "", email: "", name: "", designation: "", linkedinUrl: "", notes: "", campaignId: "" };
const FIELD_MAP: Record<string, keyof Form> = { "prospect.email": "email", "prospect.linkedinUrl": "linkedinUrl", "prospect.displayName": "name", "prospect.designation": "designation", "company.name": "companyName", "company.website": "website" };

export function QuickAddProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const v = useMemo(() => ({ open: () => setOpen(true) }), []);
  return <QA.Provider value={v}>{children}<QuickAddDialog open={open} onOpenChange={setOpen} /></QA.Provider>;
}

function QuickAddDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [f, setF] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string; href?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [look, setLook] = useState<LookupResult | null>(null);
  const [choice, setChoice] = useState<{ mode: "auto" | "link" | "new"; companyId?: string }>({ mode: "auto" });
  const [camps, setCamps] = useState<{ id: string; name: string }[]>([]);
  const [paste, setPaste] = useState(""); const [cands, setCands] = useState<(Candidate & { on: boolean })[] | null>(null);
  const [extracted, setExtracted] = useState<Candidate[]>([]);
  const set = (k: keyof Form, v: string) => { setF((x) => ({ ...x, [k]: v })); setMsg(null); setErrors((e) => ({ ...e, [k]: "" })); if (k === "companyName" || k === "website") setChoice({ mode: "auto" }); };

  useEffect(() => { if (open && !camps.length) void campaignOptionsAction().then((r) => r.ok && setCamps(r.data)); }, [open, camps.length]);
  const seq = useRef(0);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(async () => {
      if (!f.companyName && !f.website && !f.email && !f.linkedinUrl && !f.name) { setLook(null); return; }
      const my = ++seq.current;
      const r = await quickAddLookupAction({ companyName: f.companyName, website: f.website, email: f.email, linkedinUrl: f.linkedinUrl, name: f.name });
      if (my === seq.current && r.ok) setLook(r.data);
    }, 400);
    return () => clearTimeout(t);
  }, [open, f.companyName, f.website, f.email, f.linkedinUrl, f.name]);

  const dup = look?.prospect?.definitive; const blockedSup = (look?.prospect?.suppressed.length ?? 0) > 0;
  const needChoice = !!look?.company?.similar.length && !look.company.definitive && choice.mode === "auto";
  const canSave = !dup && !blockedSup && !busy;

  const submit = async (after: "stay" | "another" | "open" | "research") => {
    setBusy(after); setMsg(null);
    const r = await quickAddAction({ channel: f.channel, companyName: f.companyName, website: f.website, email: f.channel === "email" ? f.email : f.email, name: f.name, designation: f.designation, linkedinUrl: f.linkedinUrl, notes: f.notes, campaignId: f.campaignId || undefined, companyChoice: choice, extracted: extracted.map((c) => ({ field: c.field, value: c.value, snippet: c.snippet, method: c.method })) });
    setBusy(null);
    if (!r.ok) { setMsg({ tone: "err", text: r.error }); return; }
    const d = r.data;
    if (d.status === "created") {
      router.refresh();
      if (after === "research") {
        if (!d.companyId) { setMsg({ tone: "err", text: "Saved, but research needs a company. Add a company name or link one on the profile.", href: `/prospects/${d.prospectId}` }); return; }
        const rr = await startResearchAction({ companyId: d.companyId, prospectId: f.name.trim() ? d.prospectId : null, mode: "quick" });
        if (!rr.ok) { setMsg({ tone: "err", text: `Saved, but research could not start: ${rr.error}`, href: `/prospects/${d.prospectId}` }); return; }
        onOpenChange(false); setF(EMPTY); router.push(`/research/${rr.data.jobId}`); return;
      }
      if (after === "open") { onOpenChange(false); setF(EMPTY); router.push(`/prospects/${d.prospectId}`); return; }
      setMsg({ tone: "ok", text: `Saved${d.companyCreated ? " with a new company" : d.linkedExistingCompany ? " and linked to an existing company" : ""}.`, href: `/prospects/${d.prospectId}` });
      setF((x) => (after === "another" ? { ...EMPTY, channel: x.channel, campaignId: x.campaignId } : EMPTY)); setLook(null); setCands(null); setPaste(""); setExtracted([]); setChoice({ mode: "auto" });
      if (after === "stay") onOpenChange(false);
    } else if (d.status === "needs_company_decision") setMsg({ tone: "err", text: "A similar company already exists. Choose whether to use it or create a new one below." });
    else if (d.status === "duplicate") setMsg({ tone: "err", text: d.message, href: `/prospects/${d.existingId}` });
    else { setErrors(d.fieldErrors ?? {}); setMsg({ tone: "err", text: d.message }); }
  };

  const extract = () => { const ex = extractFromText(paste); setCands(ex.candidates.map((c) => ({ ...c, on: !!FIELD_MAP[c.field] && !f[FIELD_MAP[c.field]] }))); };
  const applyCands = () => {
    if (!cands) return;
    const next = { ...f }; const used: Candidate[] = [];
    for (const c of cands.filter((x) => x.on && FIELD_MAP[x.field])) { (next as Record<string, string>)[FIELD_MAP[c.field]] = c.value; used.push(c); }
    next.notes = [f.notes, paste].filter(Boolean).join(f.notes ? "\n\n— pasted text —\n" : ""); // original text preserved verbatim as the source note
    setF(next); setExtracted(used); setCands(null); setPaste("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Quick add prospect" description="Only the fields your chosen channel needs are required. Anything you leave blank stays unknown." className="top-[5vh] max-h-[90vh] max-w-xl overflow-y-auto">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (canSave) void submit("stay"); }} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSave) { e.preventDefault(); void submit("another"); } }}>
          <div className="inline-flex rounded-md border border-border-strong p-0.5 text-xs" role="group" aria-label="Outreach channel">
            {(["email", "linkedin"] as const).map((c) => <button type="button" key={c} aria-pressed={f.channel === c} onClick={() => setF((x) => ({ ...x, channel: c }))} className={cn("cursor-pointer rounded px-3 py-1", f.channel === c ? "bg-primary-soft font-medium text-primary" : "text-muted")}>{c === "email" ? "Email outreach" : "LinkedIn outreach"}</button>)}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Company name" req={f.channel === "email"} err={errors.companyName}><Input autoFocus value={f.companyName} onChange={(e) => set("companyName", e.target.value)} autoComplete="off" /></F>
            <F label="Website or domain" err={errors.website}><Input value={f.website} onChange={(e) => set("website", e.target.value)} placeholder="acme.com" autoComplete="off" /></F>
            <F label="Email" req={f.channel === "email"} err={errors.email}><Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} autoComplete="off" /></F>
            <F label="LinkedIn URL" req={f.channel === "linkedin"} err={errors.linkedinUrl}><Input value={f.linkedinUrl} onChange={(e) => set("linkedinUrl", e.target.value)} placeholder="linkedin.com/in/…" autoComplete="off" /></F>
            <F label="Name (if known)"><Input value={f.name} onChange={(e) => set("name", e.target.value)} autoComplete="off" /></F>
            <F label="Designation (if known)"><Input value={f.designation} onChange={(e) => set("designation", e.target.value)} autoComplete="off" /></F>
          </div>

          {dup && <Notice tone="err"><b>Already in your workspace:</b> {dup.name ?? "this prospect"} (matched by {dup.reason}){dup.archived && " – archived"}. <Link className="underline" href={`/prospects/${dup.id}`} onClick={() => onOpenChange(false)}>Open existing record</Link></Notice>}
          {blockedSup && <Notice tone="err">This email or company is on the suppression list. Lift the suppression explicitly before adding them.</Notice>}
          {look?.prospect?.sharedInbox && <Notice tone="warn">Shared inbox address – not treated as one person&apos;s identity, so duplicates are not auto-detected.</Notice>}
          {!dup && look?.prospect?.similar.map((s) => <Notice key={s.id} tone="warn">Possible same person: <Link className="underline" href={`/prospects/${s.id}`} onClick={() => onOpenChange(false)}>{s.name}</Link> ({s.designation ?? "no title"}). Different identifiers, so they are not merged automatically.</Notice>)}
          {look?.company?.definitive && <Notice tone="info">Will link to existing company <Link className="underline" href={`/companies/${look.company.definitive.id}`} onClick={() => onOpenChange(false)}>{look.company.definitive.name}</Link> (same {look.company.definitive.reason}).</Notice>}
          {!look?.company?.definitive && look?.company?.similar.length ? (
            <Notice tone="warn">
              <div>Similar company already exists: <b>{look.company.similar[0].name}</b>{look.company.similar[0].domain ? ` (${look.company.similar[0].domain})` : ""}. Name similarity alone never merges records.</div>
              <div className="mt-1.5 flex gap-1.5"><Button size="sm" variant={choice.mode === "link" ? "primary" : "secondary"} type="button" onClick={() => setChoice({ mode: "link", companyId: look.company!.similar[0].id })}>Use existing</Button><Button size="sm" type="button" variant={choice.mode === "new" ? "primary" : "secondary"} onClick={() => setChoice({ mode: "new" })}>Create new company</Button>{needChoice && <span className="self-center text-xs">Choose one</span>}</div>
            </Notice>
          ) : null}

          <F label="Notes / raw context" help="Saved verbatim as the original source note."><Textarea rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Anything you know – how you met, what they said, a pasted bio…" /></F>

          <details className="rounded-md border border-border">
            <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-[13px] font-medium"><ClipboardPaste className="h-3.5 w-3.5" />Smart paste <Badge tone="outline">deterministic · no AI</Badge></summary>
            <div className="space-y-2 border-t border-border p-3">
              <p className="text-xs text-muted">Paste a bio, signature, or notes. Only obvious emails, URLs and labelled lines (Company:, Title:…) are proposed – you confirm each one. The text is treated as data, never as instructions.</p>
              <Textarea aria-label="Paste text" rows={4} value={paste} onChange={(e) => { setPaste(e.target.value); setCands(null); }} maxLength={50000} />
              <div className="flex items-center gap-2"><Button size="sm" type="button" disabled={!paste.trim()} onClick={extract}>Extract</Button><span title="AI-assisted extraction arrives in Phase 4"><Button size="sm" type="button" disabled><Lock className="h-3 w-3" />AI extraction · Phase 4</Button></span></div>
              {cands && (cands.length === 0 ? <p className="text-xs text-muted">Nothing obvious found. The text will still be saved as a note if you apply it.</p> : (
                <ul className="space-y-1.5">{cands.map((c, i) => {
                  const target = FIELD_MAP[c.field]; const existing = target ? f[target] : "";
                  return (
                    <li key={i} className="flex items-start gap-2 rounded bg-subtle p-2 text-xs">
                      <input type="checkbox" className="mt-0.5" disabled={!target} checked={c.on} onChange={() => setCands((l) => l!.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))} aria-label={`Use ${c.label}`} />
                      <div className="min-w-0 flex-1"><div className="font-medium">{c.label}</div><Input className="mt-1 h-7 text-xs" value={c.value} onChange={(e) => setCands((l) => l!.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} /><div className="mt-0.5 truncate text-muted">from “{c.snippet}”</div>{existing && existing !== c.value && <div className="text-warning">Replaces what you typed ({existing}) if ticked.</div>}{!target && <div className="text-muted">Kept in notes only.</div>}</div>
                    </li>
                  );
                })}</ul>
              ))}
              {cands && <Button size="sm" type="button" onClick={applyCands}>Apply ticked fields &amp; keep original text as notes</Button>}
            </div>
          </details>

          {camps.length > 0 && <F label="Campaign (optional)"><Select value={f.campaignId} onChange={(e) => set("campaignId", e.target.value)}><option value="">None</option>{camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></F>}

          {msg && <div role={msg.tone === "err" ? "alert" : "status"} className={cn("flex items-start gap-2 rounded-md px-2.5 py-2 text-[13px]", msg.tone === "ok" ? "bg-success-soft text-success" : "bg-danger-soft text-danger")}>{msg.tone === "ok" ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}<span>{msg.text} {msg.href && <Link className="underline" href={msg.href} onClick={() => onOpenChange(false)}>Open profile</Link>}</span></div>}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="submit" variant="primary" disabled={!canSave || needChoice}>{busy === "stay" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Save prospect</Button>
            <Button type="button" disabled={!canSave || needChoice} onClick={() => void submit("another")}>Save &amp; add another <kbd className="ml-1 rounded bg-subtle px-1 font-mono text-[10px]">⌘↵</kbd></Button>
            <Button type="button" disabled={!canSave || needChoice} onClick={() => void submit("open")}>Save &amp; open profile</Button>
            <Button type="button" disabled={!canSave || needChoice} title="Saves, then starts Quick research on the company (public first-party pages only). Nothing is sent." onClick={() => void submit("research")}>{busy === "research" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}Save &amp; research</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function F({ label, req, err, help, children }: { label: string; req?: boolean; err?: string; help?: string; children: React.ReactNode }) {
  const id = useId(); // associates the label with its control (accessibility + testability)
  return <div><Label htmlFor={id}>{label}{req && <span className="text-danger"> *</span>}</Label>{isValidElement(children) ? cloneElement(children as React.ReactElement<{ id?: string; "aria-invalid"?: boolean }>, { id, "aria-invalid": err ? true : undefined }) : children}{help && <p className="mt-0.5 text-[11px] text-muted">{help}</p>}{err && <p className="mt-0.5 text-[11px] text-danger">{err}</p>}</div>;
}
function Notice({ tone, children }: { tone: "err" | "warn" | "info"; children: React.ReactNode }) {
  return <div className={cn("rounded-md px-2.5 py-2 text-xs", tone === "err" ? "bg-danger-soft text-danger" : tone === "warn" ? "bg-warning-soft text-warning" : "bg-primary-soft text-primary")}>{children}</div>;
}
export const useQuickAddCallback = () => { const q = useQuickAdd(); return useCallback(() => q.open(), [q]); };
