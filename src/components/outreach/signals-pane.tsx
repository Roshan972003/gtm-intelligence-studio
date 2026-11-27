import { Badge, Card } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";
import type { DraftExtra, StudioContext } from "./types";

const TIER: Record<string, { label: string; tone: "success" | "neutral" | "warning" }> = { verified: { label: "verified by you", tone: "success" }, user_supplied: { label: "from you", tone: "neutral" }, source_backed: { label: "from a source", tone: "warning" } };
const H = ({ children }: { children: React.ReactNode }) => <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted">{children}</h4>;
const EVENT_LABEL: Record<string, string> = { gmail_sent: "Sent via Gmail", manually_sent: "Recorded as sent", copied: "Copied" };

/** Left pane of the workbench: what we know about this person and account, so the writer never has to leave the composer to remember why they are writing. Everything shown is already eligible for use. */
export function SignalsPane({ ctx, extra }: { ctx: StudioContext; extra: DraftExtra | null }) {
  const ev = ctx.evidence.slice(0, 5); const touches = (extra?.events ?? []).slice(0, 4);
  return (
    <aside className="space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto" aria-label="Account intelligence" data-testid="signals-pane">
      <Card className="space-y-3 p-4">
        <div><H>Account</H><p className="mt-1 text-[15px] font-semibold tracking-tight">{ctx.company?.name ?? "No company on file"}</p><p className="text-xs text-muted">{[ctx.company?.industry, ctx.company?.domain].filter(Boolean).join(" · ") || "No industry or website yet"}</p></div>
        <div><H>Person</H><p className="mt-1 text-[13px]">{ctx.prospect.displayName ?? "Unnamed"}{ctx.prospect.designation ? <span className="text-muted"> · {ctx.prospect.designation}</span> : null}</p></div>
        {ctx.primaryQuestion && <div><H>The one question</H><p className="mt-1 text-[13px]">{ctx.primaryQuestion}</p></div>}
      </Card>
      <Card className="space-y-2 p-4">
        <H>Why them, why now</H>
        {ctx.opportunities.length ? <ul className="space-y-2">{ctx.opportunities.map((o) => <li key={o.id} className="text-[13px]">{o.observation}</li>)}</ul> : <p className="text-xs text-muted">No conversation angles found yet. Run research to find some, or write a simple honest question.</p>}
        {!!ctx.hypotheses.length && <div className="border-t border-border pt-2"><p className="text-[11px] text-muted">Possibilities to ask about (never state as fact)</p><ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-muted">{ctx.hypotheses.map((h) => <li key={h.id}>{h.statement}</li>)}</ul></div>}
      </Card>
      <Card className="space-y-2 p-4">
        <H>Usable facts ({ctx.evidence.length})</H>
        {ev.length ? <ul className="space-y-2">{ev.map((e) => { const t = TIER[e.tier] ?? TIER.source_backed; return <li key={e.id} className="text-[13px]"><span>{e.claim}</span> <Badge tone={t.tone}>{t.label}</Badge></li>; })}</ul> : <p className="text-xs text-muted">No facts cleared for use. The email will be a plain, honest question.</p>}
      </Card>
      <Card className="space-y-2 p-4">
        <H>Past touches</H>
        {touches.length ? <ul className="space-y-1.5">{touches.map((t) => <li key={t.id} className="flex items-baseline justify-between gap-2 text-[13px]"><span>{EVENT_LABEL[t.type] ?? t.type}{t.subject ? <span className="text-muted"> · {t.subject}</span> : null}</span><span className="shrink-0 text-xs text-muted" data-metric>{formatDate(t.occurredAt)}</span></li>)}</ul> : <p className="text-xs text-muted">{ctx.history.priorOutreachRecorded ? "An earlier message was recorded for this person." : "Nobody has contacted this person yet."}</p>}
      </Card>
    </aside>
  );
}
