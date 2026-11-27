"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Send } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge, Button, Input } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { chatAskAction } from "@/app/actions/discovery";
import { CopyButton } from "@/components/outreach/bits";

type Src = { ref: string; kind: string; text: string; who: string | null; prospectId: string | null };
type Chart = { title: string; data: { label: string; value: number; of?: number }[] };
type Msg = { id: string; role: string; content: string; citations: { sources?: Src[]; simulated?: boolean; sampleSize?: number; chart?: Chart | null } | null };
const PROMPTS = ["What are the most common customer pain points?", "What are customers currently using?", "What prevents customers from adopting AI?", "Which features should we prioritise?", "Who is our strongest potential customer segment?", "What should our MVP look like?", "What problems should our agentic AI marketing tool solve?", "Generate a GTM strategy based on our findings.", "Show the outreach funnel as a chart and tell me where we lose people.", "Which discovery questions are customers answering, and which are they skipping?"];

export function ChatView({ sessions, sessionId, messages }: { sessions: { id: string; title: string | null }[]; sessionId: string | null; messages: Msg[] }) {
  const router = useRouter(); const a = useAction(); const [q, setQ] = useState("");
  const send = (text: string) => { if (text.trim().length < 3) return; void a.run(() => chatAskAction({ sessionId, question: text }), { refresh: false, onOk: (r) => { setQ(""); router.push(`/chat?session=${r.sessionId}`); } }); };
  return (
    <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="space-y-2"><Link href="/chat" className="block rounded-md border border-border px-3 py-1.5 text-[13px] hover:bg-subtle">New chat</Link><ul className="space-y-0.5">{sessions.map((s) => <li key={s.id}><Link href={`/chat?session=${s.id}`} className={`block truncate rounded-md px-3 py-1.5 text-[13px] hover:bg-subtle ${s.id === sessionId ? "bg-primary-soft font-medium" : "text-muted"}`}>{s.title ?? "Chat"}</Link></li>)}</ul></aside>
      <section className="min-w-0 space-y-4">
        <div className="space-y-3" aria-live="polite">{messages.map((m) => m.role === "user" ? <div key={m.id} className="ml-10 rounded-lg bg-primary-soft px-3.5 py-2.5 text-[13px]">{m.content}</div> : (
          <div key={m.id} className="space-y-2 rounded-lg border border-border px-3.5 py-3 text-[13px]" data-testid="chat-answer">{m.citations?.simulated && <Badge tone="warning">Simulated – mock AI, not real analysis</Badge>}<p className="whitespace-pre-wrap">{m.content}</p><CopyButton label="Copy" getText={() => m.content} />{m.citations?.chart && <div className="space-y-1" data-testid="chat-chart"><div className="text-xs font-medium">{m.citations.chart.title}</div><div className="h-48" role="img" aria-label={m.citations.chart.title}><ResponsiveContainer width="100%" height="100%"><BarChart data={m.citations.chart.data} layout="vertical" margin={{ left: 8, right: 16 }}><CartesianGrid horizontal={false} strokeOpacity={0.15} /><XAxis type="number" allowDecimals={false} hide /><YAxis type="category" dataKey="label" width={120} tick={{ fontSize: 11 }} /><Tooltip formatter={(v, _n, p) => [p.payload.of ? `${v} of ${p.payload.of}` : String(v), "Count"]} /><Bar dataKey="value" fill="var(--color-primary, #4f46e5)" radius={[0, 3, 3, 0]} /></BarChart></ResponsiveContainer></div><p className="text-[11px] text-muted">Drawn from stored data. Observational; small samples.</p></div>}
            {!!m.citations?.sources?.length && <details className="text-xs"><summary className="cursor-pointer text-muted">Sources ({m.citations.sources.length}) · sample size {m.citations.sampleSize ?? "?"}</summary><ul className="mt-1 space-y-1">{m.citations.sources.map((s) => <li key={s.ref}><b>[{s.ref}]</b> <span className="text-muted">{s.kind}{s.who ? ` · ${s.who}` : ""}:</span> {s.text} {s.prospectId && <Link className="underline" href={`/conversations?prospect=${s.prospectId}`}>open</Link>}</li>)}</ul></details>}</div>))}</div>
        {!messages.length && <div className="space-y-2"><p className="text-[13px] text-muted">Ask about what customers told you. Answers use only your recorded conversations, findings and research, with sources.</p><div className="flex flex-wrap gap-1.5">{PROMPTS.map((p) => <button key={p} disabled={a.pending} onClick={() => send(p)} className="cursor-pointer rounded-full border border-border px-3 py-1 text-xs hover:bg-subtle">{p}</button>)}</div></div>}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(q); }}><Input aria-label="Ask a question" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask a question about your customer research…" /><Button type="submit" variant="primary" disabled={a.pending || q.trim().length < 3}>{a.pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Ask</Button></form><ErrorNote error={a.error} />
      </section>
    </div>
  );
}
