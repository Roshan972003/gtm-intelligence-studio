"use client";
import { useState } from "react";
import { Badge, Button } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { composeAction, setPreferredAction } from "@/app/actions/outreach";
import { cn } from "@/lib/utils";
import { DraftStatusBadge } from "./bits";
import type { DraftView } from "./types";

const first = (b: string) => (b.split(/\n+/).filter(Boolean)[1] ?? b).split(/(?<=[.!?])\s+/)[0] ?? "";
const paras = (b: string) => b.split(/\n\n/);
type Row = { label: string; get: (d: DraftView) => string };
const ROWS: Row[] = [
  { label: "Subject", get: (d) => d.current.subject ?? "–" }, { label: "Opening approach", get: (d) => first(d.current.body) }, { label: "Strategy", get: (d) => (d.current.strategy ?? "–").replace(/_/g, " ") }, { label: "Discovery objective", get: (d) => d.current.discoveryObjective ?? "–" },
  { label: "Question", get: (d) => d.current.primaryQuestion ?? "–" }, { label: "Length", get: (d) => `${d.current.wordCount} words` }, { label: "Recipient effort", get: (d) => `${(d.current.body.match(/\?/g) ?? []).length} question(s)` },
  { label: "Personalisation depth", get: (d) => (d.current.evaluation?.personalisation.limitedEvidence ? "limited evidence" : d.current.evaluation?.personalisation.substitutionPassed ? "evidence-specific" : "generic") },
  { label: "Evidence support", get: (d) => { const m = d.current.evaluation?.mappings ?? []; const f = m.filter((x) => ["company_fact", "recipient_fact"].includes(x.type)); return f.length ? `${f.filter((x) => x.status === "supported").length}/${f.length} claims supported, ${f.filter((x) => x.status === "needs_review").length} to review` : "no factual claims"; } },
  { label: "Tone flags", get: (d) => `${d.current.evaluation?.softWarnings.filter((s) => ["generic_phrase", "sales_language", "generic_compliment"].includes(s.id)).length ?? 0} flag(s)` },
  { label: "Quality (internal)", get: (d) => `${d.current.score ?? "–"}/100${d.current.blocking ? " · BLOCKED" : ""}` },
];

/** Side-by-side comparison. Selection is always a human choice – the score is shown but never auto-selects. Composed results become NEW versions that are re-checked. */
export function Compare({ drafts, targetId, onDone }: { drafts: DraftView[]; targetId: string; onDone: () => void }) {
  const act = useAction(); const [picked, setPicked] = useState<string[]>(() => drafts.slice(0, 3).map((d) => d.id)); const [msg, setMsg] = useState<string | null>(null);
  const cols = drafts.filter((d) => picked.includes(d.id)); const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 3 ? p : [...p, id]));
  const differs = (r: Row) => new Set(cols.map((c) => r.get(c))).size > 1; const target = drafts.find((d) => d.id === targetId);
  return (
    <div className="space-y-3" data-testid="compare">
      <div className="flex flex-wrap items-center gap-2 text-xs"><span className="text-muted">Compare up to 3:</span>{drafts.map((d) => <label key={d.id} className="flex items-center gap-1"><input type="checkbox" checked={picked.includes(d.id)} onChange={() => toggle(d.id)} />{d.kind === "email" ? `Email ${d.slot}` : d.kind}</label>)}</div>
      <p className="text-[11px] text-muted">Highlighted rows differ between variations. The score is one input, not a verdict – choose with your own judgement. Composing into “{target ? (target.kind === "email" ? `Email ${target.slot}` : target.kind) : "the selected draft"}” creates a new version that is re-checked before it can be approved.</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[560px] border-collapse text-xs">
        <thead><tr><th className="w-32 p-1.5 text-left font-medium text-muted"> </th>{cols.map((c) => <th key={c.id} className="p-1.5 text-left align-top"><div className="font-medium">{c.kind === "email" ? `Email ${c.slot}` : c.kind}{c.isRecommended && " ★"}{c.preferred && " ✓"}</div><div className="mt-0.5 flex flex-wrap gap-1"><DraftStatusBadge status={c.status} />{c.simulated && <Badge tone="warning">Simulated</Badge>}</div></th>)}</tr></thead>
        <tbody>{ROWS.map((r) => <tr key={r.label} className={cn("border-t border-border", differs(r) && "bg-primary-soft/40")}><th scope="row" className="p-1.5 text-left align-top font-medium text-muted">{r.label}</th>{cols.map((c) => <td key={c.id} className="p-1.5 align-top">{r.get(c)}</td>)}</tr>)}</tbody>
      </table></div>
      <div className="grid gap-2 md:grid-cols-3">{cols.map((c) => (
        <div key={c.id} className="space-y-1.5 rounded-md border border-border p-2 text-xs">
          <div className="flex flex-wrap gap-1.5"><Button size="sm" variant={c.preferred ? "primary" : "secondary"} disabled={act.pending || c.preferred} onClick={() => void act.run(() => setPreferredAction(c.id), { onOk: () => setMsg("Preferred variation saved.") })}>{c.preferred ? "Preferred ✓" : "Prefer this"}</Button>
            {c.id !== targetId && <><Button size="sm" disabled={act.pending || !c.current.subject} onClick={() => void act.run(() => composeAction(targetId, { subjectFromDraftId: c.id }), { onOk: (r) => { setMsg(`Subject copied into the selected draft as a new version (score ${r.score}); re-check before approving.`); onDone(); } })}>Use subject</Button><Button size="sm" disabled={act.pending} onClick={() => void act.run(() => composeAction(targetId, { bodyFromDraftId: c.id }), { onOk: (r) => { setMsg(`Body copied as a new version (score ${r.score}).`); onDone(); } })}>Use body</Button></>}</div>
          {c.id !== targetId && <ul className="space-y-1">{paras(c.current.body).map((p, i) => <li key={i} className="flex items-start justify-between gap-1.5 border-t border-border pt-1"><span className="line-clamp-2">{p}</span>{i > 0 && i < paras(c.current.body).length - 2 && <button className="shrink-0 cursor-pointer text-primary underline" onClick={() => void act.run(() => composeAction(targetId, { paragraph: { fromDraftId: c.id, fromIndex: i, toIndex: Math.min(i, Math.max(1, paras(target?.current.body ?? "").length - 3)) } }), { onOk: (r) => { setMsg(`Paragraph copied as a new version (score ${r.score}).`); onDone(); } })}>use</button>}</li>)}</ul>}
        </div>))}</div>
      <ErrorNote error={act.error} />{msg && <p role="status" className="rounded-md bg-primary-soft px-2.5 py-1.5 text-xs">{msg}</p>}
    </div>
  );
}
