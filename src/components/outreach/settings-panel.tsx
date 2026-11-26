"use client";
import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { Badge, Button, Card, Field, Input, Textarea } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { archiveSenderAction, saveOutreachSettingsAction, saveSenderAction } from "@/app/actions/outreach";

type Sender = { id: string; label: string; name: string; email: string | null; designation: string | null; organisation: string | null; affiliation: string | null; intro: string | null; signature: string | null; contactDetails: string | null; profileLinks: string[]; approvedClaims: string[]; isDefault: boolean };
type S = { variations: number; qualityThreshold: number; maxAiCallsPerPackage: number; autoRefine: boolean; maxRefineRounds: number; linkedinConnectionChars: number; linkedinMessageChars: number; maxEmailWords: number; minEmailWords: number; batchLimit: number; allowPurchaseIntentQuestions: boolean; genericPhrases: string[] };
const empty = { label: "", name: "", email: "", designation: "", organisation: "", affiliation: "", intro: "", signature: "", contactDetails: "", profileLinks: "", approvedClaims: "" };

function SenderForm({ s, onDone }: { s?: Sender; onDone: () => void }) {
  const a = useAction(); const [f, setF] = useState(s ? { ...empty, ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Array.isArray(v) ? v.join("\n") : v ?? ""])) } as typeof empty : empty);
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form className="space-y-3 rounded-md border border-border p-3" onSubmit={(e) => { e.preventDefault(); void a.run(() => saveSenderAction(f, s?.id), { onOk: onDone }); }} aria-label="Sender profile form">
      <p className="text-xs text-muted">Only what you enter here is ever used as sender identity. Nothing is auto-filled, and the AI may not claim anything about the sender beyond these fields.</p>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Profile label"><Input value={f.label} onChange={set("label")} /></Field><Field label="Sender name"><Input value={f.name} onChange={set("name")} /></Field><Field label="Designation"><Input value={f.designation} onChange={set("designation")} /></Field><Field label="Organisation"><Input value={f.organisation} onChange={set("organisation")} /></Field>
        <Field label="Educational affiliation (only if you want it used)"><Input value={f.affiliation} onChange={set("affiliation")} /></Field><Field label="Email address"><Input value={f.email} onChange={set("email")} /></Field></div>
      <Field label="Professional introduction"><Textarea rows={2} value={f.intro} onChange={set("intro")} /></Field>
      <Field label="Signature (optional – otherwise built from the fields above)"><Textarea rows={3} value={f.signature} onChange={set("signature")} /></Field>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Contact details"><Input value={f.contactDetails} onChange={set("contactDetails")} /></Field><Field label="Profile links (one per line)"><Textarea rows={2} value={f.profileLinks} onChange={set("profileLinks")} /></Field></div>
      <Field label="Approved sender claims (one per line)" hint="Statements about the sender the AI may make, e.g. “I'm studying marketing at …”."><Textarea rows={3} value={f.approvedClaims} onChange={set("approvedClaims")} /></Field>
      <div className="rounded-md border border-dashed border-border-strong bg-subtle p-2 text-xs"><b>Signature preview</b><pre className="mt-1 whitespace-pre-wrap font-sans">{f.signature.trim() || [f.name, [f.designation, f.organisation].filter(Boolean).join(", "), f.contactDetails].filter(Boolean).join("\n") || "[Sender name not configured]"}</pre></div>
      <ErrorNote error={a.error} /><div className="flex gap-2"><Button type="submit" variant="primary" disabled={a.pending}>{a.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Save sender profile</Button><Button type="button" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

export function OutreachSettingsPanel({ senders, settings }: { senders: Sender[]; settings: S }) {
  const a = useAction(); const b = useAction(); const [editing, setEditing] = useState<string | "new" | null>(null); const [v, setV] = useState({ ...settings, genericPhrases: settings.genericPhrases.join("\n") }); const [saved, setSaved] = useState(false);
  const num = (k: keyof S, label: string, min: number, max: number) => <Field label={label}><Input type="number" min={min} max={max} value={String(v[k as keyof typeof v])} onChange={(e) => setV((x) => ({ ...x, [k]: Number(e.target.value) }))} /></Field>;
  return (
    <Card id="outreach" className="space-y-4 p-4" aria-label="Outreach settings">
      <div><h3 className="text-sm font-medium">Outreach: sender profiles &amp; generation settings</h3><p className="text-xs text-muted">Everything business-specific (product, tone, mandatory/prohibited content, objectives) lives in Master Instructions – nothing is hard-coded here. These are limits and sender identities.</p></div>
      <section className="space-y-2"><div className="flex items-center justify-between"><h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Sender profiles</h4><Button size="sm" onClick={() => setEditing("new")}><Plus className="h-3.5 w-3.5" />Add sender</Button></div>
        {senders.map((s) => editing === s.id ? <SenderForm key={s.id} s={s} onDone={() => setEditing(null)} /> : <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-[13px]"><b>{s.label}</b>{s.isDefault && <Badge tone="primary">Default</Badge>}<span className="text-muted">{[s.name, s.designation, s.organisation].filter(Boolean).join(" · ") || "No name configured"}</span><span className="ml-auto flex gap-2"><Button size="sm" onClick={() => setEditing(s.id)}>Edit</Button><Button size="sm" onClick={() => void a.run(() => archiveSenderAction(s.id))}>Archive</Button></span></div>)}
        {editing === "new" && <SenderForm onDone={() => setEditing(null)} />}{!senders.length && editing !== "new" && <p className="text-xs text-muted">No sender profile. Emails will show a visible “[Sender name not configured]” placeholder rather than an invented identity.</p>}<ErrorNote error={a.error} /></section>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setSaved(false); void b.run(() => saveOutreachSettingsAction({ ...v, genericPhrases: v.genericPhrases.split("\n").map((x) => x.trim()).filter(Boolean) }), { onOk: () => setSaved(true) }); }} aria-label="Generation settings">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Generation settings</h4>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">{num("variations", "Email variations", 1, 6)}{num("qualityThreshold", "Quality threshold (internal)", 50, 100)}{num("maxAiCallsPerPackage", "Max AI calls / package", 2, 8)}{num("maxRefineRounds", "Max refinement rounds", 0, 2)}{num("linkedinConnectionChars", "LinkedIn connection note limit (chars)", 50, 1000)}{num("linkedinMessageChars", "LinkedIn message limit (chars)", 100, 8000)}{num("maxEmailWords", "Preferred max email words", 40, 400)}{num("batchLimit", "Bulk batch limit", 1, 50)}</div>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={v.autoRefine} onChange={(e) => setV((x) => ({ ...x, autoRefine: e.target.checked }))} />Automatically refine once when the recommended draft is below the threshold</label>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={v.allowPurchaseIntentQuestions} onChange={(e) => setV((x) => ({ ...x, allowPurchaseIntentQuestions: e.target.checked }))} />Allow purchase-intent / willingness-to-pay questions</label>
        <Field label="Generic-phrase warnings (one per line – warnings, not bans)" hint="Defaults flag clichés like “hope this email finds you well”. Edit freely."><Textarea rows={5} value={v.genericPhrases} onChange={(e) => setV((x) => ({ ...x, genericPhrases: e.target.value }))} /></Field>
        <p className="text-xs text-muted">The quality score is an internal heuristic, not a validated prediction. Pricing is shown only if configured; otherwise cost stays unknown.</p>
        <ErrorNote error={b.error} /><div className="flex items-center gap-2"><Button type="submit" variant="primary" disabled={b.pending}>{b.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Save settings</Button>{saved && <span role="status" className="text-xs text-success">Saved</span>}</div>
      </form>
    </Card>
  );
}
