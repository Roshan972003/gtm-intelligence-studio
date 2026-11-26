"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, GitMerge } from "lucide-react";
import { Badge, Button, Card, Dialog, DialogContent, EmptyState } from "@/components/ui/primitives";
import { dismissDuplicateAction, mergeAction, previewMergeAction } from "@/app/actions/crm";
import { ErrorNote, useAction } from "./use-action";
import type { DupPair } from "@/server/services/duplicates";

type MergeState = { pair: DupPair; survivor: "a" | "b"; conflicts: { key: string; survivor: string | null; absorbed: string | null }[]; choices: Record<string, "survivor" | "absorbed"> };

export function DuplicatesReview({ type, pairs }: { type: "company" | "prospect"; pairs: DupPair[] }) {
  const router = useRouter(); const { run, error } = useAction();
  const [merge, setMerge] = useState<MergeState | null>(null);
  const base = type === "company" ? "/companies" : "/prospects";
  const openMerge = async (pair: DupPair, survivor: "a" | "b") => {
    const s = survivor === "a" ? pair.a : pair.b; const a = survivor === "a" ? pair.b : pair.a;
    const r = await previewMergeAction(type, s.id, a.id);
    if (r.ok) setMerge({ pair, survivor, conflicts: r.data.conflicts, choices: {} });
  };
  const sid = merge && (merge.survivor === "a" ? merge.pair.a : merge.pair.b); const aid = merge && (merge.survivor === "a" ? merge.pair.b : merge.pair.a);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-semibold tracking-tight">Potential duplicates</h2><p className="max-w-2xl text-[13px] text-muted">Review candidates only. Similar names are signals, not proof: nothing is merged unless you choose to. A merge keeps all notes, memberships, history and suppression, and archives the absorbed record (it is not deleted).</p></div>
        <div className="inline-flex rounded-md border border-border-strong p-0.5 text-xs">{(["company", "prospect"] as const).map((t) => <Link key={t} href={`/duplicates?type=${t}`} className={`rounded px-3 py-1 ${type === t ? "bg-subtle font-medium" : "text-muted"}`}>{t === "company" ? "Companies" : "Prospects"}</Link>)}</div></div>
      {pairs.length === 0 ? <EmptyState icon={<Copy className="h-5 w-5" />} title="No potential duplicates found">Definitive duplicates (same domain, email or LinkedIn) are blocked at creation, so only fuzzy candidates appear here.</EmptyState> : (
        <div className="space-y-2">{pairs.map((p) => (
          <Card key={`${p.a.id}-${p.b.id}`} className="flex flex-wrap items-center gap-3 p-3">
            <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">{[p.a, p.b].map((x) => <div key={x.id} className="min-w-0"><Link href={`${base}/${x.id}`} className="font-medium hover:underline">{x.name}</Link><div className="truncate text-xs text-muted">{x.sub ?? "–"}</div></div>)}</div>
            <div className="flex flex-wrap items-center gap-1.5"><Badge tone="warning">{Math.round(p.score * 100)}% similar</Badge>{p.reasons.map((r) => <Badge key={r} tone="outline">{r}</Badge>)}</div>
            <div className="flex gap-1.5"><Button size="sm" onClick={() => void openMerge(p, "a")}><GitMerge className="h-3.5 w-3.5" />Merge into left…</Button><Button size="sm" onClick={() => void openMerge(p, "b")}>Merge into right…</Button><Button size="sm" variant="ghost" onClick={() => void run(() => dismissDuplicateAction(type, p.a.id, p.b.id))}>Not duplicates</Button></div>
          </Card>))}</div>)}
      <ErrorNote error={error} />
      <Dialog open={!!merge} onOpenChange={(o) => !o && setMerge(null)}>
        <DialogContent title="Merge records" description="Review each conflicting field. Nothing is deleted; the absorbed record is archived and linked." className="top-[8vh] max-h-[84vh] max-w-lg overflow-y-auto">
          {merge && sid && aid && <MergeBody merge={merge} setMerge={setMerge} onConfirm={() => run(() => mergeAction(type, sid.id, aid.id, merge.choices), { onOk: () => { setMerge(null); router.refresh(); } })} survivorName={sid.name} absorbedName={aid.name} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
function MergeBody({ merge, setMerge, onConfirm, survivorName, absorbedName }: { merge: MergeState; setMerge: (m: MergeState | null) => void; onConfirm: () => Promise<unknown>; survivorName: string; absorbedName: string }) {
  const { error, pending } = useAction(); const open = merge.conflicts.filter((c) => !merge.choices[c.key]);
  return (
    <div className="space-y-3 text-[13px]">
      <p>Keep <b>{survivorName}</b>; absorb <b>{absorbedName}</b>. Empty fields are filled from the absorbed record; notes are combined; tags and memberships are unioned.</p>
      {merge.conflicts.length === 0 ? <p className="text-muted">No conflicting fields.</p> : merge.conflicts.map((c) => (
        <fieldset key={c.key} className="rounded-md border border-border p-2.5"><legend className="px-1 text-xs font-medium">{c.key}</legend>
          {(["survivor", "absorbed"] as const).map((w) => <label key={w} className="flex cursor-pointer items-start gap-2 py-0.5"><input type="radio" name={c.key} checked={merge.choices[c.key] === w} onChange={() => setMerge({ ...merge, choices: { ...merge.choices, [c.key]: w } })} /><span><span className="text-xs text-muted">{w === "survivor" ? "Keep" : "Take from absorbed"}:</span> {w === "survivor" ? c.survivor : c.absorbed}</span></label>)}
        </fieldset>))}
      <ErrorNote error={error} />
      <div className="flex gap-2"><Button variant="primary" disabled={open.length > 0 || pending} onClick={() => void onConfirm()}>Merge records</Button><Button onClick={() => setMerge(null)}>Cancel</Button>{open.length > 0 && <span className="self-center text-xs text-muted">Resolve {open.length} conflict(s)</span>}</div>
    </div>
  );
}
