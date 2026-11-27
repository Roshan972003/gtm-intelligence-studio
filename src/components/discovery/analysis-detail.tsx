import { Badge } from "@/components/ui/primitives";

export type Detail = {
  workflow?: { step: string; quote: string | null }[]; painDetails?: { pain: string; intensity: string; workaround?: string | null; trigger?: string | null; quote: string | null }[];
  crm?: { usesAny: string; tools: string[]; loves: { point: string; quote: string | null }[]; frictions: { point: string; quote: string | null }[] } | null;
  fit?: { level: string; reasoning: string; whereWeMightFit: string[]; risksOrGaps: string[] } | null; signals?: { urgency: string; openness: string; decisionContext?: string | null } | null; keyQuotes?: string[];
};
export type QA = { question: string; status: string; summary: string; quote: string | null; verified: boolean };
const FIT_TONE: Record<string, "success" | "primary" | "neutral" | "warning"> = { strong: "success", possible: "primary", weak: "warning", unclear: "neutral" };
const INTENSITY_TONE: Record<string, "danger" | "warning" | "neutral"> = { strong: "danger", moderate: "warning", mild: "neutral" };
const Quote = ({ q }: { q: string | null }) => (q ? <blockquote className="mt-1 border-l-2 border-primary pl-2 text-xs text-muted">Customer said: “{q}”</blockquote> : <span className="ml-1 text-xs text-muted">(our reading – no direct quote)</span>);
const H = ({ children }: { children: React.ReactNode }) => <h5 className="text-xs font-semibold uppercase tracking-wide text-muted">{children}</h5>;

/** Depth on top of the basic findings. Quotes shown here were verified verbatim against the customer's own words; everything else is labelled as our reading. */
export function AnalysisDetail({ detail, answers }: { detail: Detail | null; answers: QA[] }) {
  if (!detail && !answers.length) return null;
  const d = detail ?? {};
  return (
    <div className="space-y-4" data-testid="analysis-detail">
      {d.fit && (
        <div className="space-y-2 rounded-xl bg-subtle/70 p-3.5">
          <div className="flex flex-wrap items-center gap-2"><H>Where we might fit</H><Badge tone={FIT_TONE[d.fit.level] ?? "neutral"}>{d.fit.level} fit signal</Badge>{d.signals && <><Badge tone="neutral">urgency: {d.signals.urgency}</Badge><Badge tone="neutral">openness: {d.signals.openness}</Badge></>}</div>
          <p className="text-[13px]">{d.fit.reasoning}</p>
          {!!d.fit.whereWeMightFit.length && <ul className="list-disc space-y-0.5 pl-5 text-[13px]">{d.fit.whereWeMightFit.map((x) => <li key={x}>{x}</li>)}</ul>}
          {!!d.fit.risksOrGaps.length && <div><p className="text-xs font-medium">Gaps and risks</p><ul className="list-disc pl-5 text-xs text-muted">{d.fit.risksOrGaps.map((x) => <li key={x}>{x}</li>)}</ul></div>}
          {d.signals?.decisionContext && <p className="text-xs text-muted">How they decide: {d.signals.decisionContext}</p>}
          <p className="text-[11px] text-muted">This is our interpretation of what they said, not something they told us.</p>
        </div>)}
      {d.crm && d.crm.usesAny !== "unclear" && (
        <div className="space-y-2 rounded-2xl bg-subtle/70 p-3.5" data-testid="crm-answer"><div className="flex flex-wrap items-center gap-2"><H>Marketing CRM</H><Badge tone={d.crm.usesAny === "yes" ? "success" : "warning"}>{d.crm.usesAny === "yes" ? "uses one" : "uses none"}</Badge>{d.crm.tools.map((t) => <Badge key={t} tone="neutral">{t}</Badge>)}</div>
          {!!d.crm.loves.length && <div><p className="text-xs font-medium">What they love</p><ul className="mt-0.5 space-y-1 text-[13px]">{d.crm.loves.map((x, i) => <li key={i}>{x.point}<Quote q={x.quote} /></li>)}</ul></div>}
          {!!d.crm.frictions.length && <div><p className="text-xs font-medium">{d.crm.usesAny === "yes" ? "Where the friction is" : "What is in the way"}</p><ul className="mt-0.5 space-y-1 text-[13px]">{d.crm.frictions.map((x, i) => <li key={i}>{x.point}<Quote q={x.quote} /></li>)}</ul></div>}</div>)}
      {!!d.workflow?.length && <div><H>How they work today</H><ol className="mt-1 list-decimal space-y-1.5 pl-5 text-[13px]">{d.workflow.map((w, i) => <li key={i}>{w.step}<Quote q={w.quote} /></li>)}</ol></div>}
      {!!d.painDetails?.length && <div><H>What hurts, and how much</H><ul className="mt-1 space-y-2">{d.painDetails.map((p, i) => <li key={i} className="text-[13px]"><div className="flex flex-wrap items-center gap-2"><span>{p.pain}</span><Badge tone={INTENSITY_TONE[p.intensity] ?? "neutral"}>{p.intensity}</Badge></div>{p.workaround && <p className="text-xs text-muted">Workaround today: {p.workaround}</p>}{p.trigger && <p className="text-xs text-muted">Shows up when: {p.trigger}</p>}<Quote q={p.quote} /></li>)}</ul></div>}
      {!!answers.length && <div data-testid="question-coverage"><H>Your discovery questions</H><ul className="mt-1 space-y-1.5">{answers.map((a) => <li key={a.question} className="text-[13px]"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{a.question}</span><Badge tone={a.status === "not_answered" ? "neutral" : a.verified ? "success" : "warning"}>{a.status === "not_answered" ? "not answered" : a.verified ? a.status : `${a.status} · unverified`}</Badge></div>{a.summary && a.status !== "not_answered" && <p className="text-xs text-muted">{a.summary}</p>}{a.quote && <Quote q={a.quote} />}</li>)}</ul></div>}
      {!!d.keyQuotes?.length && <div><H>Their words worth keeping</H><ul className="mt-1 space-y-1">{d.keyQuotes.map((q) => <li key={q}><blockquote className="border-l-2 border-primary pl-2 text-[13px] italic">“{q}”</blockquote></li>)}</ul></div>}
    </div>
  );
}
