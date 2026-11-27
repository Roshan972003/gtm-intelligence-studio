"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, ListChecks, Loader2 } from "lucide-react";
import { Button, Card, IconChip } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { startGenerationAction } from "@/app/actions/outreach";
import { formatDate } from "@/lib/utils";

type Review = { prospectId: string; draftId: string; name: string; company: string | null; status: string };
type FollowUp = { prospectId: string; name: string; company: string | null; sentAt: string; daysAgo: number; subject: string | null };

/** What needs a person today: drafts to read and approve, and follow-ups that are due. Nothing here sends anything. */
export function Attention({ review, followUps }: { review: Review[]; followUps: FollowUp[] }) {
  const router = useRouter(); const a = useAction();
  if (!review.length && !followUps.length) return null;
  const draft = (id: string) => void a.run(() => startGenerationAction({ prospectId: id, kinds: ["email_followup"] }), { refresh: false, onOk: (r) => { if (r.blocked) a.setError(r.blocked); else router.push(`/outreach?prospect=${id}&started=1`); } });
  return (
    <section className="grid gap-4 md:grid-cols-2" aria-label="Needs your attention" data-testid="attention">
      {!!review.length && (
        <Card className="space-y-3 p-5"><div className="flex items-center gap-3"><IconChip><ListChecks className="h-4 w-4" /></IconChip><div><h3 className="text-sm font-medium">Drafts to review</h3><p className="text-xs text-muted" data-metric>{review.length} waiting for you</p></div></div>
          <ul className="space-y-1 text-[13px]">{review.slice(0, 4).map((r) => <li key={r.draftId} className="flex items-center justify-between gap-2"><span className="truncate">{r.name}{r.company ? <span className="text-muted"> · {r.company}</span> : null}</span><Link className="shrink-0 text-xs underline" href={`/outreach?prospect=${r.prospectId}&draft=${r.draftId}`}>Open</Link></li>)}</ul>
          <Link href={`/outreach?prospect=${review[0].prospectId}&draft=${review[0].draftId}`} className="inline-flex h-9 items-center rounded-full bg-primary px-4 text-[13px] font-medium text-primary-fg">Review next</Link></Card>)}
      {!!followUps.length && (
        <Card className="space-y-3 p-5"><div className="flex items-center gap-3"><IconChip><CalendarClock className="h-4 w-4" /></IconChip><div><h3 className="text-sm font-medium">Follow-ups due</h3><p className="text-xs text-muted" data-metric>{followUps.length} with no reply yet · one follow-up each, never more</p></div></div>
          <ul className="space-y-2 text-[13px]">{followUps.slice(0, 5).map((f) => <li key={f.prospectId} className="flex items-center justify-between gap-2"><span className="min-w-0"><span className="block truncate">{f.name}{f.company ? <span className="text-muted"> · {f.company}</span> : null}</span><span className="block text-xs text-muted" data-metric>emailed {formatDate(f.sentAt)} · {f.daysAgo} days ago</span></span><Button size="sm" disabled={a.pending} onClick={() => draft(f.prospectId)}>{a.pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}Draft follow-up</Button></li>)}</ul><ErrorNote error={a.error} /></Card>)}
    </section>
  );
}
