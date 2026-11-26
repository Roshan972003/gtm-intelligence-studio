"use client";
import Link from "next/link";
import { useState } from "react";
import { Archive, Download, ThumbsDown } from "lucide-react";
import { Badge, Button } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { archiveAction, copyAction, rejectAction } from "@/app/actions/outreach";
import { formatDate } from "@/lib/utils";
import { CopyButton, DraftStatusBadge, KIND_LABEL, OUTREACH_STATE_LABEL, SimBadge } from "./bits";
import type { LibraryRow } from "@/server/outreach/queries";

export function LibraryTable({ rows }: { rows: (Omit<LibraryRow, "createdAt" | "updatedAt" | "archivedAt"> & { createdAt: string })[] }) {
  const act = useAction(); const [sel, setSel] = useState<Set<string>>(new Set()); const all = rows.length > 0 && sel.size === rows.length;
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs"><label className="flex items-center gap-1"><input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(rows.map((r) => r.id)))} />Select all</label><span className="text-muted">{sel.size} selected</span>
        <a className={`inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 ${sel.size ? "hover:bg-subtle" : "pointer-events-none opacity-50"}`} href={sel.size ? `/api/outreach/export?ids=${[...sel].join(",")}` : undefined} aria-disabled={!sel.size}><Download className="h-3.5 w-3.5" />Export selected (CSV)</a><span className="text-muted">Exporting is not sending.</span></div>
      <ErrorNote error={act.error} />
      <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[820px] text-[13px]"><thead className="bg-subtle text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="w-8 p-2" /><th className="p-2">Prospect</th><th className="p-2">Message</th><th className="p-2">Status</th><th className="p-2">Score</th><th className="p-2">Created</th><th className="p-2">Actions</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id} className="border-t border-border align-top" data-testid="library-row">
            <td className="p-2"><input type="checkbox" aria-label={`Select draft for ${r.prospectName}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td>
            <td className="p-2"><div className="font-medium">{r.prospectName}</div><div className="text-xs text-muted">{r.companyName}</div></td>
            <td className="max-w-md p-2"><div className="flex flex-wrap items-center gap-1 text-xs"><Badge tone="outline">{KIND_LABEL[r.kind] ?? r.kind}</Badge>{r.conditional && <Badge tone="warning">conditional</Badge>}{r.simulated && <SimBadge />}{r.current.strategy && <span className="text-muted">{r.current.strategy.replace(/_/g, " ")}</span>}{r.current.instructionVersion && <span className="text-muted">· instr. v{r.current.instructionVersion}</span>}</div>{r.current.subject && <div className="font-medium">{r.current.subject}</div>}<div className="line-clamp-2 text-xs text-muted">{r.current.body}</div></td>
            <td className="p-2"><div className="flex flex-col items-start gap-1"><DraftStatusBadge status={r.status} />{r.outreachState !== "none" && <span className="text-[11px] text-muted">{OUTREACH_STATE_LABEL[r.outreachState]}</span>}</div></td>
            <td className="p-2 tabular-nums">{r.current.score ?? "–"}{r.current.blocking && <div className="text-[11px] text-danger">blocked</div>}</td>
            <td className="p-2 text-xs text-muted">{formatDate(r.createdAt)}</td>
            <td className="p-2"><div className="flex flex-wrap gap-1"><Link className="inline-flex h-7 items-center rounded-md border border-border-strong px-2 text-xs hover:bg-subtle" href={`/outreach?prospect=${r.prospectId}&draft=${r.id}`}>Open</Link>
              <CopyButton label="Subject" disabled={!r.current.subject} getText={async () => { const x = await copyAction(r.id, "subject"); return x.ok ? x.data.text : null; }} /><CopyButton label="Body" getText={async () => { const x = await copyAction(r.id, "body"); return x.ok ? x.data.text : null; }} /><CopyButton label="Message" getText={async () => { const x = await copyAction(r.id, "all"); return x.ok ? x.data.text : null; }} />
              <Button size="sm" onClick={() => void act.run(() => rejectAction(r.id, "Rejected from library"))} disabled={r.status === "rejected" || r.status === "archived"}><ThumbsDown className="h-3 w-3" />Reject</Button><Button size="sm" onClick={() => void act.run(() => archiveAction(r.id))} disabled={r.status === "archived"}><Archive className="h-3 w-3" />Archive</Button></div></td>
          </tr>))}
          {!rows.length && <tr><td colSpan={7} className="p-8 text-center text-xs text-muted">No drafts match. Generate some in the Outreach Studio.</td></tr>}</tbody></table></div>
    </div>
  );
}
