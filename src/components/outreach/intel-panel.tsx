"use client";
import { useState } from "react";
import { Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import { Badge, Button } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { restoreVersionAction, runCriticAction } from "@/app/actions/outreach";
import { DIMENSIONS, DIMENSION_LABELS } from "@/lib/outreach/score";
import { formatDate } from "@/lib/utils";
import { Bar, DraftStatusBadge, ScoreMeter, Section, SeverityIcon, SOURCE_LABEL, TierBadge } from "./bits";
import type { DraftExtra, DraftView, Limits, StudioContext } from "./types";

const CLAIM_LABEL: Record<string, string> = { recipient_fact: "Recipient fact", company_fact: "Company fact", sender_fact: "Sender fact (configured)", product_statement: "Configured product statement", hypothesis: "Hypothesis", opinion: "Opinion", general: "General language", question: "Question", greeting: "Greeting", closing: "Closing" };
const STATUS: Record<string, string> = { supported: "Supported", needs_review: "Needs your review", unsupported: "Unsupported", not_applicable: "No source needed" };

export function IntelPanel({ d, extra, ctx, limits, inspected }: { d: DraftView | null; extra: DraftExtra | null; ctx: StudioContext; limits: Limits; inspected: number | null }) {
  const act = useAction(); const [tab, setTab] = useState<"quality" | "claims" | "versions">("quality");
  if (!d) return <p className="rounded-md border border-dashed border-border-strong p-6 text-center text-[13px] text-muted">Select or generate a draft to see its quality evaluation, claim-level evidence and version history.</p>;
  const v = d.current; const ev = v.evaluation; const claim = inspected !== null ? ev?.mappings[inspected] : null; const evById = new Map(ctx.evidence.map((e) => [e.id, e]));
  return (
    <div className="space-y-3" data-testid="intel-panel">
      <div role="tablist" aria-label="Intelligence views" className="inline-flex rounded-md border border-border p-0.5 text-xs">{([["quality", "Quality"], ["claims", "Claims & evidence"], ["versions", "Versions"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`cursor-pointer rounded px-2.5 py-1 ${tab === k ? "bg-primary-soft font-medium text-primary" : "text-muted"}`}>{l}</button>)}</div>
      {claim && (
        <div className="space-y-1.5 rounded-md border border-primary/40 bg-primary-soft/40 p-2.5 text-xs" data-testid="claim-inspector">
          <div className="flex flex-wrap items-center gap-1.5"><b>Claim inspector</b><Badge tone="outline">{CLAIM_LABEL[claim.type] ?? claim.type}</Badge><Badge tone={claim.status === "supported" ? "success" : claim.status === "unsupported" ? "danger" : claim.status === "needs_review" ? "warning" : "neutral"}>{STATUS[claim.status]}</Badge></div>
          <p className="italic">“{claim.sentence}”</p>
          {claim.alignment !== null && <p>Wording alignment with evidence: <b>{Math.round(claim.alignment * 100)}%</b> (lexical heuristic – not proof)</p>}
          {claim.limitations.map((l) => <p key={l} className="text-warning">• {l}</p>)}
          {claim.evidenceIds.length ? claim.evidenceIds.map((id) => { const e = evById.get(id); return e ? <div key={id} className="rounded border border-border bg-surface p-1.5"><TierBadge tier={e.tier} /><p className="mt-1">“{e.excerpt}”</p>{e.sourceUrl ? <a className="underline" href={e.sourceUrl} target="_blank" rel="noopener noreferrer">{e.sourceTitle ?? e.sourceUrl}</a> : <span className="text-muted">{e.sourceTitle}</span>}</div> : <p key={id} className="text-danger">Cited evidence is no longer eligible.</p>; }) : <p className="text-muted">{claim.type === "question" || claim.type === "general" || claim.type === "greeting" || claim.type === "closing" ? "No external source is needed for this kind of sentence." : "No evidence is mapped to this sentence."}</p>}
          <p className="text-[11px] text-muted">Research citations are internal only and never appear in the sent message.</p>
        </div>
      )}
      {tab === "quality" && ev && (
        <div className="space-y-3">
          <ScoreMeter score={ev.score} threshold={limits.threshold} blocking={ev.blocking} />
          <div className="space-y-1.5">{DIMENSIONS.map((k) => <Bar key={k} label={DIMENSION_LABELS[k]} points={ev.dims[k].points} max={ev.dims[k].max} note={ev.dims[k].note} />)}</div>
          <p className="text-[11px] text-muted">{ev.disclaimer}</p>
          <Section title={`Hard failures (${ev.hardFailures.length})`}>{ev.hardFailures.length ? <ul className="space-y-1">{ev.hardFailures.map((h, i) => <li key={i} className="flex gap-1.5 text-xs"><SeverityIcon s="hard" /><span>{h.message}{h.fix && <span className="text-muted"> → {h.fix}</span>}</span></li>)}</ul> : <p className="flex items-center gap-1.5 text-xs text-success"><ShieldCheck className="h-3.5 w-3.5" />None found</p>}</Section>
          <Section title={`Warnings & suggestions (${ev.softWarnings.length})`}><ul className="space-y-1">{ev.softWarnings.map((w, i) => <li key={i} className="flex gap-1.5 text-xs"><SeverityIcon s="soft" /><span>{w.message}{w.fix && <span className="text-muted"> → {w.fix}</span>}</span></li>)}{!ev.softWarnings.length && <li className="text-xs text-muted">None</li>}</ul></Section>
          <Section title="Personalisation assessment">
            <ul className="space-y-0.5 text-xs">
              <li>Substitution test: {ev.personalisation.limitedEvidence ? <Badge tone="outline">Limited evidence – not forced</Badge> : ev.personalisation.substitutionPassed ? <Badge tone="success">Passed</Badge> : <Badge tone="warning">Reads as generic</Badge>}</li>
              {!!ev.personalisation.specificTerms.length && <li className="text-muted">Specific terms: {ev.personalisation.specificTerms.join(", ")}</li>}
              {ev.personalisation.ai && <><li>Meaningful recipient-specific observation: <b>{ev.personalisation.ai.meaningfulObservation ? "yes" : "no"}</b></li><li>Relevant to the discovery objective: <b>{ev.personalisation.ai.relevantToObjective ? "yes" : "no"}</b></li><li>Question fits the role: <b>{ev.personalisation.ai.questionFitsRole ? "yes" : "no"}</b></li><li>Generic compliment: <b>{ev.personalisation.ai.genericCompliment ? "yes" : "no"}</b> · repeats known info: <b>{ev.personalisation.ai.repeatsKnownInfo ? "yes" : "no"}</b></li>{ev.personalisation.ai.notes && <li className="text-muted">{ev.personalisation.ai.notes}</li>}</>}
            </ul>
          </Section>
          <Section title="Discovery question">
            <p className="text-xs">{v.primaryQuestion ? <>“{v.primaryQuestion}”</> : <span className="text-muted">No primary question recorded.</span>}</p>
            {v.discoveryObjective && <p className="text-[11px] text-muted">Objective: {v.discoveryObjective}</p>}
            {ctx.primaryQuestion && <p className="text-[11px] text-muted">{ctx.questions.find((q) => q.text === ctx.primaryQuestion)?.reasons.join(" · ")}</p>}
          </Section>
          <Section title="Why this approach / potential weaknesses">
            {v.strategy && <p className="text-xs"><Badge tone="primary">{v.strategy.replace(/_/g, " ")}</Badge></p>}{v.rationale && <p className="text-xs">{v.rationale}</p>}
            <ul className="list-disc pl-4 text-xs text-muted">{v.weaknesses.map((w) => <li key={w}>{w}</li>)}</ul>
          </Section>
          <Section title="Independent AI critic" hint={<Button size="sm" disabled={act.pending} onClick={() => void act.run(() => runCriticAction(d.id))}>{act.pending && <Loader2 className="h-3 w-3 animate-spin" />}{ev.critic.ran ? "Re-run critic" : "Run critic"}</Button>}>
            <p className="text-xs text-muted">{ev.critic.summary}{ev.critic.simulated && " (SIMULATED critic)"}</p>{ev.critic.humanReview.map((h) => <p key={h} className="text-xs text-warning">• Review: {h}</p>)}<ErrorNote error={act.error} />
          </Section>
        </div>
      )}
      {tab === "claims" && ev && (
        <div className="space-y-2">
          <p className="text-[11px] text-muted">Every sentence, mapped to its evidence tier. Not every sentence needs a source – questions, greetings and opinions are handled appropriately.</p>
          <ul className="space-y-1.5">{ev.mappings.map((m, i) => (<li key={i} className="rounded-md border border-border p-1.5 text-xs"><div className="flex flex-wrap items-center gap-1"><Badge tone="outline">{CLAIM_LABEL[m.type] ?? m.type}</Badge><Badge tone={m.status === "supported" ? "success" : m.status === "unsupported" ? "danger" : m.status === "needs_review" ? "warning" : "neutral"}>{STATUS[m.status]}</Badge>{m.tiers.map((t) => <TierBadge key={t} tier={t} />)}</div><p className="mt-1">{m.sentence}</p>{m.limitations.map((l) => <p key={l} className="text-warning">• {l}</p>)}</li>))}</ul>
          <Section title="Instruction compliance">
            <p className="text-xs">{extra?.pkg?.instructionSnapshot?.draftTesting ? <Badge tone="danger">Generated with unpublished DRAFT instructions</Badge> : <Badge tone="success">Published v{extra?.pkg?.instructionSnapshot?.published?.number ?? v.instructionVersion ?? "–"}</Badge>}</p>
            <p className="text-[11px] text-muted">{extra?.pkg?.instructionSnapshot?.blockIds.length ?? 0} instruction block(s) applied{extra?.pkg?.instructionSnapshot?.temporary && " · temporary instructions used"}.</p>
            {extra?.pkg?.instructionSnapshot?.unchecked.map((u) => <p key={u.source} className="text-[11px] text-warning">Not mechanically checkable (AI-reviewed only): {u.source} – “{u.text}”</p>)}
          </Section>
        </div>
      )}
      {tab === "versions" && (
        <div className="space-y-2">
          <ul className="space-y-1.5">{(extra?.versions ?? []).map((x) => (<li key={x.id} className="flex items-start justify-between gap-2 rounded-md border border-border p-1.5 text-xs"><div><div className="flex items-center gap-1.5"><b>v{x.number}</b><span>{SOURCE_LABEL[x.source] ?? x.source}</span>{x.id === v.id && <Badge tone="primary">current</Badge>}{x.blocking && <Badge tone="danger">blocked</Badge>}</div><div className="text-muted">{formatDate(x.createdAt)} · score {x.score ?? "–"} · {x.createdBy}</div>{x.note && <div className="text-muted">{x.note}</div>}</div>{x.id !== v.id && <Button size="sm" disabled={act.pending} onClick={() => void act.run(() => restoreVersionAction(d.id, x.id))}><RotateCcw className="h-3 w-3" />Restore</Button>}</li>))}</ul>
          <ErrorNote error={act.error} />
          <Section title="Approval history"><ul className="space-y-1 text-xs">{(extra?.approvals ?? []).map((a) => <li key={a.id}>{a.decision} · {formatDate(a.decidedAt)}{a.reason && <> – “{a.reason}”</>}{a.invalidatedAt && <span className="text-danger"> · invalidated: {a.invalidatedReason}</span>}</li>)}{!extra?.approvals.length && <li className="text-muted">No decisions yet.</li>}</ul></Section>
          <Section title="Outreach log (manual)"><ul className="space-y-1 text-xs">{(extra?.events ?? []).map((e) => <li key={e.id}>{e.type === "manually_sent" ? "Reported sent manually" : "Copied"} · {formatDate(e.occurredAt)}{e.editedAfterApproval && " · content differed from the approved text"}{e.notes && ` · ${e.notes}`}</li>)}{!extra?.events.length && <li className="text-muted">Nothing recorded. This app has not sent anything.</li>}</ul></Section>
        </div>
      )}
      <Section title="AI usage for this package">
        {extra?.pkg?.counters ? <p className="text-xs text-muted">{extra.pkg.counters.aiCalls} AI call(s) (budget {extra.pkg.counters.budget}) · {extra.pkg.counters.aiCacheHits} cache hit(s) · {extra.pkg.counters.inputTokens + extra.pkg.counters.outputTokens} tokens · cost {extra.pkg.counters.costUsd === null ? "unknown (no pricing configured)" : `$${extra.pkg.counters.costUsd.toFixed(4)}`}<br />{extra.pkg.provider}/{extra.pkg.model}{extra.pkg.simulated && <> <Badge tone="warning">Simulated</Badge></>}</p> : <p className="text-xs text-muted">No usage recorded for this draft.</p>}
        {extra?.pkg?.notes.map((n) => <p key={n} className="text-[11px] text-muted">• {n}</p>)}
      </Section>
      <Section title="Approval status"><div className="flex flex-wrap items-center gap-1.5 text-xs"><DraftStatusBadge status={d.status} />{d.approval.state === "approved" && <Badge tone="success">Valid</Badge>}{d.approval.state === "stale" && <Badge tone="danger">Stale – recheck</Badge>}</div></Section>
    </div>
  );
}
