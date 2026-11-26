"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, Check, GitCompare, Loader2, Pencil, Plus, Send, Sparkles, ThumbsDown, ThumbsUp, Undo2 } from "lucide-react";
import { Badge, Button, Dialog, DialogContent, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { addVariationAction, aiEditAction, approveAction, archiveAction, copyAction, manualSentAction, rejectAction, saveEditAction, setPreferredAction, unarchiveAction } from "@/app/actions/outreach";
import { EDIT_ACTIONS, EDIT_LABELS, type EditAction } from "@/lib/outreach/schemas";
import { cn } from "@/lib/utils";
import { CopyButton, DraftStatusBadge, KIND_LABEL, OUTREACH_STATE_LABEL, SimBadge, SeverityIcon } from "./bits";
import type { DraftView, Limits } from "./types";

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

function ApproveDialog({ d, open, onClose, prospectName, companyName, sender }: { d: DraftView; open: boolean; onClose: () => void; prospectName: string; companyName: string | null; sender: string }) {
  const a = useAction(); const ev = d.current.evaluation; const warnings = ev?.softWarnings ?? []; const [ack, setAck] = useState(false); const [reason, setReason] = useState("");
  const blocked = !!ev?.blocking; const needsAck = warnings.length > 0 || d.simulated;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Approve this message" description="Approval is bound to this exact text, recipient and channel. It does NOT send anything." className="top-[4vh] max-h-[92vh] max-w-xl overflow-y-auto">
        <div className="space-y-3 text-[13px]">
          <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-xs"><dt className="text-muted">Recipient</dt><dd><b>{prospectName}</b>{companyName && <> · {companyName}</>}</dd><dt className="text-muted">Channel</dt><dd>{KIND_LABEL[d.kind] ?? d.kind}</dd><dt className="text-muted">Sender</dt><dd>{sender}</dd><dt className="text-muted">Internal score</dt><dd>{ev?.score ?? "–"}/100 (heuristic) · v{d.current.number}</dd></dl>
          <div className="whitespace-pre-wrap rounded-md border border-border bg-subtle p-2.5 text-[13px]">{d.current.subject && <div className="mb-1 font-medium">Subject: {d.current.subject}</div>}{d.current.body}</div>
          {blocked && <div role="alert" className="space-y-1 rounded-md bg-danger-soft p-2.5 text-xs text-danger"><b>Hard failures block approval. There is no override.</b>{ev?.hardFailures.map((h, i) => <p key={i}>• {h.message}</p>)}</div>}
          {!!warnings.length && <div className="space-y-1 rounded-md bg-warning-soft p-2.5 text-xs"><b>Warnings you must accept</b>{warnings.map((w, i) => <p key={i}>• {w.message}</p>)}</div>}
          {d.simulated && <p className="rounded-md bg-warning-soft p-2.5 text-xs"><b>SIMULATED draft</b> – produced by the mock provider; approving it does not make it real writing.</p>}
          {needsAck && !blocked && (<div className="space-y-2"><label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} />I have read the warnings above and accept them for this message.</label><Field label="Reason for accepting (recorded)"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I checked the claim on their About page" /></Field></div>)}
          <ErrorNote error={a.error} />
          <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={blocked || a.pending || (needsAck && (!ack || reason.trim().length < 5))} onClick={() => void a.run(() => approveAction(d.id, { acknowledge: ack, reason }), { onOk: onClose })}>{a.pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ThumbsUp className="h-3.5 w-3.5" />}Approve (nothing is sent)</Button><Button onClick={onClose}>Cancel</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SentDialog({ d, open, onClose }: { d: DraftView; open: boolean; onClose: () => void }) {
  const a = useAction(); const [sentAt, setSentAt] = useState(() => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)); const [content, setContent] = useState([d.current.subject ? `Subject: ${d.current.subject}` : "", d.current.body].filter(Boolean).join("\n\n")); const [confirm, setConfirm] = useState(false); const [notes, setNotes] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Record that you sent this manually" description="This app never sends messages. Record what you actually sent, outside the app." className="top-[4vh] max-h-[92vh] max-w-xl overflow-y-auto">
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

export function MessagePanel({ drafts, highlight, selected, onSelect, limits, prospect, company, senderLabel, inspected, onInspect, onCompare, comparing }: {
  drafts: DraftView[]; highlight?: string | null; selected: DraftView | null; onSelect: (id: string) => void; limits: Limits; prospect: { id: string; name: string }; company: string | null; senderLabel: string; inspected: number | null; onInspect: (i: number | null) => void; onCompare: () => void; comparing: boolean;
}) {
  const router = useRouter(); const act = useAction(); const [channel, setChannel] = useState<"email" | "linkedin">(selected?.channel === "linkedin" ? "linkedin" : "email");
  const live = drafts.filter((d) => d.status !== "archived");
  // generations ("sets") in creation order, so regenerated variations are distinguishable; newest set first, then slot
  const sets = [...new Set([...live].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((d) => d.packageId ?? d.id))]; const setNo = (d: DraftView) => sets.indexOf(d.packageId ?? d.id) + 1;
  const list = live.filter((d) => d.channel === channel).sort((a, b) => setNo(b) - setNo(a) || a.slot - b.slot); const archivedCount = drafts.length - live.length;
  const [dlg, setDlg] = useState<"approve" | "sent" | null>(null); const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="space-y-3" data-testid="message-panel">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Channel" className="inline-flex rounded-md border border-border p-0.5 text-xs">
          {(["email", "linkedin"] as const).map((ch) => <button key={ch} role="tab" aria-selected={channel === ch} onClick={() => setChannel(ch)} className={cn("cursor-pointer rounded px-3 py-1", channel === ch ? "bg-primary-soft font-medium text-primary" : "text-muted hover:text-foreground")}>{ch === "email" ? "Email" : "LinkedIn"} ({live.filter((d) => d.channel === ch).length})</button>)}
        </div>
        <Button size="sm" onClick={onCompare} disabled={list.length < 2} aria-pressed={comparing}><GitCompare className="h-3.5 w-3.5" />{comparing ? "Back to editor" : "Compare variations"}</Button>
        {channel === "email" && <Button size="sm" disabled={act.pending} onClick={() => void act.run(() => addVariationAction(prospect.id, { kind: "email" }), { onOk: (r) => setMsg(r.ok ? `Added a new variation (${r.aiCalls} AI call(s)).` : `Not added: ${r.reason}`) })}>{act.pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}Add variation</Button>}
      </div>
      <ErrorNote error={act.error} />{msg && <p role="status" className="rounded-md bg-primary-soft px-2.5 py-1.5 text-xs">{msg}</p>}
      {!list.length && <p className="rounded-md border border-dashed border-border-strong p-6 text-center text-[13px] text-muted">No {channel} drafts yet. Choose what to generate in the left panel.{archivedCount ? ` (${archivedCount} archived)` : ""}</p>}
      <div className="flex flex-wrap gap-1.5" role="listbox" aria-label="Variations">
        {list.map((d) => (
          <button key={d.id} role="option" aria-selected={(highlight ?? selected?.id) === d.id} onClick={() => onSelect(d.id)} className={cn("cursor-pointer rounded-md border px-2.5 py-1.5 text-left text-xs", (highlight ?? selected?.id) === d.id ? "border-primary bg-primary-soft" : "border-border-strong hover:bg-subtle")}>
            <div className="flex items-center gap-1.5 font-medium">{d.isRecommended && <span title="Recommended (a recommendation, not an automatic choice)">★</span>}{d.preferred && !d.isRecommended && <span title="Your preferred variation">✓</span>}{d.kind === "email" ? `Email ${d.slot}` : KIND_LABEL[d.kind]}{sets.length > 1 && <span className="font-normal text-muted"> · set {setNo(d)}</span>}{d.conditional && <Badge tone="warning">conditional</Badge>}</div>
            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted"><span className="tabular-nums">{d.current.score ?? "–"}</span><span>·</span><DraftStatusBadge status={d.status} /></div>
          </button>
        ))}
      </div>
      {selected && selected.channel === channel && !comparing && <Editor key={selected.id + selected.current.id} d={selected} limits={limits} inspected={inspected} onInspect={onInspect} onDialog={setDlg} onMsg={setMsg} />}
      {selected && <ApproveDialog d={selected} open={dlg === "approve"} onClose={() => setDlg(null)} prospectName={prospect.name} companyName={company} sender={senderLabel} />}
      {selected && dlg === "sent" && <SentDialog d={selected} open onClose={() => setDlg(null)} />}
      <span className="sr-only" aria-live="polite">{router ? "" : ""}</span>
    </div>
  );
}

function Editor({ d, limits, inspected, onInspect, onDialog, onMsg }: { d: DraftView; limits: Limits; inspected: number | null; onInspect: (i: number | null) => void; onDialog: (x: "approve" | "sent") => void; onMsg: (m: string | null) => void }) {
  const v = d.current; const act = useAction(); const [mode, setMode] = useState<"preview" | "edit">("preview"); const [subject, setSubject] = useState(v.subject ?? ""); const [body, setBody] = useState(v.body);
  const [assist, setAssist] = useState<EditAction>("shorter"); const [custom, setCustom] = useState(""); const [rejectReason, setRejectReason] = useState(""); const [rejecting, setRejecting] = useState(false); const ta = useRef<HTMLTextAreaElement>(null);
  const dirty = subject !== (v.subject ?? "") || body !== v.body; const ev = v.evaluation; const isLi = d.channel === "linkedin"; const limit = d.kind === "linkedin_connection" ? limits.linkedinConnectionChars : limits.linkedinMessageChars;
  const words = body.trim() ? body.trim().split(/\s+/).length : 0; const over = isLi && body.length > limit; const mappings = ev?.mappings ?? [];
  const ap = d.approval; const archived = d.status === "archived";
  const doAssist = () => { const el = ta.current; const sel = el && el.selectionStart !== el.selectionEnd ? body.slice(el.selectionStart, el.selectionEnd) : null; void act.run(() => aiEditAction(d.id, { action: assist, customInstruction: custom || null, selection: sel }), { onOk: (r) => { onMsg(`New version created (${r.changes.join("; ") || "edited"}) – score ${r.score}${r.blocking ? ", BLOCKED by hard checks" : ""}. Your previous version is kept in the version history.`); setMode("preview"); } }); };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <DraftStatusBadge status={d.status} />{d.simulated && <SimBadge />}{d.conditional && <Badge tone="warning" title="No real conversation exists: only usable if a first message was actually sent">Conditional follow-up</Badge>}
        <Badge tone="outline">v{v.number} · {v.source.replace("_", " ")}</Badge>{d.outreachState !== "none" && <Badge tone={d.outreachState === "manually_sent" ? "primary" : "neutral"}>{OUTREACH_STATE_LABEL[d.outreachState]}</Badge>}
        {ap.state === "approved" && <Badge tone="success"><Check className="h-3 w-3" />Approval valid for this exact text</Badge>}{ap.state === "stale" && <Badge tone="danger">Approval no longer valid</Badge>}
      </div>
      {ap.state === "stale" && <p role="alert" className="rounded-md bg-danger-soft p-2.5 text-xs text-danger">Previously approved, but it must be re-checked: {ap.reasons.join("; ")}. It is not presented as ready for external use.</p>}
      {v.note && <p className="text-[11px] text-muted">Version note: {v.note}</p>}

      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-md border border-border p-0.5 text-xs"><button className={cn("cursor-pointer rounded px-2.5 py-1", mode === "preview" ? "bg-primary-soft font-medium text-primary" : "text-muted")} onClick={() => setMode("preview")}>Recipient preview</button><button className={cn("cursor-pointer rounded px-2.5 py-1", mode === "edit" ? "bg-primary-soft font-medium text-primary" : "text-muted")} onClick={() => setMode("edit")}><Pencil className="mr-1 inline h-3 w-3" />Edit</button></div>
        <div className={cn("text-[11px] tabular-nums", over ? "font-medium text-danger" : "text-muted")}>{words} words · {body.length}{isLi ? `/${limit}` : ""} chars{over && " – over the configured limit"}</div>
      </div>

      {mode === "preview" ? (
        <div className="space-y-2">
          {d.channel === "email" && <div className="rounded-md border border-border bg-surface px-3 py-2 text-[13px]"><span className="text-muted">Subject: </span><b>{v.subject}</b></div>}
          <Preview body={v.body} mappings={mappings} inspected={inspected} onInspect={onInspect} />
          <p className="text-[11px] text-muted">Click a sentence to inspect its evidence. <span className="rounded-sm bg-success-soft px-1">supported</span> <span className="rounded-sm bg-warning-soft px-1">needs your review</span> <span className="rounded-sm bg-danger-soft px-1">unsupported</span> · questions have a dotted underline. Research references are internal only and never part of the message.</p>
          {!!v.subjectOptions.length && d.channel === "email" && <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-muted">Alternative subjects:</span>{v.subjectOptions.map((s) => <button key={s} className="cursor-pointer rounded-full border border-border-strong px-2 py-0.5 hover:bg-subtle" onClick={() => { setSubject(s); setMode("edit"); }}>{s}</button>)}</div>}
        </div>
      ) : (
        <div className="space-y-2">
          {d.channel === "email" && <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>}
          <Field label="Message (plain text)" hint="Select text and use “Rewrite selection” to change just that part."><Textarea ref={ta} rows={12} value={body} onChange={(e) => setBody(e.target.value)} className="font-sans" /></Field>
          <div className="flex flex-wrap gap-2"><Button variant="primary" size="sm" disabled={!dirty || act.pending} onClick={() => void act.run(() => saveEditAction(d.id, { subject: d.channel === "email" ? subject : null, body }), { onOk: (r) => { onMsg(`Saved as a new version – internal score ${r.score}${r.blocking ? " (blocked by hard checks)" : ""}. Any earlier approval was invalidated.`); setMode("preview"); } })}>{act.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Save as new version</Button><Button size="sm" disabled={!dirty} onClick={() => { setSubject(v.subject ?? ""); setBody(v.body); }}><Undo2 className="h-3.5 w-3.5" />Discard changes</Button></div>
        </div>
      )}
      <ErrorNote error={act.error} />

      <div className="rounded-md border border-border p-2.5">
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium"><Sparkles className="h-3.5 w-3.5 text-primary" />Writing assistant <span className="font-normal text-muted">– creates a new version; the result is re-checked</span></div>
        <div className="flex flex-wrap gap-1.5">{QUICK.map((q) => <button key={q} disabled={act.pending || dirty} onClick={() => void act.run(() => aiEditAction(d.id, { action: q }), { onOk: (r) => onMsg(`${EDIT_LABELS[q]}: new version created – score ${r.score}${r.blocking ? ", BLOCKED by hard checks" : ""}.`) })} className="cursor-pointer rounded-full border border-border-strong px-2.5 py-1 text-xs hover:bg-subtle disabled:opacity-50">{EDIT_LABELS[q]}</button>)}</div>
        <div className="mt-2 grid gap-2 sm:grid-cols-[180px_1fr_auto]"><Select aria-label="Assistant action" value={assist} onChange={(e) => setAssist(e.target.value as EditAction)}>{EDIT_ACTIONS.map((a) => <option key={a} value={a}>{EDIT_LABELS[a]}</option>)}</Select><Input aria-label="Custom editing request" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={assist === "custom" ? "Describe the change you want" : "Optional note for the assistant"} /><Button size="sm" disabled={act.pending || dirty} onClick={doAssist}>{act.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Apply</Button></div>
        {dirty && <p className="mt-1 text-[11px] text-muted">Save or discard your manual edits first so the assistant never overwrites them.</p>}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="primary" size="sm" disabled={archived || d.status === "approved" && ap.state === "approved" || dirty} onClick={() => onDialog("approve")}><ThumbsUp className="h-3.5 w-3.5" />{ap.state === "approved" ? "Approved" : "Review & approve"}</Button>
        {rejecting ? (<><Input aria-label="Reason for rejecting" className="h-8 w-44" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Reason" /><Button size="sm" onClick={() => void act.run(() => rejectAction(d.id, rejectReason), { onOk: () => setRejecting(false) })}>Confirm reject</Button></>) : <Button size="sm" disabled={archived} onClick={() => setRejecting(true)}><ThumbsDown className="h-3.5 w-3.5" />Reject</Button>}
        <Button size="sm" onClick={() => void act.run(() => (archived ? unarchiveAction(d.id) : archiveAction(d.id)))}><Archive className="h-3.5 w-3.5" />{archived ? "Restore" : "Archive"}</Button>
        <Button size="sm" disabled={d.isRecommended && d.preferred || d.preferred} onClick={() => void act.run(() => setPreferredAction(d.id))}>{d.preferred ? "Preferred ✓" : "Mark preferred"}</Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
        <span className="text-[11px] text-muted">Copy (copying is not sending):</span>
        <CopyButton label="Subject" disabled={!v.subject} getText={async () => { const r = await copyAction(d.id, "subject"); if (r.ok) { if (!r.data.approved) onMsg("Copied – note this draft is not approved."); return r.data.text; } onMsg(r.error); return null; }} />
        <CopyButton label="Body" getText={async () => { const r = await copyAction(d.id, "body"); if (r.ok) { if (!r.data.approved) onMsg("Copied – note this draft is not approved."); return r.data.text; } onMsg(r.error); return null; }} />
        <CopyButton label="Complete message" getText={async () => { const r = await copyAction(d.id, "all"); if (r.ok) { if (!r.data.approved) onMsg("Copied – note this draft is not approved."); return r.data.text; } onMsg(r.error); return null; }} />
        <Button size="sm" className="ml-auto" onClick={() => onDialog("sent")}><Send className="h-3.5 w-3.5" />I sent this manually…</Button>
      </div>
      {ev && !!ev.issues.length && <ul className="sr-only">{ev.issues.map((i, n) => <li key={n}><SeverityIcon s={i.severity} />{i.message}</li>)}</ul>}
    </div>
  );
}
