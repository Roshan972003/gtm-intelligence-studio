"use client";
import { useMemo, useState } from "react";
import { AlertTriangle, Check, Copy, ShieldCheck } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { resolveInstructions, type BlockDecision } from "@/lib/instructions/resolve";
import { SCOPE_LABELS, type InstructionSnapshot, type ResolutionContext } from "@/lib/instructions/types";
import { ContextPicker } from "./context-picker";

const STATUS: Record<BlockDecision["status"], { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  included: { label: "Included", tone: "success" }, superseded: { label: "Superseded", tone: "warning" }, excluded_safety: { label: "Excluded · safety", tone: "danger" },
  not_applicable: { label: "Not applicable", tone: "neutral" }, disabled: { label: "Disabled", tone: "neutral" },
};

export function PreviewTab({ draft }: { draft: InstructionSnapshot }) {
  const [ctx, setCtx] = useState<ResolutionContext>({ scopes: ["email"] });
  const [copied, setCopied] = useState(false);
  const r = useMemo(() => resolveInstructions(draft, ctx), [draft, ctx]);
  return (
    <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
      <div className="space-y-4">
        <Card className="p-4"><ContextPicker value={ctx} onChange={setCtx} /></Card>
        <Card className="space-y-2 p-4 text-[13px]">
          <div className="flex items-center gap-1.5 font-medium"><ShieldCheck className="h-4 w-4 text-success" />Resolution order</div>
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted">
            <li><b className="text-foreground">System rules</b> – fixed, always first</li>
            <li><b className="text-foreground">Mandatory</b> beats preferred</li>
            <li><b className="text-foreground">Specificity</b>: prospect › campaign › channel/task › global</li>
            <li><b className="text-foreground">Priority</b> 5 → 1, then your manual order</li>
          </ol>
          <p className="text-xs text-muted">Two mandatory blocks that contradict are never auto-dropped – both stay and are flagged for you.</p>
        </Card>
      </div>
      <div className="min-w-0 space-y-5">
        <section>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Conflicts ({r.conflicts.length})</h3>
          {r.conflicts.length === 0 ? <p className="rounded-md border border-border bg-surface px-3 py-2 text-[13px] text-muted">No conflicts detected for this context. Detection is heuristic (sentence polarity + shared terms) and may miss subtle contradictions.</p> : (
            <ul className="space-y-2">{r.conflicts.map((c) => (
              <li key={c.id} className="rounded-md border border-border bg-surface px-3 py-2 text-[13px]">
                <div className="flex items-center gap-2"><Badge tone={c.severity === "blocking" ? "danger" : "warning"}><AlertTriangle className="h-3 w-3" />{c.severity}</Badge><Badge tone="outline">{c.kind.replace("_", " ")}</Badge></div>
                <p className="mt-1">{c.message}</p><p className="mt-0.5 text-xs text-muted">{c.outcome}</p>
              </li>))}</ul>
          )}
        </section>
        <section>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Blocks &amp; why ({r.decisions.length})</h3>
          {r.decisions.length === 0 ? <p className="text-[13px] text-muted">No custom blocks yet.</p> : (
            <Card className="divide-y divide-border">
              {r.decisions.map((d) => (
                <div key={d.block.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]">
                  <span className="w-5 text-right font-mono text-xs text-muted">{d.rank ?? "–"}</span>
                  <span className="min-w-0 flex-1 truncate">{d.block.title || "Untitled"}</span>
                  <Badge tone="outline">{SCOPE_LABELS[d.block.scope]}</Badge><Badge tone={d.block.classification === "mandatory" ? "primary" : "neutral"}>{d.block.classification}</Badge>
                  <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
                  <span className="basis-full pl-7 text-xs text-muted">{d.reason}</span>
                </div>))}
            </Card>
          )}
        </section>
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted">Effective instructions · <span className="font-mono normal-case">{r.contentHash}</span></h3>
            <Button size="sm" onClick={async () => { await navigator.clipboard.writeText(r.compiledText); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copied ? "Copied" : "Copy"}</Button>
          </div>
          <pre className="max-h-[480px] overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-subtle p-3 font-mono text-xs leading-relaxed" tabIndex={0}>{r.compiledText}</pre>
          <p className="mt-1.5 text-[11px] text-muted">{r.filledFields.length} structured field(s) included · {r.emptyFieldCount} empty (treated as unknown). This is exactly the text the AI would receive as its instructions.</p>
        </section>
      </div>
    </div>
  );
}
