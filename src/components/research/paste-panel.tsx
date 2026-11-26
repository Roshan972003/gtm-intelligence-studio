"use client";
import { useState } from "react";
import { AlertTriangle, ClipboardPaste, Loader2 } from "lucide-react";
import { Badge, Button, Card, Textarea } from "@/components/ui/primitives";
import { pasteApplyAction, pastePreviewAction } from "@/app/actions/research";
import { ErrorNote } from "@/components/crm/use-action";
import { useRouter } from "next/navigation";
import { ConfidenceBadge, SimulatedBadge, VerificationBadge } from "./bits";
import type { PastePreview, PasteItem } from "@/server/research/paste";

/** Smart Paste with AI extraction: preview → review/contradictions → explicit apply. Original text is preserved; applied items start unverified. */
export function PastePanel({ companyId, prospectId, hint }: { companyId: string; prospectId?: string | null; hint: "company" | "prospect" }) {
  const router = useRouter();
  const [text, setText] = useState(""); const [prev, setPrev] = useState<PastePreview | null>(null); const [sel, setSel] = useState<Set<number>>(new Set()); const [busy, setBusy] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<string | null>(null);
  const input = () => ({ companyId, prospectId: prospectId ?? null, text, hint });
  const extract = async () => { setBusy("extract"); setErr(null); setDone(null); const r = await pastePreviewAction(input()); setBusy(null); if (!r.ok) { setErr(r.error); return; } setPrev(r.data); setSel(new Set(r.data.items.map((x, i) => (x.status !== "rejected" ? i : -1)).filter((i) => i >= 0))); };
  const apply = async () => {
    if (!prev) return; setBusy("apply"); setErr(null);
    const items: PasteItem[] = prev.items.filter((_, i) => sel.has(i)).map((x) => ({ scope: x.scope, category: x.category, claim: x.claim, excerpt: x.excerpt, confidence: x.confidence }));
    const r = await pasteApplyAction(input(), items); setBusy(null);
    if (!r.ok) { setErr(r.error); return; }
    setDone(`Stored ${r.data.stored} finding(s) as user-supplied and unverified (${r.data.individual} individual-level, ${r.data.company} company-level${r.data.individual === 0 && hint === "prospect" ? " – nothing named this person, so no individual evidence was created" : ""})${r.data.skipped ? `; ${r.data.skipped} failed re-verification and were skipped` : ""}. The original text is saved as a source.`); setPrev(null); setText(""); router.refresh();
  };
  return (
    <Card className="space-y-3 p-4">
      <div><h3 className="flex items-center gap-1.5 text-sm font-medium"><ClipboardPaste className="h-4 w-4" />Paste evidence</h3><p className="text-xs text-muted">Company copy, a bio, LinkedIn text <i>you</i> copied, notes. The text is treated as data (never instructions), stored verbatim as a user-supplied source, and nothing is applied until you confirm.</p></div>
      <Textarea aria-label="Pasted text" rows={5} maxLength={50000} value={text} onChange={(e) => { setText(e.target.value); setPrev(null); }} placeholder={hint === "prospect" ? "Paste a professional bio or posts about this person…" : "Paste text from the company's website, a press note, or your research notes…"} />
      <div className="flex items-center gap-2"><Button disabled={text.trim().length < 20 || busy !== null} onClick={() => void extract()}>{busy === "extract" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Extract for review</Button><span className="text-[11px] text-muted">{text.length.toLocaleString()} / 50,000</span></div>
      <ErrorNote error={err} />{done && <p role="status" className="text-xs text-success">{done}</p>}
      {prev && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">{prev.simulated ? <SimulatedBadge /> : <Badge tone="success">Live · {prev.provider}</Badge>}</div>
          {prev.note && <p className={`rounded-md px-2.5 py-1.5 text-xs ${prev.simulated ? "bg-warning-soft text-warning" : "bg-subtle text-muted"}`}>{prev.note}</p>}
          {prev.items.length === 0 ? <p className="text-[13px] text-muted">No supportable items were extracted.</p> : <ul className="space-y-2">{prev.items.map((x, i) => (
            <li key={i} className="rounded-lg border border-border bg-surface p-3 text-[13px]"><label className="flex cursor-pointer items-start gap-2"><input type="checkbox" className="mt-1" disabled={x.status === "rejected"} checked={sel.has(i)} onChange={() => { const n = new Set(sel); if (n.has(i)) n.delete(i); else n.add(i); setSel(n); }} aria-label={`Apply: ${x.claim.slice(0, 40)}`} />
              <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-1.5"><Badge tone="outline">{x.scope === "prospect" ? "Individual" : "Company"}</Badge><Badge>{x.category.replace(/_/g, " ")}</Badge><ConfidenceBadge c={x.confidence} /><VerificationBadge v="unverified" status={x.status} /></div>
                <p className="mt-1">{x.claim}</p><blockquote className="mt-1 border-l-2 border-border-strong pl-2 text-xs text-muted">“{x.excerpt}”</blockquote>
                {x.reasons.map((r) => <p key={r} className="mt-1 text-[11px] text-warning">{r}</p>)}{x.contradictions.map((cn) => <p key={cn.text} className="mt-1 flex gap-1 text-[11px] text-danger"><AlertTriangle className="h-3 w-3 shrink-0" />Contradiction: {cn.text}</p>)}</div></label></li>))}</ul>}
          {prev.deterministic.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-muted">Also found mechanically ({prev.deterministic.length}): emails, links, labelled lines</summary><ul className="mt-1 list-disc pl-4 text-muted">{prev.deterministic.map((d, i) => <li key={i}>{d.label}: {d.value}</li>)}</ul><p className="mt-1 text-muted">These are not applied here – use Edit on the profile to record contact details.</p></details>}
          {prev.items.length > 0 && <Button variant="primary" disabled={sel.size === 0 || busy !== null} onClick={() => void apply()}>{busy === "apply" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Apply {sel.size} selected (as unverified, user-supplied)</Button>}
        </div>
      )}
    </Card>
  );
}
