"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { Badge, Button, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { AnalysisDetail, type Detail, type QA } from "./analysis-detail";
import { CLASS_LABELS, type ResponseClass } from "@/lib/discovery/classify";
import { syncRepliesAction } from "@/app/actions/integrations";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { addMessageAction, analyseAction, deleteMessageAction, suggestReplyAction } from "@/app/actions/discovery";
import { CopyButton } from "@/components/outreach/bits";
import { CATEGORY_LABELS, type Category } from "@/lib/discovery/schemas";
import { formatDate } from "@/lib/utils";

type Msg = { id: string; kind: string; channel: string; body: string; sentAt: string; responseClass?: string | null; classSource?: string | null };
type Finding = { id: string; type: string; statement: string; evidenceQuote: string | null; kind: string; simulated: boolean };
const KIND: Record<string, string> = { reply: "Their reply", sent: "What you sent", transcript: "Full conversation", note: "Notes" };
const nowLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function Inbox({ threads, prospects, selected, thread }: { threads: { prospectId: string; name: string | null; company: string | null; n: number; replies: number; last: string | null }[]; prospects: { id: string; name: string }[]; selected: string | null; thread: { name: string; messages: Msg[]; analysis: { summary: string; simulated: boolean; unknowns: string[]; detail: Detail | null; answers: QA[] } | null; stale: boolean; findings: Finding[]; suppressed: boolean } | null }) {
  const router = useRouter(); const add = useAction(); const an = useAction(); const rp = useAction(); const del = useAction(); const sync = useAction(); const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [kind, setKind] = useState("reply"); const [channel, setChannel] = useState("email"); const [at, setAt] = useState(nowLocal); const [body, setBody] = useState(""); const [reply, setReply] = useState<{ reply: string; rationale: string; simulated: boolean } | null>(null);
  const groups = thread ? Object.entries(Object.groupBy(thread.findings.filter((f) => f.type !== "next_question"), (f) => f.type)) : []; const questions = thread?.findings.filter((f) => f.type === "next_question") ?? [];
  return (
    <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="space-y-3"><div className="space-y-1"><Button size="sm" disabled={sync.pending} onClick={() => void sync.run(() => syncRepliesAction(), { onOk: (r) => setSyncMsg(`${r.imported} new repl${r.imported === 1 ? "y" : "ies"} imported · ${r.duplicates} already had${r.optOuts ? ` · ${r.optOuts} opt-out(s) suppressed` : ""}${r.bounces ? ` · ${r.bounces} bounce(s)` : ""}${r.autoReplies ? ` · ${r.autoReplies} automatic repl${r.autoReplies === 1 ? "y" : "ies"} (not counted as responses)` : ""}`) })} data-testid="sync-replies">{sync.pending ? "Syncing…" : "Sync replies from Gmail"}</Button>{syncMsg && <p role="status" className="text-xs text-muted">{syncMsg}</p>}<ErrorNote error={sync.error} /></div><Field label="Add a response for…"><Select value={selected ?? ""} onChange={(e) => { if (e.target.value) router.push(`/conversations?prospect=${e.target.value}`); }}><option value="">Choose a contact</option>{prospects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <ul className="divide-y divide-border rounded-lg border border-border">{threads.map((t) => <li key={t.prospectId}><Link href={`/conversations?prospect=${t.prospectId}`} className={`block px-3 py-2 text-[13px] hover:bg-subtle ${t.prospectId === selected ? "bg-primary-soft" : ""}`}><div className="font-medium">{t.name ?? "Unnamed"}</div><div className="text-xs text-muted">{t.company} · {t.n} message(s){t.replies ? ` · ${t.replies} from them` : ""}</div></Link></li>)}{!threads.length && <li className="p-4 text-center text-xs text-muted">No conversations yet. Choose a contact to paste their reply.</li>}</ul></aside>
      <section className="min-w-0 space-y-5">
        {!selected || !thread ? <p className="rounded-xl border border-dashed border-border-strong p-10 text-center text-[13px] text-muted">Choose a contact, then paste their email reply, LinkedIn response, a whole conversation, or your meeting notes.</p> : <>
          <h3 className="text-lg font-semibold">{thread.name}</h3>
          <ol className="space-y-2" aria-label="Conversation history">{thread.messages.map((m) => (
            <li key={m.id} className={`rounded-lg border p-3 text-[13px] ${m.kind === "sent" ? "border-border bg-subtle" : m.kind === "note" ? "border-warning/40 bg-warning-soft/40" : "border-primary/30 bg-primary-soft/30"}`}>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted"><b className="text-foreground">{KIND[m.kind]}</b><Badge tone="outline">{m.channel}</Badge>{m.responseClass && <Badge tone={["bounce", "automatic_reply"].includes(m.responseClass) ? "warning" : "neutral"}>{CLASS_LABELS[m.responseClass as ResponseClass] ?? m.responseClass}{m.classSource === "mock" ? " (simulated)" : ""}</Badge>}<span>{formatDate(m.sentAt)}</span><button className="ml-auto cursor-pointer underline" onClick={() => { if (confirm("Delete this entry? This can't be undone.")) void del.run(() => deleteMessageAction(m.id)); }}>Delete</button></div>
              <p className="whitespace-pre-wrap">{m.body}</p></li>))}{!thread.messages.length && <li className="text-xs text-muted">Nothing recorded yet.</li>}</ol>
          <form className="space-y-3 rounded-lg border border-border p-3" aria-label="Record a response" onSubmit={(e) => { e.preventDefault(); void add.run(() => addMessageAction({ prospectId: selected, channel, kind, body, occurredAt: new Date(at).toISOString() }), { onOk: () => setBody("") }); }}>
            <div className="grid gap-3 sm:grid-cols-3"><Field label="What are you adding?"><Select value={kind} onChange={(e) => setKind(e.target.value)}><option value="reply">Their reply</option><option value="transcript">A whole conversation</option><option value="note">Meeting / interview notes</option><option value="sent">A message I sent</option></Select></Field><Field label="Channel"><Select value={channel} onChange={(e) => setChannel(e.target.value)}><option value="email">Email</option><option value="linkedin">LinkedIn</option><option value="other">Meeting / other</option></Select></Field><Field label="Date"><Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field></div>
            <Field label="Paste the text" hint="Saved exactly as pasted."><Textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
            <ErrorNote error={add.error ?? del.error} /><Button type="submit" variant="primary" size="sm" disabled={add.pending || !body.trim()}>{add.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Save</Button></form>
          <div className="flex flex-wrap gap-2"><Button disabled={an.pending || !thread.messages.some((m) => ["reply", "transcript", "note"].includes(m.kind))} onClick={() => void an.run(() => analyseAction(selected))}>{an.pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}Analyse conversation</Button><Button disabled={rp.pending || !thread.messages.length || thread.suppressed} onClick={() => void rp.run(() => suggestReplyAction(selected), { refresh: false, onOk: setReply })}>{rp.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Suggest next reply</Button></div>
          <ErrorNote error={an.error ?? rp.error} />{thread.suppressed && <p className="text-xs text-danger">This contact is suppressed – replies cannot be drafted.</p>}
          {reply && <div className="space-y-2 rounded-lg border border-border p-3 text-[13px]" data-testid="suggested-reply">{reply.simulated && <Badge tone="warning">Simulated</Badge>}<p className="whitespace-pre-wrap">{reply.reply}</p><p className="text-xs text-muted">{reply.rationale} Review it, then send it yourself – nothing is sent from here.</p><CopyButton label="Copy reply" getText={() => reply.reply} /></div>}
          {thread.analysis && (
            <div className="space-y-3" data-testid="analysis"><div className="flex flex-wrap items-center gap-2"><h4 className="text-sm font-medium">Analysis</h4>{thread.analysis.simulated && <Badge tone="warning">Simulated</Badge>}{thread.stale && <Badge tone="warning">Conversation changed since – re-analyse</Badge>}</div>
              <p className="text-[13px]">{thread.analysis.summary}</p>
              <AnalysisDetail detail={thread.analysis.detail} answers={thread.analysis.answers} />
              {groups.map(([cat, fs]) => <div key={cat}><h5 className="text-xs font-semibold uppercase tracking-wide text-muted">{CATEGORY_LABELS[cat as Category] ?? cat}</h5><ul className="mt-1 space-y-1.5">{fs!.map((f) => <li key={f.id} className="text-[13px]">{f.statement}{f.kind === "explicit" ? <blockquote className="mt-0.5 border-l-2 border-primary pl-2 text-xs text-muted">Customer said: “{f.evidenceQuote}”</blockquote> : f.kind === "unattributed" ? <blockquote className="mt-0.5 border-l-2 border-warning pl-2 text-xs text-muted">Quote from your notes or an unlabelled paste – speaker not confirmed: “{f.evidenceQuote}”</blockquote> : <span className="ml-1 text-xs text-muted">(AI interpretation – no direct quote)</span>}</li>)}</ul></div>)}
              {!!questions.length && <div><h5 className="text-xs font-semibold uppercase tracking-wide text-muted">Suggested next questions</h5><ul className="list-disc pl-5 text-[13px]">{questions.map((q) => <li key={q.id}>{q.statement}</li>)}</ul></div>}
              {!!thread.analysis.unknowns.length && <p className="text-xs text-muted">Not revealed: {thread.analysis.unknowns.join(" · ")}</p>}
              <p className="text-xs text-muted">Willingness to pay and pilot interest only appear when the customer said so in their own words.</p></div>)}
        </>}
      </section>
    </div>
  );
}
