"use client";
import Link from "next/link";
import { useState } from "react";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Badge, Button, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { startGenerationAction, studioContextAction } from "@/app/actions/outreach";
import { ASSET_KINDS, KIND_LABELS, STRATEGY_LABELS, type AssetKind, type StrategyId } from "@/lib/outreach/schemas";
import { READINESS, Section, SimBadge, TierBadge } from "./bits";
import type { Limits, SenderView, StudioContext } from "./types";

const KINDS: AssetKind[] = ASSET_KINDS.filter((k) => ["email", "linkedin_connection", "linkedin_dm", "email_followup", "linkedin_followup"].includes(k));

export function ContextPanel({ initial, initialKinds, senders, limits, activeJob, onStarted }: { initial: StudioContext; initialKinds?: AssetKind[]; senders: SenderView[]; limits: Limits; activeJob: boolean; onStarted: () => void }) {
  const act = useAction(); const gen = useAction(); const [ctx, setCtx] = useState(initial);
  const [kinds, setKinds] = useState<AssetKind[]>(initialKinds?.length ? initialKinds : ["email"]); const [variations, setVariations] = useState(String(limits.variations)); const [strategy, setStrategy] = useState<string>("auto");
  const [question, setQuestion] = useState(""); const [temp, setTemp] = useState(""); const [tempMandatory, setTempMandatory] = useState(false); const [useDraft, setUseDraft] = useState(false); const [senderId, setSenderId] = useState(senders.find((s) => s.isDefault)?.id ?? ""); const [force, setForce] = useState(false); const [refine, setRefine] = useState(true);
  const rd = READINESS[ctx.readiness.level]; const opts = () => ({ prospectId: ctx.prospect.id, kinds, strategy: strategy as StrategyId | "auto", primaryQuestion: question.trim() || null, temporaryInstructions: temp.trim() || null, temporaryMandatory: tempMandatory, useDraftInstructions: useDraft, senderId: senderId || null });
  const recheck = () => void act.run(() => studioContextAction(opts()), { refresh: false, onOk: (c) => setCtx(c) });
  const toggle = (k: AssetKind) => setKinds((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]));
  const start = () => void gen.run(() => startGenerationAction({ ...opts(), variations: Number(variations) || undefined, forceRefresh: force, refine, userStrategy: null }), { onOk: (r) => { if (r.blocked) gen.setError(r.blocked); onStarted(); } });
  const inst = ctx.instructions;
  return (
    <div className="space-y-4 text-[13px]" data-testid="context-panel">
      <Section title="Prospect">
        <div className="rounded-md border border-border p-2.5"><div className="font-medium">{ctx.prospect.displayName ?? "Unnamed prospect"}</div><div className="text-xs text-muted">{[ctx.prospect.designation, ctx.company?.name].filter(Boolean).join(" · ") || "No role or company on file"}</div>
          <div className="mt-1.5 flex flex-wrap gap-1"><Badge tone={ctx.prospect.hasEmail ? "success" : "outline"}>{ctx.prospect.hasEmail ? "Email on file" : "No email"}</Badge><Badge tone={ctx.prospect.hasLinkedin ? "success" : "outline"}>{ctx.prospect.hasLinkedin ? "LinkedIn on file" : "No LinkedIn"}</Badge>{ctx.provider?.simulated && <SimBadge />}</div>
          <div className="mt-1.5 flex gap-3 text-xs"><Link className="underline" href={`/prospects/${ctx.prospect.id}`}>Prospect 360</Link>{ctx.company && <Link className="underline" href={`/companies/${ctx.company.id}`}>Company 360</Link>}</div></div>
      </Section>
      <Section title="Generation readiness" hint={<button className="cursor-pointer text-[11px] text-primary underline" onClick={recheck}>{act.pending ? "Checking…" : "Re-check"}</button>}>
        <div className="flex flex-wrap items-center gap-1.5"><Badge tone={rd.tone} data-testid="readiness-badge">{rd.label}</Badge>{ctx.readiness.personalisation !== "none" && <Badge tone="outline">{ctx.readiness.personalisation === "individual" ? "Individual context" : "Company context only"}</Badge>}{ctx.exploratory && <Badge tone="warning">Exploratory</Badge>}</div>
        <ul className="space-y-1 text-xs">{ctx.readiness.items.filter((i) => i.severity !== "ok").map((i) => <li key={i.code} className={i.severity === "block" ? "text-danger" : i.severity === "info_needed" ? "text-warning" : "text-muted"}>• {i.message}</li>)}</ul>
        <ErrorNote error={act.error} />{ctx.providerError && <p className="text-xs text-danger">{ctx.providerError}</p>}
      </Section>
      <Section title="Instructions in effect" hint={<Link className="text-[11px] text-primary underline" href="/instructions">Edit in Master Instructions</Link>}>
        <div className="flex flex-wrap items-center gap-1.5">{inst.mode === "published" ? <Badge tone="success">Published v{inst.version?.number}</Badge> : inst.mode === "draft_testing" ? <Badge tone="danger">DRAFT-TESTING (unpublished)</Badge> : <Badge tone="warning">Nothing published</Badge>}<Badge tone="outline">{inst.included.length} block(s) · {inst.fieldCount} field(s)</Badge></div>
        {inst.status === "blocked" && <div role="alert" className="rounded-md bg-danger-soft p-2 text-xs text-danger"><b>Generation blocked.</b>{inst.blockingReasons.map((r) => <p key={r}>• {r}</p>)}</div>}
        {!!inst.included.length && <details className="text-xs"><summary className="cursor-pointer text-muted">Applicable instruction blocks</summary><ul className="mt-1 space-y-0.5">{inst.included.map((b) => <li key={b.id}><Badge tone={b.classification === "mandatory" ? "danger" : "outline"}>{b.classification}</Badge> {b.title} <span className="text-muted">({b.origin})</span></li>)}</ul></details>}
        {inst.unchecked.map((u) => <p key={u.source} className="text-[11px] text-warning">“{u.source}” can’t be checked mechanically; the AI critic reviews it.</p>)}
        <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={useDraft} onChange={(e) => { setUseDraft(e.target.checked); }} />Use my UNPUBLISHED draft instructions for testing (output can’t be approved)</label>
      </Section>
      <Section title={`Eligible evidence (${ctx.evidence.length})`}>
        {ctx.evidence.length ? <ul className="space-y-1.5">{ctx.evidence.map((e) => <li key={e.id} className="rounded-md border border-border p-1.5 text-xs"><div className="flex flex-wrap items-center gap-1"><Badge tone="outline">{e.scope === "prospect" ? "Individual" : "Company"}</Badge><TierBadge tier={e.tier} />{e.simulated && <SimBadge />}</div><p className="mt-1">{e.claim}</p></li>)}</ul> : <p className="text-xs text-muted">None. Drafts stay honest and general – no personalisation will be invented. <Link className="underline" href={`/companies/${ctx.company?.id ?? ""}`}>Run research</Link></p>}
        {!!ctx.excluded.length && <details className="text-xs"><summary className="cursor-pointer text-muted">{ctx.excluded.length} excluded as not eligible for external use</summary><ul className="mt-1 space-y-1">{ctx.excluded.map((e) => <li key={e.id}>“{e.claim.slice(0, 80)}” – <span className="text-muted">{e.reasons.join("; ")}</span></li>)}</ul></details>}
      </Section>
      {!!(ctx.opportunities.length || ctx.hypotheses.length) && (
        <Section title="Personalisation opportunities">
          <ul className="space-y-1 text-xs">{ctx.opportunities.map((o) => <li key={o.id}>• {o.observation}</li>)}{ctx.hypotheses.map((h) => <li key={h.id} className="text-muted">• <i>Hypothesis (not a known problem):</i> {h.statement}</li>)}</ul>
        </Section>
      )}
      <Section title="Discovery question" hint={<span className="text-[11px] text-muted">{ctx.objectives.length ? "Ranked by your objectives" : "General exploratory suggestions"}</span>}>
        <Select aria-label="Primary discovery question" value={ctx.questions.some((q) => q.text === question) ? question : ""} onChange={(e) => setQuestion(e.target.value)}><option value="">Recommended: {ctx.primaryQuestion?.slice(0, 60) ?? "none usable"}</option>{ctx.questions.filter((q) => q.usable).map((q) => <option key={q.id} value={q.text}>{q.text.slice(0, 70)}</option>)}</Select>
        <Field label="…or write your own primary question"><Input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="One neutral, easy-to-answer question" /></Field>
        {question.trim() && !ctx.questions.some((q) => q.text === question) && <p className="text-[11px] text-muted">Your question is checked when you re-check or generate; leading, multi-part or confidential questions are not used.</p>}
        <details className="text-xs"><summary className="cursor-pointer text-muted">Question analysis</summary><ul className="mt-1 space-y-1">{ctx.questions.map((q) => <li key={q.id}><span className={q.usable ? "" : "text-danger"}>“{q.text}”</span> <span className="text-muted">{q.usable ? `score ${q.score} · ${q.effort} effort` : q.flags.join("; ")}</span></li>)}</ul></details>
      </Section>
      <Section title="Strategy">
        <Select aria-label="Strategy" value={strategy} onChange={(e) => setStrategy(e.target.value)}><option value="auto">Recommended automatically</option>{ctx.strategies.map((s) => <option key={s.strategy} value={s.strategy}>{STRATEGY_LABELS[s.strategy]}</option>)}</Select>
        <ol className="space-y-1 text-xs">{ctx.strategies.slice(0, 3).map((s) => <li key={s.strategy}><b>{s.rank}. {s.label}</b> <span className="text-muted">– {s.why}</span><div className="text-[11px] text-muted">Qualitative: relevance {s.criteria.relevance}/3 · credibility {s.criteria.credibility}/3 · simplicity {s.criteria.simplicity}/3 · discovery {s.criteria.discoveryUsefulness}/3 (not a reply prediction)</div></li>)}</ol>
        {!!ctx.strategiesExcluded.length && <p className="text-[11px] text-muted">Not available: {ctx.strategiesExcluded.map((s) => `${s.strategy} (${s.reason})`).join("; ")}</p>}
      </Section>
      <Section title="Generate">
        <fieldset className="space-y-1"><legend className="sr-only">Assets to generate</legend>{KINDS.map((k) => <label key={k} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={kinds.includes(k)} onChange={() => toggle(k)} />{KIND_LABELS[k]}</label>)}</fieldset>
        <div className="grid grid-cols-2 gap-2"><Field label="Email variations"><Input type="number" min={1} max={6} value={variations} onChange={(e) => setVariations(e.target.value)} /></Field><Field label="Sender"><Select value={senderId} onChange={(e) => setSenderId(e.target.value)}><option value="">{senders.length ? "Default" : "None configured"}</option>{senders.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select></Field></div>
        {!senders.length && <p className="text-[11px] text-warning">No sender profile – emails get a visible placeholder signature. <Link className="underline" href="/settings#outreach">Add one</Link></p>}
        <Field label="Temporary instructions (this generation only)"><Textarea rows={2} value={temp} onChange={(e) => setTemp(e.target.value)} placeholder="e.g. Keep it under 80 words and mention the study group." /></Field>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={tempMandatory} onChange={(e) => setTempMandatory(e.target.checked)} />Treat as mandatory</label>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={refine} onChange={(e) => setRefine(e.target.checked)} />Allow one bounded refinement round (max {limits.maxAiCalls} AI calls)</label>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />Regenerate (bypass cache)</label>
        <Button variant="primary" className="w-full" disabled={gen.pending || activeJob || !ctx.readiness.canGenerate || !kinds.length} onClick={start}>{gen.pending || activeJob ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}{activeJob ? "Generating…" : kinds.length > 1 ? "Generate outreach package" : "Generate"}</Button>
        <ErrorNote error={gen.error} />
        <p className="text-[11px] text-muted"><RefreshCw className="mr-1 inline h-3 w-3" />Drafts are never sent or auto-approved. DRY_RUN stays on.</p>
      </Section>
    </div>
  );
}
