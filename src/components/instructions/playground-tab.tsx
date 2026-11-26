"use client";
import { useState } from "react";
import { FlaskConical, Loader2 } from "lucide-react";
import { Badge, Button, Card, Label, Textarea } from "@/components/ui/primitives";
import type { ResolutionContext } from "@/lib/instructions/types";
import { runPlaygroundAction, type PlaygroundResponse } from "@/app/instructions/actions";
import { ContextPicker } from "./context-picker";

export function PlaygroundTab({ hasPublished, flush }: { hasPublished: boolean; flush: () => Promise<boolean> }) {
  const [ctx, setCtx] = useState<ResolutionContext>({ scopes: ["email"] });
  const [source, setSource] = useState<"draft" | "published">("draft");
  const [task, setTask] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<PlaygroundResponse | null>(null);
  const run = async () => {
    setBusy(true); await flush();
    setRes(await runPlaygroundAction({ source, scopes: ctx.scopes, campaignId: ctx.campaignId, prospectId: ctx.prospectId, task }));
    setBusy(false);
  };
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-4">
        <p className="text-[13px] text-muted">Test how your instructions compile and flow through the AI layer. Phase 1 uses the <b>mock provider</b>: it makes no network calls and does not write real copy, but proves which instructions reach the model.</p>
        <Card className="space-y-4 p-4">
          <div>
            <Label>Instruction source</Label>
            <div className="flex gap-1.5">
              {(["draft", "published"] as const).map((s) => (
                <button key={s} type="button" aria-pressed={source === s} disabled={s === "published" && !hasPublished} onClick={() => setSource(s)}
                  className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50 ${source === s ? "border-primary bg-primary-soft text-primary" : "border-border-strong hover:bg-subtle"}`}>{s === "draft" ? "Current draft" : "Latest published"}</button>
              ))}
            </div>
          </div>
          <ContextPicker value={ctx} onChange={setCtx} />
          <div><Label htmlFor="pg-task">Test task</Label><Textarea id="pg-task" rows={4} value={task} onChange={(e) => setTask(e.target.value)} maxLength={2000} placeholder="Describe a task, e.g. “Draft a first email to a prospect”. Do not paste real personal data." /></div>
          <Button variant="primary" disabled={busy || !task.trim()} onClick={run}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FlaskConical className="h-3.5 w-3.5" />}Run test</Button>
        </Card>
      </div>
      <div>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Result</h3>
        {!res ? <Card className="p-6 text-center text-[13px] text-muted">Run a test to see the output.</Card> : !res.ok ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">{res.message}</p> : (
          <Card className="space-y-3 p-4 text-[13px]">
            <div className="flex flex-wrap gap-1.5"><Badge tone={res.simulated ? "warning" : "success"}>{res.simulated ? "Simulated" : "Live"} · {res.provider}</Badge><Badge tone="outline">{res.source === "published" ? `Published v${res.versionNumber}` : "Draft"}</Badge><Badge tone="outline">hash {res.contentHash}</Badge>{res.blocking && <Badge tone="danger">Blocking conflicts</Badge>}</div>
            <p>{res.output.summary}</p>
            <div><div className="mb-1 text-xs font-medium">Instructions that influenced this ({res.included})</div>{res.output.influencedBy.length ? <div className="flex flex-wrap gap-1">{res.output.influencedBy.map((id) => <code key={id} className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px]">{id}</code>)}</div> : <p className="text-xs text-muted">None – only system rules and structured fields.</p>}</div>
            <p className="text-xs text-muted">Tokens in/out: {res.usage.inputTokens}/{res.usage.outputTokens} · cost {res.usage.costUsd === null ? "unknown (no pricing configured)" : `$${res.usage.costUsd.toFixed(4)}`}</p>
          </Card>
        )}
      </div>
    </div>
  );
}
