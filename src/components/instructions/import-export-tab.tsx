"use client";
import { useRef, useState } from "react";
import { Download, FileUp } from "lucide-react";
import { Badge, Button, Card, Label, Textarea } from "@/components/ui/primitives";
import { exportJson, exportMarkdown, newBlock, parseExportJson, parsePlainText, sanitiseImportedBlocks } from "@/lib/instructions/io";
import { SCOPE_LABELS, type InstructionBlock, type InstructionSnapshot } from "@/lib/instructions/types";
import type { Update } from "./studio";

function download(name: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

export function ImportExportTab({ draft, update }: { draft: InstructionSnapshot; update: Update }) {
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<InstructionBlock[] | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [replaceOk, setReplaceOk] = useState<InstructionSnapshot | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const stamp = new Date().toISOString().slice(0, 10);

  const importJson = async (raw: string) => {
    const r = parseExportJson(raw);
    if (!r.ok) return setMsg({ ok: false, text: `Import failed: ${r.error}` });
    setReplaceOk(r.snapshot); setMsg({ ok: true, text: `Valid export: ${r.snapshot.blocks.length} block(s), ${Object.values(r.snapshot.fields).filter(Boolean).length} filled field(s). Choose merge or replace.` });
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="space-y-3">
        <h3 className="text-sm font-medium">Import from plain text</h3>
        <p className="text-[13px] text-muted">Paste notes, a style guide or a list. Headings (<code className="font-mono text-xs"># Title</code>), bullets, and <code className="font-mono text-xs">Title: text</code> lines become blocks. Lines containing must/always/never/mandatory are marked mandatory. Imported blocks go to the <b>draft</b> only and are not published.</p>
        <div><Label htmlFor="imp">Text</Label><Textarea id="imp" rows={9} value={text} onChange={(e) => { setText(e.target.value); setParsed(null); }} placeholder={"# Keep it short\nAlways keep emails under 120 words.\n\n- Never use exclamation marks"} /></div>
        <div className="flex gap-2"><Button disabled={!text.trim()} onClick={() => setParsed(parsePlainText(text))}>Preview parse</Button></div>
        {parsed && (
          <Card className="divide-y divide-border">
            {parsed.length === 0 && <p className="p-3 text-[13px] text-muted">Nothing could be parsed.</p>}
            {parsed.map((b) => <div key={b.id} className="px-3 py-2 text-[13px]"><div className="flex items-center gap-1.5"><span className="font-medium">{b.title}</span><Badge tone={b.classification === "mandatory" ? "primary" : "neutral"}>{b.classification}</Badge><Badge tone="outline">{SCOPE_LABELS[b.scope]}</Badge></div><p className="line-clamp-2 text-xs text-muted">{b.description}</p></div>)}
            {parsed.length > 0 && <div className="p-3"><Button variant="primary" onClick={() => { update((d) => ({ ...d, blocks: [...d.blocks, ...parsed.map((b) => newBlock(b))] })); setMsg({ ok: true, text: `Added ${parsed.length} block(s) to the draft.` }); setParsed(null); setText(""); }}>Add {parsed.length} block(s) to draft</Button></div>}
          </Card>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-medium">Export</h3>
        <p className="text-[13px] text-muted">Exports the current <b>draft</b>. JSON round-trips losslessly; Markdown is for reading or sharing.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => download(`master-instructions-${stamp}.json`, exportJson(draft), "application/json")}><Download className="h-3.5 w-3.5" />JSON</Button>
          <Button onClick={() => download(`master-instructions-${stamp}.md`, exportMarkdown(draft), "text/markdown")}><Download className="h-3.5 w-3.5" />Markdown</Button>
        </div>
        <h3 className="pt-3 text-sm font-medium">Import JSON export</h3>
        <input ref={file} type="file" accept="application/json,.json" className="sr-only" aria-label="Choose JSON file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) await importJson(await f.text()); e.target.value = ""; }} />
        <Button onClick={() => file.current?.click()}><FileUp className="h-3.5 w-3.5" />Choose file…</Button>
        {replaceOk && (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => { update((d) => ({ fields: { ...replaceOk.fields, ...Object.fromEntries(Object.entries(d.fields).filter(([, v]) => v.trim())) }, blocks: [...d.blocks, ...sanitiseImportedBlocks(replaceOk.blocks)] })); setMsg({ ok: true, text: "Merged into draft (your filled fields were kept)." }); setReplaceOk(null); }}>Merge into draft</Button>
            <Button variant="danger-ghost" onClick={() => { update(() => ({ fields: replaceOk.fields, blocks: replaceOk.blocks })); setMsg({ ok: true, text: "Draft replaced. Published versions are untouched; restore one to undo." }); setReplaceOk(null); }}>Replace draft</Button>
          </div>
        )}
        {msg && <p role="status" className={`text-[13px] ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p>}
      </section>
    </div>
  );
}
