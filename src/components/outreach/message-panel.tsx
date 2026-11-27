"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Pencil, Send, Smartphone, Sparkles, ThumbsDown, ThumbsUp, Undo2 } from "lucide-react";
import { Badge, Button, Dialog, DialogContent, Field, Input, Textarea } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { readability } from "@/lib/outreach/readability";
import { scorecard, type ScoreRules } from "@/lib/outreach/scorecard";
import { checkSendStatusAction, gmailSendInfoAction, sendGmailAction } from "@/app/actions/integrations";
import { addVariationAction, aiEditAction, approveAction, archiveAction, copyAction, manualSentAction, rejectAction, saveEditAction, setPreferredAction, unarchiveAction } from "@/app/actions/outreach";
import { EDIT_LABELS, type EditAction } from "@/lib/outreach/schemas";
import { cn } from "@/lib/utils";
import { CopyButton, KIND_LABEL, OUTREACH_STATE_LABEL, SimBadge } from "./bits";
import type { DraftView, Limits } from "./types";

/** Extra rewrite chips use the existing custom-instruction edit, so every rule and check still applies to the result. */
const EXTRA: [string, string][] = [["Executive peer", "Rewrite as one senior peer to another: calm, brief, no flattery, no pitch, same single question."], ["Lead with what we noticed", "Open with the single most specific supported observation already in the draft (only if one exists), then the same question. Do not add any new fact."]];
const QUICK: EditAction[] = ["shorter", "conversational", "less_salesy", "improve_subject", "simplify_question", "strengthen_cta"];

/** Splits the body into clickable sentences using the evaluation's claim mappings. Everything is rendered as React text (never as HTML). */
function Preview({ body, mappings, inspected, onInspect }: { body: string; mappings: { sentence: string; type: string; status: string }[]; inspected: number | null; onInspect: (i: number | null) => void }) {
  const parts = useMemo(() => {
    const out: { text: string; idx: number | null }[] = []; let cursor = 0;
    mappings.forEach((m, i) => { const at = body.indexOf(m.sentence, cursor); if (at < 0) return; if (at > cursor) out.push({ text: body.slice(cursor, at), idx: null }); out.push({ text: m.sentence, idx: i }); cursor = at + m.sentence.length; });
    if (cursor < body.length) out.push({ text: body.slice(cursor), idx: null }); return out;
  }, [body, mappings]);
  const cls = (m?: { type: string; status: string }) => !m ? "" : m.status === "unsupported" ? "bg-danger-soft underline decoration-danger" : m.status === "needs_review" ? "bg-warning-soft underline decoration-warning" : m.status === "supported" ? "bg-success-soft underline decoration-success" : m.type === "question" ? "underline decoration-dotted decoration-primary" : "";
  return (
    <div className="whitespace-pre-wrap rounded-md border border-border bg-surface p-3 text-[13px] leading-relaxed" aria-label="Recipient-facing preview">
      {parts.map((p, i) => p.idx === null ? <span key={i}>{p.text}</span> : (
        <button key={i} type="button" onClick={() => onInspect(inspected === p.idx ? null : p.idx)} className={cn("inline cursor-pointer whitespace-pre-wrap rounded-sm text-left", cls(mappings[p.idx]), inspected === p.idx && "ring-2 ring-primary")} data-claim-index={p.idx}>{p.text}</button>
      ))}
    </div>
  );
}

const cmdEnter = (e: React.KeyboardEvent<HTMLElement>) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); e.currentTarget.querySelector<HTMLElement>("[data-primary]:not([disabled])")?.click(); } };   // ⌘↵ presses the dialog's primary button, which stays disabled until its confirmations are ticked
function ApproveDialog({ d, open, onClose, prospectName, companyName, sender }: { d: DraftView; open: boolean; onClose: () => void; prospectName: string; companyName: string | null; sender: string }) {
  const a = useAction(); const ev = d.current.evaluation; const warnings = ev?.softWarnings ?? []; const [ack, setAck] = useState(false); const [reason, setReason] = useState("");
  const blocked = !!ev?.blocking; const needsAck = warnings.length > 0 || d.simulated;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent onKeyDown={cmdEnter} title="Approve this message" description="Approval is bound to this exact text, recipient and channel. It does NOT send anything." className="top-[4vh] max-h-[92vh] max-w-xl overflow-y-auto">
        <div className="space-y-3 text-[13px]">
          <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-xs"><dt className="text-muted">Recipient</dt><dd><b>{prospectName}</b>{companyName && <> · {companyName}</>}</dd><dt className="text-muted">Channel</dt><dd>{KIND_LABEL[d.kind] ?? d.kind}</dd><dt className="text-muted">Sender</dt><dd>{sender}</dd><dt className="text-muted">Internal score</dt><dd>{ev?.score ?? "–"}/100 (heuristic) · v{d.current.number}</dd></dl>
          <div className="whitespace-pre-wrap rounded-md border border-border bg-subtle p-2.5 text-[13px]">{d.current.subject && <div className="mb-1 font-medium">Subject: {d.current.subject}</div>}{d.current.body}</div>
          {blocked && <div role="alert" className="space-y-1 rounded-md bg-danger-soft p-2.5 text-xs text-danger"><b>Hard failures block approval. There is no override.</b>{ev?.hardFailures.map((h, i) => <p key={i}>• {h.message}</p>)}</div>}
          {!!warnings.length && <div className="space-y-1 rounded-md bg-warning-soft p-2.5 text-xs"><b>Warnings you must accept</b>{warnings.map((w, i) => <p key={i}>• {w.message}</p>)}</div>}
          {d.simulated && <p className="rounded-md bg-warning-soft p-2.5 text-xs"><b>SIMULATED draft</b> – produced by the mock provider; approving it does not make it real writing.</p>}
          {needsAck && !blocked && (<div className="space-y-2"><label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} />I have read the warnings above and accept them for this message.</label><Field label="Reason for accepting (recorded)"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I checked the claim on their About page" /></Field></div>)}
          <ErrorNote error={a.error} />
          <div className="flex flex-wrap gap-2"><Button variant="primary" data-primary disabled={blocked || a.pending || (needsAck && (!ack || reason.trim().length < 5))} onClick={() => void a.run(() => approveAction(d.id, { acknowledge: ack, reason }), { onOk: onClose })}>{a.pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ThumbsUp className="h-3.5 w-3.5" />}Approve (nothing is sent)</Button><Button onClick={onClose}>Cancel</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SentDialog({ d, open, onClose }: { d: DraftView; open: boolean; onClose: () => void }) {
  const a = useAction(); const [sentAt, setSentAt] = useState(() => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)); const [content, setContent] = useState([d.current.subject ? `Subject: ${d.current.subject}` : "", d.current.body].filter(Boolean).join("\n\n")); const [confirm, setConfirm] = useState(false); const [notes, setNotes] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Record that you sent this manually" description="Use this when you sent the message yourself, outside this app (for example by copying it). Record what you actually sent." className="top-[4vh] max-h-[92vh] max-w-xl overflow-y-auto">
        <div className="space-y-3 text-[13px]">
          <Field label="When did you send it?"><Input type="datetime-local" value={sentAt} onChange={(e) => setSentAt(e.target.value)} /></Field>
          <Field label="Exact content you sent" hint="Edit this if you changed the message before sending."><Textarea rows={9} value={content} onChange={(e) => setContent(e.target.value)} /></Field>
          <Field label="Notes (optional)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />I sent this message myself, outside this app. Recording it does not mean it was delivered or read.</label>
          <ErrorNote error={a.error} />
          <div className="flex gap-2"><Button variant="primary" disabled={!confirm || a.pending || !content.trim()} onClick={() => void a.run(() => manualSentAction(d.id, { sentAt: new Date(sentAt).toISOString(), content: content.replace(/^Subject: .*\n\n/, ""), subject: d.current.subject, notes }), { onOk: onClose })}>{a.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}<Send className="h-3.5 w-3.5" />Record as manually sent</Button><Button onClick={onClose}>Cancel</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function GmailDialog({ d, onClose }: { d: DraftView; onClose: () => void }) {
  const a = useAction(); const chk = useAction(); const [info, setInfo] = useState<{ to: string | null; subject: string | null; body: string; hash: string; dryRun: boolean; connected: boolean; account: string | null; lastStatus: string | null; tracking: boolean } | null>(null); const [ok, setOk] = useState(false); const [done, setDone] = useState<string | null>(null);
  useEffect(() => { void gmailSendInfoAction(d.id).then((r) => { if (r.ok) setInfo(r.data); }); }, [d.id]);
  const blocked = !info || !info.to || (!info.dryRun && !info.connected) || info.lastStatus === "sent";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent onKeyDown={cmdEnter} title="Send via Gmail" description="Review exactly what will be sent. Nothing is sent until you confirm." className="top-[4vh] max-h-[92vh] max-w-xl overflow-y-auto">
        {!info ? <p className="text-sm text-muted">Loading…</p> : (
          <div className="space-y-3 text-[13px]">
            {info.dryRun ? <p className="rounded-md bg-warning-soft p-2.5 text-xs"><b>DRY_RUN is on.</b> All safety checks run, but nothing is delivered. Set DRY_RUN=false on the server to send for real.</p> : !info.connected ? <p className="rounded-md bg-danger-soft p-2.5 text-xs text-danger">Gmail is not connected. Connect it in Settings → Integrations.</p> : <p className="rounded-md bg-warning-soft p-2.5 text-xs"><b>This will send a real email</b> from {info.account}.</p>}
            <div className="space-y-1 rounded-md border border-border p-3"><div><span className="text-muted">To </span><b>{info.to ?? "no email address"}</b></div><div><span className="text-muted">Subject </span><b>{info.subject}</b></div><pre className="whitespace-pre-wrap font-sans text-[13px]">{info.body}</pre></div>
            {info.tracking && <p className="rounded-md bg-subtle p-2.5 text-xs">Open tracking is on: this email includes a tiny tracking image (estimates only; no IP or device data is stored).</p>}
            {info.lastStatus === "uncertain" && <p className="rounded-md bg-warning-soft p-2.5 text-xs">An earlier attempt has an unknown outcome. <Button size="sm" disabled={chk.pending} onClick={() => void chk.run(() => checkSendStatusAction(d.id), { onOk: (r) => setDone(r.settled ? "Status checked with Gmail." : "Nothing to check.") })}>Check send status</Button> before retrying.</p>}
            {info.lastStatus === "sent" && <p className="text-xs text-success">This exact message was already sent.</p>}
            <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={ok} onChange={(e) => setOk(e.target.checked)} />I have reviewed this exact message and recipient and want to {info.dryRun ? "run the send checks" : "send it now"}.</label>
            <ErrorNote error={a.error ?? chk.error} />{done && <p role="status" className="text-xs text-success">{done}</p>}
            <div className="flex gap-2"><Button variant="primary" data-primary disabled={!ok || blocked || a.pending} onClick={() => void a.run(() => sendGmailAction(d.id, { confirmHash: info.hash, confirmed: true }), { onOk: (r) => setDone(r.status === "sent" ? "Sent via Gmail." : "DRY_RUN: all checks passed; nothing was sent.") })}>{a.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{info.dryRun ? "Run send checks" : "Send now"}</Button><Button onClick={onClose}>Close</Button></div>
          </div>)}
      </DialogContent>
    </Dialog>
  );
}

/** How it will look in Apple Mail on an iPhone (approximation; the real client may differ slightly). */
function PhonePreview({ subject, body, sender }: { subject: string; body: string; sender: string }) {
  return (
    <div className="mx-auto w-[300px] rounded-[38px] border-[9px] border-foreground/90 bg-surface p-0 shadow-xl" data-testid="phone-preview" aria-label="iPhone Mail preview">
      <div className="flex items-center justify-between px-5 pb-1 pt-3 text-[11px] font-semibold"><span>9:41</span><span className="h-4 w-20 rounded-full bg-foreground/90" aria-hidden /><span>5G</span></div>
      <div className="px-4 pb-1 text-[13px] text-primary">‹ Inbox</div>
      <div className="max-h-[360px] space-y-2 overflow-y-auto px-4 pb-5 text-[13px]">
        <div className="border-b border-border pb-2"><div className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-full bg-subtle text-xs font-semibold">{(sender.trim()[0] ?? "?").toUpperCase()}</span><div className="min-w-0"><div className="truncate font-semibold">{sender.split(",")[0]}</div><div className="text-[11px] text-muted">to me</div></div></div><div className="mt-2 text-[15px] font-semibold leading-snug">{subject || "(no subject)"}</div></div>
        <p className="whitespace-pre-wrap leading-relaxed">{body}</p>
      </div>
    </div>
  );
}

const TABS = [["email", "Email"], ["linkedin", "LinkedIn"], ["followup", "Follow-ups"]] as const;
const tabOf = (d: DraftView) => (d.conditional ? "followup" : d.channel === "linkedin" ? "linkedin" : "email");
const verdict = (d: DraftView) => {
  const ev = d.current.evaluation; const ap = d.approval;
  if (ap.state === "approved") return { text: "Approved – copy it and send it yourself", tone: "text-success" };
  if (ap.state === "stale") return { text: `Approval expired: ${ap.reasons[0] ?? "recheck needed"}`, tone: "text-danger" };
  if (d.status === "rejected") return { text: "Rejected", tone: "text-muted" };
  if (ev?.blocking) return { text: `Can't be approved: ${ev.hardFailures[0]?.message ?? "fails a safety check"}`, tone: "text-danger" };
  if (d.status === "ready_for_approval") return { text: "Ready for your approval", tone: "text-success" };
  return { text: "Please review before approving", tone: "text-warning" };
};

export function MessagePanel({ rules, drafts, highlight, selected, onSelect, limits, prospect, company, senderLabel, inspected, onInspect, onCompare, comparing }: {
  rules: ScoreRules; drafts: DraftView[]; highlight?: string | null; selected: DraftView | null; onSelect: (id: string) => void; limits: Limits; prospect: { id: string; name: string }; company: string | null; senderLabel: string; inspected: number | null; onInspect: (i: number | null) => void; onCompare: () => void; comparing: boolean;
}) {
  const act = useAction(); const live = drafts.filter((d) => d.status !== "archived");
  const [tab, setTab] = useState<(typeof TABS)[number][0]>(selected ? tabOf(selected) : "email"); const [alts, setAlts] = useState(false);
  const [dlg, setDlg] = useState<"approve" | "sent" | "gmail" | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const sets = [...new Set([...live].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((d) => d.packageId ?? d.id))]; const setNo = (d: DraftView) => sets.indexOf(d.packageId ?? d.id) + 1;
  const list = live.filter((d) => tabOf(d) === tab).sort((a, b) => Number(b.isRecommended || b.preferred) - Number(a.isRecommended || a.preferred) || setNo(b) - setNo(a) || a.slot - b.slot);
  const shown = selected && tabOf(selected) === tab ? selected : null; const others = list.filter((d) => d.id !== shown?.id);
  const counts = Object.fromEntries(TABS.map(([k]) => [k, live.filter((d) => tabOf(d) === k).length]));
  return (
    <div className="space-y-4" data-testid="message-panel">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Channel" className="inline-flex gap-1 border-b border-border text-[13px]">
          {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); const first = live.filter((d) => tabOf(d) === k).sort((a, b) => Number(b.isRecommended || b.preferred) - Number(a.isRecommended || a.preferred))[0]; if (first) onSelect(first.id); }} className={cn("-mb-px cursor-pointer border-b-2 px-3 py-1.5", tab === k ? "border-primary font-medium" : "border-transparent text-muted hover:text-foreground")}>{l}{counts[k] ? <span className="ml-1 text-xs text-muted">{counts[k]}</span> : null}</button>)}
        </div>
      </div>
      <ErrorNote error={act.error} />{msg && <p role="status" className="rounded-md bg-subtle px-3 py-2 text-[13px]">{msg}</p>}
      {!list.length && <p className="rounded-lg border border-dashed border-border-strong p-8 text-center text-[13px] text-muted">{tab === "followup" ? "No follow-ups yet. Choose “Follow-up” under Options to draft one (it is conditional on a first message actually being sent)." : `No ${tab === "email" ? "email" : "LinkedIn"} draft yet. Use Options to generate one.`}</p>}
      {list.length > 0 && !shown && <button className="text-[13px] underline" onClick={() => onSelect(list[0].id)}>Open the {tab} draft</button>}
      {shown && !comparing && <Editor key={shown.id + shown.current.id} rules={rules} sender={senderLabel} d={shown} limits={limits} inspected={inspected} onInspect={onInspect} onDialog={setDlg} onMsg={setMsg} onCompare={onCompare} canCompare={list.length > 1} addVariation={tab === "email" ? () => void act.run(() => addVariationAction(prospect.id, { kind: "email" }), { onOk: (r) => setMsg(r.ok ? `Added another version (${r.aiCalls} AI call(s)).` : `Not added: ${r.reason}`) }) : null} />}
      {list.length > 1 && (
        <div className="space-y-2"><button className="cursor-pointer text-[13px] text-muted hover:text-foreground" aria-expanded={alts} onClick={() => setAlts((a) => !a)}>{alts ? "Hide" : "Show"} {others.length} other version{others.length === 1 ? "" : "s"}</button>
          {alts && <div className="flex flex-wrap gap-1.5" role="listbox" aria-label="Variations">{list.map((d) => (
            <button key={d.id} role="option" aria-selected={(highlight ?? selected?.id) === d.id} onClick={() => onSelect(d.id)} className={cn("cursor-pointer rounded-lg border px-3 py-2 text-left text-xs", (highlight ?? selected?.id) === d.id ? "border-primary bg-primary-soft" : "border-border hover:bg-subtle")}>
              <div className="font-medium">{d.isRecommended && "★ "}{d.kind === "email" ? `Email ${d.slot}` : KIND_LABEL[d.kind]}{sets.length > 1 && <span className="font-normal text-muted"> · set {setNo(d)}</span>}</div><div className="mt-0.5 line-clamp-1 max-w-[16rem] text-muted">{d.current.subject ?? d.current.body.slice(0, 40)}</div></button>))}</div>}</div>
      )}
      {shown && <ApproveDialog d={shown} open={dlg === "approve"} onClose={() => setDlg(null)} prospectName={prospect.name} companyName={company} sender={senderLabel} />}
      {shown && dlg === "sent" && <SentDialog d={shown} open onClose={() => setDlg(null)} />}
      {shown && dlg === "gmail" && <GmailDialog d={shown} onClose={() => setDlg(null)} />}
      {comparing && <button className="text-[13px] underline" onClick={onCompare}>Back to the message</button>}
    </div>
  );
}

function Editor({ rules, sender: senderName, d, limits, inspected, onInspect, onDialog, onMsg, onCompare, canCompare, addVariation }: { rules: ScoreRules; sender: string; d: DraftView; limits: Limits; inspected: number | null; onInspect: (i: number | null) => void; onDialog: (x: "approve" | "sent" | "gmail") => void; onMsg: (m: string | null) => void; onCompare: () => void; canCompare: boolean; addVariation: (() => void) | null }) {
  const v = d.current; const act = useAction(); const [mode, setMode] = useState<"preview" | "edit">("preview"); const [subject, setSubject] = useState(v.subject ?? ""); const [body, setBody] = useState(v.body);
  const [phone, setPhone] = useState(false); const [ask, setAsk] = useState(""); const [rejecting, setRejecting] = useState(false); const [reason, setReason] = useState(""); const ta = useRef<HTMLTextAreaElement>(null);
  const dirty = subject !== (v.subject ?? "") || body !== v.body; const ev = v.evaluation; const isLi = d.channel === "linkedin"; const limit = d.kind === "linkedin_connection" ? limits.linkedinConnectionChars : limits.linkedinMessageChars;
  const words = body.trim() ? body.trim().split(/\s+/).length : 0; const over = isLi && body.length > limit; const mappings = ev?.mappings ?? []; const ap = d.approval; const archived = d.status === "archived"; const vd = verdict(d);
  const edit = (action: EditAction, text?: string) => { const el = ta.current; const sel = el && el.selectionStart !== el.selectionEnd ? body.slice(el.selectionStart, el.selectionEnd) : null; void act.run(() => aiEditAction(d.id, { action, customInstruction: text ?? null, selection: action === "rewrite_selection" ? sel : null }), { onOk: (r) => { onMsg(`Updated – ${r.changes.join("; ") || "edited"}${r.blocking ? ". It now fails a safety check and can't be approved." : ""} Your previous version is kept in Details → Versions.`); setAsk(""); setMode("preview"); } }); };
  const rd = useMemo(() => readability(body), [body]); const card = useMemo(() => scorecard({ kind: d.kind, subject, body, rules }), [d.kind, subject, body, rules]); const passed = card.filter((x) => x.ok).length;
  useEffect(() => {   // E opens the approval dialog and ⌘↵ opens the send dialog; both still need their explicit confirmations
    const ap1 = () => { if (!archived && !dirty && d.approval.state !== "approved") onDialog("approve"); }; const sd = () => { if (d.channel === "email" && !dirty && d.approval.state === "approved") onDialog("gmail"); };
    window.addEventListener("gtm:approve", ap1); window.addEventListener("gtm:send", sd); return () => { window.removeEventListener("gtm:approve", ap1); window.removeEventListener("gtm:send", sd); };
  }, [archived, dirty, d.approval.state, d.channel, onDialog]);
  const copy = (part: "subject" | "body" | "all") => async () => { const r = await copyAction(d.id, part); if (r.ok) { if (!r.data.approved) onMsg("Copied. Note: this draft isn't approved yet."); return r.data.text; } onMsg(r.error); return null; };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-[13px]"><span className={cn("font-medium", vd.tone)} data-testid="verdict">{vd.text}</span>{d.simulated && <SimBadge />}{d.conditional && <Badge tone="warning" title="Only usable if a first message was actually sent">Conditional follow-up</Badge>}{d.outreachState !== "none" && <span className="text-xs text-muted">{OUTREACH_STATE_LABEL[d.outreachState]}</span>}{v.number > 1 && <span className="text-xs text-muted">version {v.number}</span>}</div>
      {v.note && <p className="text-xs text-muted">{v.note}</p>}
      {mode === "preview" ? (
        <div className="space-y-2">
          {d.channel === "email" && <div className="text-[15px]"><span className="text-muted">Subject </span><b>{v.subject}</b></div>}
          <Preview body={v.body} mappings={mappings} inspected={inspected} onInspect={onInspect} />
          <div className="flex items-center justify-between text-xs text-muted"><span className={over ? "text-danger" : ""}><span data-metric>{words} words · {body.length}{isLi ? `/${limit}` : ""} characters{over && " – over your limit"}</span> · <span title={`Flesch-Kincaid grade ${rd.grade}`} data-metric>{rd.label} to read (grade {rd.grade})</span></span><span>Click a sentence to see what it&apos;s based on (opens Details)</span></div>
          {!!v.subjectOptions.length && d.channel === "email" && <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-muted">Other subjects:</span>{v.subjectOptions.map((x) => <button key={x} className="cursor-pointer rounded-full border border-border px-2 py-0.5 hover:bg-subtle" onClick={() => { setSubject(x); setMode("edit"); }}>{x}</button>)}</div>}
        </div>
      ) : (
        <div className="space-y-2">
          {d.channel === "email" && <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>}
          <Field label="Message" hint="Select text and ask the AI below to rewrite just that part."><Textarea ref={ta} rows={12} value={body} onChange={(e) => setBody(e.target.value)} className="font-sans text-[14px] leading-relaxed" /></Field>
          <div className="flex gap-2"><Button variant="primary" size="sm" disabled={!dirty || act.pending} onClick={() => void act.run(() => saveEditAction(d.id, { subject: d.channel === "email" ? subject : null, body }), { onOk: (r) => { onMsg(`Saved${r.blocking ? ", but it now fails a safety check" : ""}. Any earlier approval was cancelled.`); setMode("preview"); } })}>{act.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Save changes</Button><Button size="sm" onClick={() => { setSubject(v.subject ?? ""); setBody(v.body); setMode("preview"); }}><Undo2 className="h-3.5 w-3.5" />Cancel</Button></div>
        </div>
      )}
      {d.channel === "email" && card.length > 0 && <details className="glass-card rounded-2xl px-4 py-3 text-[13px]" open={passed < card.length} data-testid="scorecard"><summary className="flex cursor-pointer select-none items-center gap-2 font-medium"><span className={cn("grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-xs", passed === card.length ? "bg-success-soft text-success" : "bg-warning-soft text-warning")} data-metric>{passed}/{card.length}</span>Project checklist{passed === card.length ? " – all requirements met" : ""}</summary>
        <ul className="mt-2 grid gap-1 sm:grid-cols-2">{card.map((x) => <li key={x.id} className="flex items-start gap-2"><span className={cn("mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px]", x.ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger")} aria-hidden>{x.ok ? "✓" : "✕"}</span><span className={x.ok ? "text-muted" : ""}>{x.label}{x.hint && <span className="text-xs text-muted"> · {x.hint}</span>}</span></li>)}</ul></details>}
      {phone && d.channel === "email" && <PhonePreview subject={subject} body={body} sender={senderName} />}
      <ErrorNote error={act.error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={archived || dirty || ap.state === "approved"} onClick={() => onDialog("approve")}><ThumbsUp className="h-4 w-4" />{ap.state === "approved" ? "Approved" : "Approve"}</Button>
        {d.channel === "email" && ap.state === "approved" && !dirty && <Button variant="primary" onClick={() => onDialog("gmail")} data-testid="send-gmail"><Send className="h-4 w-4" />Send via Gmail…</Button>}
        <CopyButton label={d.channel === "email" ? "Copy email" : "Copy message"} disabled={dirty} getText={copy("all")} />
        {d.channel === "email" && <Button variant="ghost" size="sm" onClick={() => setPhone(!phone)} aria-pressed={phone} data-testid="phone-toggle"><Smartphone className="h-3.5 w-3.5" />{phone ? "Hide phone" : "iPhone preview"}</Button>}
        <Button variant="ghost" size="sm" onClick={() => setMode(mode === "edit" ? "preview" : "edit")}><Pencil className="h-3.5 w-3.5" />{mode === "edit" ? "Done editing" : "Edit"}</Button>
        <details className="relative ml-auto text-[13px]"><summary className="cursor-pointer list-none rounded-md px-2 py-1 text-muted hover:bg-subtle hover:text-foreground">More ▾</summary>
          <div className="absolute right-0 z-10 mt-1 w-56 space-y-0.5 rounded-lg border border-border bg-surface p-1.5 shadow-lg">
            <button className="block w-full cursor-pointer rounded px-2 py-1.5 text-left hover:bg-subtle" onClick={() => onDialog("sent")}>I sent this myself…</button>
            {d.channel === "email" && <div className="px-2 py-1"><CopyButton label="Copy subject only" disabled={!v.subject} getText={copy("subject")} /></div>}
            {addVariation && <button className="block w-full cursor-pointer rounded px-2 py-1.5 text-left hover:bg-subtle" onClick={addVariation}>Write another version</button>}
            {canCompare && <button className="block w-full cursor-pointer rounded px-2 py-1.5 text-left hover:bg-subtle" onClick={onCompare}>Compare versions</button>}
            <button className="block w-full cursor-pointer rounded px-2 py-1.5 text-left hover:bg-subtle" disabled={d.preferred} onClick={() => void act.run(() => setPreferredAction(d.id))}>{d.preferred ? "Preferred ✓" : "Mark as preferred"}</button>
            <button className="block w-full cursor-pointer rounded px-2 py-1.5 text-left hover:bg-subtle" onClick={() => void act.run(() => (archived ? unarchiveAction(d.id) : archiveAction(d.id)))}>{archived ? "Restore" : "Archive"}</button>
            {rejecting ? <div className="flex gap-1 p-1"><Input aria-label="Reason for rejecting" className="h-7" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" /><Button size="sm" onClick={() => void act.run(() => rejectAction(d.id, reason), { onOk: () => setRejecting(false) })}>OK</Button></div> : <button className="block w-full cursor-pointer rounded px-2 py-1.5 text-left text-danger hover:bg-subtle" disabled={archived} onClick={() => setRejecting(true)}><ThumbsDown className="mr-1 inline h-3 w-3" />Reject</button>}
          </div></details>
      </div>
      <div className="space-y-2 rounded-lg bg-subtle/60 p-3">
        <div className="flex flex-wrap gap-1.5">{QUICK.map((q) => <button key={q} disabled={act.pending || dirty} onClick={() => edit(q)} className="cursor-pointer rounded-full border border-border bg-surface px-2.5 py-1 text-xs hover:bg-subtle disabled:opacity-50">{EDIT_LABELS[q]}</button>)}{EXTRA.map(([label, text]) => <button key={label} disabled={act.pending || dirty} onClick={() => edit("custom", text)} className="cursor-pointer rounded-full border border-border bg-surface px-2.5 py-1 text-xs hover:bg-subtle disabled:opacity-50">{label}</button>)}</div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (ask.trim()) edit(mode === "edit" && ta.current && ta.current.selectionStart !== ta.current.selectionEnd ? "rewrite_selection" : "custom", ask.trim()); }}><Input aria-label="Tell the AI what to change" value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Tell the AI what to change… e.g. “mention the webinar, make it warmer”" disabled={dirty} /><Button type="submit" size="sm" disabled={act.pending || dirty || !ask.trim()}>{act.pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}Apply</Button></form>
        {dirty && <p className="text-xs text-muted">Save or cancel your own edits first, so the AI never overwrites them.</p>}
      </div>
    </div>
  );
}
