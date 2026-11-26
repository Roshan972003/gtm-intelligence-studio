"use client";
import { useEffect, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { Badge, Button, Input } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { applyProposalAction, copilotAskAction, copilotHistoryAction, dismissProposalAction } from "@/app/actions/outreach";
import { formatDate } from "@/lib/utils";
import type { CopilotMsg } from "./types";

const PROMPTS = ["Why did you choose this approach?", "What makes this email personalised?", "Is this observation actually supported?", "What can we remove to make it shorter?", "Can we make it less sales-oriented?", "What other angle could we use?"];

/** Prospect-specific writing copilot. Suggestions, PROPOSED changes and APPLIED changes are visibly different; nothing changes without an explicit Apply. */
export function CopilotPanel({ prospectId, draftId, onApplied }: { prospectId: string; draftId: string | null; onApplied: () => void }) {
  const a = useAction(); const [msgs, setMsgs] = useState<CopilotMsg[]>([]); const [q, setQ] = useState("");
  const [tick, setTick] = useState(0); const load = () => setTick((t) => t + 1);
  useEffect(() => { let on = true; void copilotHistoryAction(prospectId).then((r) => { if (on && r.ok) setMsgs(r.data); }); return () => { on = false; }; }, [prospectId, tick]);
  const ask = (text: string) => { const t = text.trim(); if (!t) return; void a.run(() => copilotAskAction({ prospectId, draftId, question: t }), { refresh: false, onOk: () => { setQ(""); load(); } }); };
  return (
    <div className="space-y-3" data-testid="copilot-panel">
      <p className="text-[11px] text-muted">Writing copilot for <b>this prospect only</b>. It sees this prospect’s eligible evidence, the selected draft and the applicable instructions. It never edits drafts, evidence or instructions by itself.</p>
      <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1" aria-live="polite">
        {!msgs.length && <p className="rounded-md border border-dashed border-border-strong p-4 text-center text-xs text-muted">No conversation yet. Try one of the questions below.</p>}
        {msgs.map((m) => (
          <div key={m.id} className={m.role === "user" ? "ml-6 rounded-md bg-primary-soft p-2 text-xs" : "mr-6 rounded-md border border-border p-2 text-xs"}>
            <div className="mb-0.5 flex items-center gap-1.5 text-[11px] text-muted"><b>{m.role === "user" ? "You" : "Copilot"}</b>{m.simulated && <Badge tone="warning">Simulated</Badge>}<span>{formatDate(m.createdAt)}</span>{m.role === "assistant" && <Badge tone="outline">suggestion</Badge>}</div>
            <p className="whitespace-pre-wrap">{m.content}</p>
            {m.proposal && (
              <div className="mt-2 space-y-1.5 rounded-md border border-warning/50 bg-warning-soft/40 p-2">
                <div className="flex flex-wrap items-center gap-1.5"><Badge tone={m.proposalStatus === "applied" ? "success" : m.proposalStatus === "dismissed" ? "neutral" : "warning"}>{m.proposalStatus === "applied" ? "Applied as a new version" : m.proposalStatus === "dismissed" ? "Dismissed" : "Proposed change – not applied"}</Badge><span className="text-[11px] text-muted">checks: score {m.proposal.check.score}{m.proposal.check.blocking ? " · FAILS hard checks" : ""} · {m.proposal.check.warnings} warning(s)</span></div>
                {m.proposal.subject && <p className="font-medium">Subject: {m.proposal.subject}</p>}<p className="whitespace-pre-wrap">{m.proposal.body}</p>
                {m.proposal.check.blocking && <p className="text-danger">Cannot be applied: {m.proposal.check.hardFailures[0]}</p>}
                {m.proposalStatus === "proposed" && <div className="flex gap-2"><Button size="sm" variant="primary" disabled={a.pending || m.proposal.check.blocking} onClick={() => void a.run(() => applyProposalAction(m.id), { onOk: () => { load(); onApplied(); } })}>Apply revision</Button><Button size="sm" onClick={() => void a.run(() => dismissProposalAction(m.id), { onOk: () => load() })}>Dismiss</Button></div>}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-1">{PROMPTS.map((p) => <button key={p} disabled={a.pending} onClick={() => ask(p)} className="cursor-pointer rounded-full border border-border-strong px-2 py-0.5 text-[11px] hover:bg-subtle disabled:opacity-50">{p}</button>)}</div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(q); }}><Input aria-label="Ask the writing copilot" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about this draft, or request a rewrite…" /><Button type="submit" size="sm" variant="primary" disabled={a.pending || !q.trim()}>{a.pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Ask</Button></form>
      <ErrorNote error={a.error} />
    </div>
  );
}
