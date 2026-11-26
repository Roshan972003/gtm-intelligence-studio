"use client";
import { useState } from "react";
import { History, RotateCcw } from "lucide-react";
import { Badge, Button, Card, EmptyState } from "@/components/ui/primitives";
import { diffSnapshots } from "@/lib/instructions/state";
import { FIELD_BY_KEY } from "@/lib/instructions/fields";
import type { InstructionSnapshot, InstructionVersion } from "@/lib/instructions/types";
import { formatDate } from "@/lib/utils";

export function VersionsTab({ versions, draft, dirty, onRestore }: { versions: InstructionVersion[]; draft: InstructionSnapshot; dirty: boolean; onRestore: (id: string) => Promise<void> }) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (!versions.length) return <EmptyState icon={<History className="h-5 w-5" />} title="Nothing published yet">Your draft autosaves continuously. Publish to freeze a numbered version that generated messages can reference. Every version stays available to restore.</EmptyState>;
  const list = [...versions].reverse();
  return (
    <div className="space-y-3">
      <Card className="flex items-center justify-between px-4 py-3 text-[13px]"><span className="font-medium">Current draft</span><Badge tone={dirty ? "warning" : "success"}>{dirty ? "Differs from latest published" : "Matches latest published"}</Badge></Card>
      <ul className="space-y-2">
        {list.map((v) => {
          const prev = versions.find((x) => x.number === v.number - 1);
          const d = diffSnapshots(prev?.snapshot ?? { fields: {}, blocks: [] }, v.snapshot);
          const vsDraft = diffSnapshots(v.snapshot, draft);
          return (
            <li key={v.id}>
              <Card className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="primary">v{v.number}</Badge><span className="text-[13px]">{formatDate(v.publishedAt)}</span><code className="font-mono text-[11px] text-muted">{v.contentHash}</code>
                  <div className="ml-auto flex gap-1.5">
                    <Button size="sm" onClick={() => setOpen(open === v.id ? null : v.id)}>{open === v.id ? "Hide changes" : "Changes"}</Button>
                    {confirm === v.id ? <><Button size="sm" variant="primary" onClick={async () => { await onRestore(v.id); setConfirm(null); }}>Replace draft with v{v.number}</Button><Button size="sm" onClick={() => setConfirm(null)}>Cancel</Button></> : <Button size="sm" onClick={() => setConfirm(v.id)}><RotateCcw className="h-3.5 w-3.5" />Restore to draft</Button>}
                  </div>
                </div>
                {v.note && <p className="mt-1.5 text-[13px] text-muted">“{v.note}”</p>}
                <p className="mt-1.5 text-xs text-muted">{d.fieldsChanged.length} field(s) · +{d.added.length} / ~{d.modified.length} / −{d.removed.length} blocks vs {prev ? `v${prev.number}` : "empty"} · {v.snapshot.blocks.length} block(s) total</p>
                {confirm === v.id && <p className="mt-1.5 text-xs text-warning">This overwrites the current draft ({vsDraft.fieldsChanged.length} field and {vsDraft.added.length + vsDraft.modified.length + vsDraft.removed.length} block differences). Published versions are never altered — publish first if you want to keep the draft.</p>}
                {open === v.id && (
                  <div className="mt-2 space-y-1 rounded-md bg-subtle p-2.5 text-xs">
                    {d.fieldsChanged.map((k) => <div key={k}>Field changed: <b>{FIELD_BY_KEY[k]?.label ?? k}</b></div>)}
                    {d.added.map((b) => <div key={b.id} className="text-success">+ {b.title || "Untitled"}</div>)}
                    {d.modified.map((b) => <div key={b.id} className="text-warning">~ {b.title || "Untitled"}</div>)}
                    {d.removed.map((b) => <div key={b.id} className="text-danger">− {b.title || "Untitled"}</div>)}
                    {!d.fieldsChanged.length && !d.added.length && !d.modified.length && !d.removed.length && <div className="text-muted">No changes.</div>}
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
