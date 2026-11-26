"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, ExternalLink, GitCompare, HelpCircle, Lightbulb, MessageCircleQuestion, ShieldAlert, ThumbsDown, Undo2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, Select } from "@/components/ui/primitives";
import { rejectFindingAction, resolveFactConflictAction, resolveFindingConflictAction, restoreFindingAction, verifyFindingAction } from "@/app/actions/research";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { ConfidenceBadge, FreshnessBadge, SimulatedBadge, VerificationBadge } from "./bits";
import { formatDate, cn } from "@/lib/utils";

export type Finding = {
  id: string; scope: string; area: string; category: string; claim: string; excerpt: string; evidenceClass: string; confidence: string; relevance: number; status: string; reasons: string[]; verification: string; verifiedBy: string | null; verifiedAt: Date | string | null;
  publicationDate: string | null; retrievedAt: Date | string; promptVersion: string | null; provider: string | null; model: string | null; simulated: boolean; conflictGroup: string | null; preferred: boolean; stale: boolean; conflicting: boolean; prospectId: string | null;
  source: { id: string; url: string; title: string | null; category: string; fetchedAt: Date | string | null; excluded: boolean; firstParty: boolean; origin: string } | null;
};
export type Item = { id: string; kind: string; payload: Record<string, unknown>; evidenceFindingIds: string[]; confidence: string | null; score: number | null; simulated: boolean; prospectId: string | null; createdAt: Date | string };

const AREA_LABEL: Record<string, string> = { company: "Company", marketing: "Marketing", signal: "Business signal", prospect: "Individual" };
const cat = (c: string) => c.replace(/_/g, " ");

export function FindingCard({ f, compact }: { f: Finding; compact?: boolean }) {
  const { run, pending, error } = useAction(); const [reason, setReason] = useState(false);
  return (
    <li id={`finding-${f.id}`} className={cn("rounded-lg border bg-surface p-3 text-[13px]", f.status === "flagged" ? "border-warning/50" : "border-border")}>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone="outline">{AREA_LABEL[f.area] ?? f.area}</Badge><Badge>{cat(f.category)}</Badge><ConfidenceBadge c={f.confidence} /><VerificationBadge v={f.verification} status={f.status} />
        {f.evidenceClass === "user_supplied" && <Badge tone="warning">User-supplied</Badge>}{f.simulated && <SimulatedBadge />}{f.conflicting && <Badge tone="warning"><GitCompare className="h-3 w-3" />Conflicting</Badge>}{f.preferred && <Badge tone="success">Preferred</Badge>}
        {f.source && <FreshnessBadge stale={f.stale} at={f.source.fetchedAt} />}{f.scope === "prospect" && <Badge tone="primary">Individual-specific</Badge>}
      </div>
      <p className="mt-1.5">{f.claim}</p>
      <blockquote className="mt-1.5 border-l-2 border-border-strong pl-2 text-xs text-muted">“{f.excerpt}”</blockquote>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
        {f.source ? <Link href={`/research/sources/${f.source.id}`} className="inline-flex items-center gap-1 underline">{f.source.title || f.source.url}<ExternalLink className="h-3 w-3" /></Link> : <span>No stored source</span>}
        {f.source?.fetchedAt && <span>retrieved {formatDate(new Date(f.source.fetchedAt).toISOString())}</span>}<span>{f.publicationDate ? `published ${f.publicationDate}` : "publication date not stated"}</span>
        {!compact && <span>relevance {f.relevance} · {f.provider}/{f.model} · {f.promptVersion}</span>}{f.verifiedBy && f.verifiedAt && <span>{f.verification} by {f.verifiedBy} {formatDate(new Date(f.verifiedAt).toISOString())}</span>}
      </div>
      {f.reasons.length > 0 && <ul className="mt-1.5 list-disc pl-4 text-[11px] text-warning">{f.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {f.verification !== "verified" && f.status !== "rejected" && <Button size="sm" disabled={pending} onClick={() => void run(() => verifyFindingAction(f.id))}><Check className="h-3.5 w-3.5" />Verify</Button>}
        {f.verification !== "rejected" ? <Button size="sm" variant="danger-ghost" disabled={pending} onClick={() => (reason ? void run(() => rejectFindingAction(f.id, "rejected from the research tab")) : setReason(true))}><ThumbsDown className="h-3.5 w-3.5" />{reason ? "Confirm reject" : "Reject"}</Button> : <Button size="sm" disabled={pending} onClick={() => void run(() => restoreFindingAction(f.id))}><Undo2 className="h-3.5 w-3.5" />Restore</Button>}
        {f.conflicting && !f.preferred && <Button size="sm" disabled={pending} onClick={() => void run(() => resolveFindingConflictAction(f.id))}>Prefer this value</Button>}
      </div>
      <ErrorNote error={error} />
    </li>
  );
}

export function FindingsPanel({ findings, hidden }: { findings: Finding[]; hidden: number }) {
  const [f, setF] = useState({ area: "", category: "", verification: "", confidence: "", source: "", fresh: "", prov: "" });
  const sources = useMemo(() => [...new Map(findings.filter((x) => x.source).map((x) => [x.source!.id, x.source!])).values()], [findings]);
  const cats = useMemo(() => [...new Set(findings.map((x) => x.category))].sort(), [findings]);
  const shown = findings.filter((x) => (!f.area || x.area === f.area) && (!f.category || x.category === f.category) && (!f.verification || (f.verification === "unverified" ? x.verification === "unverified" : x.verification === f.verification)) && (!f.confidence || x.confidence === f.confidence) && (!f.source || x.source?.id === f.source) && (!f.fresh || (f.fresh === "stale" ? x.stale : !x.stale)) && (!f.prov || (f.prov === "simulated" ? x.simulated : !x.simulated)));
  const sel = (k: keyof typeof f, label: string, opts: [string, string][]) => <Select aria-label={label} className="w-auto" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="">{label}: any</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>;
  if (!findings.length) return <EmptyState icon={<HelpCircle className="h-5 w-5" />} title="No evidence-backed findings yet">Start a research run or paste evidence. Unknown stays unknown: nothing is guessed to fill this list.</EmptyState>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {sel("area", "Category group", [["company", "Company"], ["marketing", "Marketing"], ["signal", "Business signals"], ["prospect", "Individual"]])}{sel("category", "Finding type", cats.map((c) => [c, cat(c)]))}
        {sel("verification", "Verification", [["unverified", "Unverified"], ["verified", "Verified"]])}{sel("confidence", "Confidence", [["high", "High"], ["medium", "Medium"], ["low", "Low"]])}
        {sel("source", "Source", sources.map((s) => [s.id, (s.title || s.url).slice(0, 40)]))}{sel("fresh", "Freshness", [["fresh", "Fresh"], ["stale", "Stale"]])}{sel("prov", "Provenance", [["real", "Real"], ["simulated", "Simulated"]])}
        <span className="text-xs text-muted">{shown.length} of {findings.length}</span>
      </div>
      {hidden > 0 && <p className="text-xs text-muted">{hidden} finding(s) from excluded sources are hidden.</p>}
      <ul className="space-y-2">{shown.map((x) => <FindingCard key={x.id} f={x} />)}</ul>
    </div>
  );
}

export function ConflictsPanel({ groups }: { groups: [string, Finding[]][] }) {
  if (!groups.length) return <p className="text-[13px] text-muted">No contradictory evidence detected between accepted findings.</p>;
  return <div className="space-y-4">{groups.map(([g, list]) => <Card key={g} className="space-y-2 p-3"><div className="flex items-center gap-2 text-sm font-medium"><GitCompare className="h-4 w-4 text-warning" />Conflicting {cat(g.split(":")[1])} claims <span className="text-xs font-normal text-muted">({g.split(":")[0]})</span></div><p className="text-xs text-muted">Different sources say different things. Choose a preferred value; every claim and its evidence is kept.</p><ul className="space-y-2">{list.map((x) => <FindingCard key={x.id} f={x} compact />)}</ul></Card>)}</div>;
}

const INTENT: Record<string, string> = { workflow_understanding: "Workflow understanding", problem_discovery: "Problem discovery", existing_tools: "Existing tools", ai_adoption: "AI adoption", automation_opportunities: "Automation opportunities", human_oversight: "Human oversight", operational_bottlenecks: "Operational bottlenecks", product_validation: "Product validation" };
const evid = (ids: string[], map: Map<string, Finding>) => ids.map((id) => map.get(id)).filter(Boolean) as Finding[];
function Evidence({ ids, map }: { ids: string[]; map: Map<string, Finding> }) {
  const fs = evid(ids, map); if (!fs.length) return <p className="text-[11px] text-muted">No specific evidence cited (general exploratory).</p>;
  return <details className="text-[11px]"><summary className="cursor-pointer text-muted">Evidence ({fs.length})</summary><ul className="mt-1 space-y-1">{fs.map((f) => <li key={f.id} className="rounded bg-subtle p-1.5"><span className="font-medium">{f.claim}</span><div className="text-muted">“{f.excerpt.slice(0, 160)}” {f.source && <Link className="underline" href={`/research/sources/${f.source.id}`}>source</Link>}</div></li>)}</ul></details>;
}
export function IntelItems({ items, findings, prospectId }: { items: { hypotheses: Item[]; opportunities: Item[]; questions: Item[]; avoid: Item[] }; findings: Finding[]; prospectId?: string }) {
  const map = useMemo(() => new Map(findings.map((f) => [f.id, f])), [findings]);
  const scopeBadge = (it: Item, scope?: string) => <Badge tone={scope === "prospect" || (prospectId && it.prospectId === prospectId) ? "primary" : "outline"}>{scope === "prospect" || (prospectId && it.prospectId === prospectId) ? "Individual-specific" : "Company-level"}</Badge>;
  const any = items.hypotheses.length + items.opportunities.length + items.questions.length + items.avoid.length;
  if (!any) return <EmptyState icon={<Lightbulb className="h-5 w-5" />} title="No personalisation intelligence yet">Hypotheses and opportunities are generated only when accepted evidence supports them. Thin evidence returns nothing rather than forcing output.</EmptyState>;
  return (
    <div className="space-y-6">
      <section><h4 className="mb-2 flex items-center gap-1.5 text-sm font-medium"><Lightbulb className="h-4 w-4" />Personalisation opportunities <span className="text-xs font-normal text-muted">ranked by evidence strength, relevance, specificity, recency, discovery fit, conversation potential and over-claim risk – an internal heuristic</span></h4>
        {items.opportunities.length === 0 ? <p className="text-[13px] text-muted">None validated.</p> : <ol className="space-y-2">{items.opportunities.map((it, i) => { const p = it.payload as { scope: string; observation: string; whyRelevant: string; persona: string; discoveryRelevance: string; conversationStarter: string; overclaimRisk: string; suitableForExternalUse: boolean; general: boolean }; return (
          <li key={it.id} className="rounded-lg border border-border bg-surface p-3 text-[13px]"><div className="flex flex-wrap items-center gap-1.5"><span className="font-mono text-xs text-muted">#{i + 1}</span>{scopeBadge(it, p.scope)}<Badge tone="outline">score {it.score}</Badge><Badge tone={p.overclaimRisk === "low" ? "success" : p.overclaimRisk === "medium" ? "warning" : "danger"}>over-claim risk {p.overclaimRisk}</Badge><Badge tone={p.suitableForExternalUse ? "success" : "neutral"}>{p.suitableForExternalUse ? "Suitable for external use" : "Internal context only"}</Badge>{p.general && <Badge tone="outline">general (no discovery objectives)</Badge>}{it.simulated && <SimulatedBadge />}</div>
            <p className="mt-1.5 font-medium">{p.observation}</p><p className="text-xs text-muted">Why relevant: {p.whyRelevant} · Persona: {p.persona} · Discovery: {p.discoveryRelevance}</p><p className="mt-1 text-xs">Conversation angle: {p.conversationStarter}</p><Evidence ids={it.evidenceFindingIds} map={map} /></li>); })}</ol>}</section>
      <section><h4 className="mb-2 flex items-center gap-1.5 text-sm font-medium"><HelpCircle className="h-4 w-4" />Marketing workflow hypotheses <span className="text-xs font-normal text-muted">unvalidated possibilities, never confirmed problems</span></h4>
        {items.hypotheses.length === 0 ? <p className="text-[13px] text-muted">None – evidence is not sufficient, or nothing met the validation rules.</p> : <ul className="space-y-2">{items.hypotheses.map((it) => { const p = it.payload as { statement: string; category: string; reasoning: string; persona: string; alternativeExplanation: string; missingInformation: string[]; question: string }; return (
          <li key={it.id} className="rounded-lg border border-border bg-surface p-3 text-[13px]"><div className="flex flex-wrap items-center gap-1.5">{scopeBadge(it)}<Badge>{cat(p.category)}</Badge><Badge tone="neutral">{it.confidence} confidence · hypothesis</Badge><Badge tone="outline">{p.persona}</Badge>{it.simulated && <SimulatedBadge />}</div>
            <p className="mt-1.5 font-medium">{p.statement}</p><p className="text-xs text-muted">Reasoning: {p.reasoning}</p><p className="text-xs text-muted">Alternative explanation: {p.alternativeExplanation}</p><p className="text-xs text-muted">Missing information: {p.missingInformation.join("; ")}</p><p className="mt-1 text-xs"><b>Neutral question:</b> {p.question}</p><Evidence ids={it.evidenceFindingIds} map={map} /></li>); })}</ul>}</section>
      <section><h4 className="mb-2 flex items-center gap-1.5 text-sm font-medium"><MessageCircleQuestion className="h-4 w-4" />Discovery question candidates</h4>
        {items.questions.length === 0 ? <p className="text-[13px] text-muted">None.</p> : <ul className="space-y-2">{items.questions.map((it) => { const p = it.payload as { text: string; intent: string; minimalEffort: boolean; rationale: string; generalExploratory: boolean }; return (
          <li key={it.id} className="rounded-lg border border-border bg-surface p-3 text-[13px]"><div className="flex flex-wrap items-center gap-1.5"><Badge>{INTENT[p.intent] ?? p.intent}</Badge>{p.minimalEffort && <Badge tone="success">Easy to answer</Badge>}{p.generalExploratory && <Badge tone="outline">General exploratory suggestion</Badge>}{it.simulated && <SimulatedBadge />}</div><p className="mt-1.5 font-medium">{p.text}</p><p className="text-xs text-muted">{p.rationale}</p><Evidence ids={it.evidenceFindingIds} map={map} /></li>); })}</ul>}</section>
      {items.avoid.length > 0 && <section><h4 className="mb-2 flex items-center gap-1.5 text-sm font-medium"><ShieldAlert className="h-4 w-4" />Topics to avoid (insufficient evidence)</h4><ul className="list-disc space-y-1 pl-5 text-[13px]">{items.avoid.map((it) => { const p = it.payload as { topic: string; reason: string }; return <li key={it.id}><b>{p.topic}</b> – <span className="text-muted">{p.reason}</span></li>; })}</ul></section>}
    </div>
  );
}

export function FactResolveButton({ factId }: { factId: string }) { const { run, pending, error } = useAction(); return <><Button size="sm" disabled={pending} onClick={() => void run(() => resolveFactConflictAction(factId))}>Prefer this value</Button><ErrorNote error={error} /></>; }
export { AlertTriangle };
