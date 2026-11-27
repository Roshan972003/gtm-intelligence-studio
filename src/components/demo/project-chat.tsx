"use client";
import { useRef, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { askProjectAction } from "@/app/actions/discovery";

type Turn = { role: "user" | "assistant"; text: string };
const IDEAS = ["What does this project do?", "How do you keep emails safe?", "Why won't it send anything yet?", "How do you analyse replies?", "What is left to do?"];

/** Ask anything about the project. Answers come from the project notes and live counts only. */
export function ProjectChat() {
  const [turns, setTurns] = useState<Turn[]>([]); const [q, setQ] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const end = useRef<HTMLDivElement>(null);
  const ask = async (text: string) => {
    const question = text.trim(); if (!question || busy) return; setErr(null); setBusy(true); setQ(""); const history = turns; setTurns([...history, { role: "user", text: question }]);
    const r = await askProjectAction({ question, history });
    setBusy(false); if ("error" in r && r.error) setErr(r.error); else if ("data" in r && r.data) setTurns((t) => [...t, { role: "assistant", text: (r.data as { answer: string }).answer }]);
    setTimeout(() => end.current?.scrollIntoView({ behavior: "smooth", block: "end" }), 50);
  };
  return (
    <section className="glass-card space-y-3 rounded-3xl p-5" aria-label="Ask about the project" data-testid="project-chat">
      <div><h2 className="text-sm font-medium">Ask anything about the project</h2><p className="text-xs text-muted">Answers come from the project notes and live counts. It says so when it doesn&apos;t know.</p></div>
      {!turns.length && <div className="flex flex-wrap gap-2">{IDEAS.map((x) => <button key={x} onClick={() => void ask(x)} className="rounded-full border border-border-strong px-3 py-1 text-xs hover:bg-subtle">{x}</button>)}</div>}
      <div className="max-h-80 space-y-2 overflow-y-auto" aria-live="polite">{turns.map((t, k) => <div key={k} className={t.role === "user" ? "ml-auto w-fit max-w-[85%] rounded-2xl bg-primary px-3.5 py-2 text-[13px] text-primary-fg" : "w-fit max-w-[92%] whitespace-pre-wrap rounded-2xl bg-subtle px-3.5 py-2 text-[13px]"}>{t.text}</div>)}{busy && <div className="flex items-center gap-2 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" />Thinking</div>}<div ref={end} /></div>
      {err && <p role="alert" className="text-xs text-danger">{err}</p>}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(q); }}><label htmlFor="proj-q" className="sr-only">Your question</label><input id="proj-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about the flow, safety, results, tech…" className="h-10 flex-1 rounded-full border border-border-strong bg-background px-4 text-[14px] outline-none focus:ring-2 focus:ring-ring" maxLength={800} /><Button type="submit" disabled={busy || q.trim().length < 2}><Send className="h-4 w-4" />Ask</Button></form>
    </section>
  );
}
