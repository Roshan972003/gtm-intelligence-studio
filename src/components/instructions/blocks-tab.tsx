"use client";
import { useMemo, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, Plus, ScrollText, Sparkles, Trash2 } from "lucide-react";
import { Badge, Button, EmptyState, Input, Label, Select, Switch, Textarea } from "@/components/ui/primitives";
import { CATEGORIES, CATEGORY_LABELS, SCOPES, SCOPE_LABELS, type Category, type InstructionBlock, type InstructionSnapshot, type Scope } from "@/lib/instructions/types";
import { duplicateBlock, moveBlock, newBlock } from "@/lib/instructions/io";
import { detectConflicts } from "@/lib/instructions/conflicts";
import { formatDate } from "@/lib/utils";
import { loadSamplesAction } from "@/app/instructions/actions";
import type { InstructionState } from "@/lib/instructions/types";
import type { Update } from "./studio";

export function BlocksTab({ draft, update, onSamples }: { draft: InstructionSnapshot; update: Update; onSamples: (s: InstructionState) => void }) {
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<"" | Scope>("");
  const [cat, setCat] = useState<"" | Category>("");
  const [state, setState] = useState<"" | "enabled" | "disabled" | "mandatory">("");
  const [open, setOpen] = useState<string | null>(null);
  const conflicts = useMemo(() => detectConflicts(draft), [draft]);
  const filtered = !!(q || scope || cat || state);
  const shown = draft.blocks.filter((b) =>
    (!q || `${b.title} ${b.description}`.toLowerCase().includes(q.toLowerCase())) && (!scope || b.scope === scope) && (!cat || b.category === cat) &&
    (!state || (state === "enabled" ? b.enabled : state === "disabled" ? !b.enabled : b.classification === "mandatory")));
  const patch = (id: string, p: Partial<InstructionBlock>) => update((d) => ({ ...d, blocks: d.blocks.map((b) => (b.id === id ? { ...b, ...p } : b)) }));
  const add = () => { const b = newBlock(); update((d) => ({ ...d, blocks: [...d.blocks, b] })); setOpen(b.id); };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-48" placeholder="Filter blocks…" aria-label="Filter blocks" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="w-40" aria-label="Filter by scope" value={scope} onChange={(e) => setScope(e.target.value as Scope | "")}><option value="">All scopes</option>{SCOPES.map((s) => <option key={s} value={s}>{SCOPE_LABELS[s]}</option>)}</Select>
        <Select className="w-44" aria-label="Filter by category" value={cat} onChange={(e) => setCat(e.target.value as Category | "")}><option value="">All categories</option>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</Select>
        <Select className="w-36" aria-label="Filter by status" value={state} onChange={(e) => setState(e.target.value as typeof state)}><option value="">Any status</option><option value="enabled">Enabled</option><option value="disabled">Disabled</option><option value="mandatory">Mandatory</option></Select>
        <div className="ml-auto flex gap-2">
          {draft.blocks.length === 0 && <Button onClick={async () => { const r = await loadSamplesAction(); if (r.ok) onSamples(r.state); }}><Sparkles className="h-3.5 w-3.5" />Load sample blocks</Button>}
          <Button variant="primary" onClick={add}><Plus className="h-3.5 w-3.5" />Add instruction</Button>
        </div>
      </div>

      {draft.blocks.length === 0 ? (
        <EmptyState icon={<ScrollText className="h-5 w-5" />} title="No custom instructions yet" action={<Button variant="primary" onClick={add}><Plus className="h-3.5 w-3.5" />Add your first instruction</Button>}>
          Each block has a scope, priority and a mandatory/preferred flag. Samples are generic writing-hygiene rules, loaded <b>disabled</b> and marked as synthetic.
        </EmptyState>
      ) : shown.length === 0 ? <p className="py-8 text-center text-[13px] text-muted">No blocks match these filters.</p> : (
        <ul className="space-y-2">
          {shown.map((b) => {
            const idx = draft.blocks.indexOf(b);
            const cs = conflicts.filter((c) => c.blockIds.includes(b.id));
            return (
              <li key={b.id} className="rounded-lg border border-border bg-surface">
                <div className="flex items-center gap-2 px-3 py-2">
                  <button className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left" aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? null : b.id)}>
                    {open === b.id ? <ChevronDown className="h-4 w-4 shrink-0 text-muted" /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted" />}
                    <span className={`truncate text-[13px] font-medium ${b.enabled ? "" : "text-muted line-through"}`}>{b.title || "Untitled instruction"}</span>
                    <span className="hidden items-center gap-1 sm:flex">
                      <Badge tone={b.classification === "mandatory" ? "primary" : "neutral"}>{b.classification}</Badge>
                      <Badge tone="outline">{SCOPE_LABELS[b.scope]}</Badge><Badge tone="outline">P{b.priority}</Badge>
                      {b.sample && <Badge tone="warning">Sample</Badge>}
                      {cs.length > 0 && <Badge tone={cs.some((c) => c.severity === "blocking") ? "danger" : "warning"}><AlertTriangle className="h-3 w-3" />{cs.length}</Badge>}
                    </span>
                  </button>
                  <Button variant="ghost" size="icon" aria-label="Move up" disabled={filtered || idx === 0} title={filtered ? "Clear filters to reorder" : "Move up"} onClick={() => update((d) => ({ ...d, blocks: moveBlock(d.blocks, idx, idx - 1) }))}><ArrowUp className="h-3.5 w-3.5" /></Button>
                  <Button variant="ghost" size="icon" aria-label="Move down" disabled={filtered || idx === draft.blocks.length - 1} title={filtered ? "Clear filters to reorder" : "Move down"} onClick={() => update((d) => ({ ...d, blocks: moveBlock(d.blocks, idx, idx + 1) }))}><ArrowDown className="h-3.5 w-3.5" /></Button>
                  <Switch checked={b.enabled} onCheckedChange={(v) => patch(b.id, { enabled: v })} aria-label={`${b.enabled ? "Disable" : "Enable"} ${b.title || "instruction"}`} />
                </div>
                {open === b.id && <Editor b={b} patch={(p) => patch(b.id, p)} conflicts={cs.map((c) => c.message)}
                  onDuplicate={() => { const c = duplicateBlock(b); update((d) => { const i = d.blocks.findIndex((x) => x.id === b.id); const n = d.blocks.slice(); n.splice(i + 1, 0, c); return { ...d, blocks: n }; }); setOpen(c.id); }}
                  onDelete={() => { update((d) => ({ ...d, blocks: d.blocks.filter((x) => x.id !== b.id) })); setOpen(null); }} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Editor({ b, patch, onDuplicate, onDelete, conflicts }: { b: InstructionBlock; patch: (p: Partial<InstructionBlock>) => void; onDuplicate: () => void; onDelete: () => void; conflicts: string[] }) {
  const [confirm, setConfirm] = useState(false);
  const id = (k: string) => `${b.id}-${k}`;
  return (
    <div className="space-y-3 border-t border-border px-4 py-3">
      {conflicts.map((c) => <p key={c} className="flex gap-1.5 rounded bg-warning-soft px-2 py-1.5 text-xs text-warning"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{c}</p>)}
      <div><Label htmlFor={id("t")}>Title</Label><Input id={id("t")} value={b.title} maxLength={200} onChange={(e) => patch({ title: e.target.value })} placeholder="Short name for this instruction" /></div>
      <div><Label htmlFor={id("d")}>Instruction</Label><Textarea id={id("d")} rows={4} value={b.description} maxLength={8000} onChange={(e) => patch({ description: e.target.value })} placeholder="Write it as a clear, testable rule. e.g. “Never …” or “Always …”." /></div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div><Label htmlFor={id("c")}>Category</Label><Select id={id("c")} value={b.category} onChange={(e) => patch({ category: e.target.value as Category })}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</Select></div>
        <div><Label htmlFor={id("s")}>Scope</Label><Select id={id("s")} value={b.scope} onChange={(e) => patch({ scope: e.target.value as Scope })}>{SCOPES.map((s) => <option key={s} value={s}>{SCOPE_LABELS[s]}</option>)}</Select></div>
        <div><Label htmlFor={id("p")}>Priority</Label><Select id={id("p")} value={b.priority} onChange={(e) => patch({ priority: Number(e.target.value) })}>{[5, 4, 3, 2, 1].map((p) => <option key={p} value={p}>{p}{p === 5 ? " – highest" : p === 1 ? " – lowest" : ""}</option>)}</Select></div>
        <div><Label htmlFor={id("k")}>Classification</Label><Select id={id("k")} value={b.classification} onChange={(e) => patch({ classification: e.target.value as InstructionBlock["classification"] })}><option value="preferred">Preferred</option><option value="mandatory">Mandatory</option></Select></div>
      </div>
      {(b.scope === "campaign" || b.scope === "prospect") && (
        <div className="max-w-sm"><Label htmlFor={id("x")}>{b.scope === "campaign" ? "Campaign" : "Prospect"} identifier</Label><Input id={id("x")} value={b.scopeTarget ?? ""} onChange={(e) => patch({ scopeTarget: e.target.value })} placeholder="Applies only when this id is in context" /><p className="mt-1 text-[11px] text-muted">Campaigns and prospects arrive in Phase 2; until then this is a free-text key.</p></div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-muted">Created {formatDate(b.createdAt)} · Modified {formatDate(b.updatedAt)} · <code className="font-mono">{b.id}</code></span>
        <div className="flex gap-1.5">
          <Button size="sm" onClick={onDuplicate}><Copy className="h-3.5 w-3.5" />Duplicate</Button>
          {confirm ? <><Button size="sm" variant="danger" onClick={onDelete}>Confirm delete</Button><Button size="sm" onClick={() => setConfirm(false)}>Cancel</Button></> : <Button size="sm" variant="danger-ghost" onClick={() => setConfirm(true)}><Trash2 className="h-3.5 w-3.5" />Delete</Button>}
        </div>
      </div>
    </div>
  );
}
