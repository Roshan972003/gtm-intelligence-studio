import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { isDomainError } from "@/server/services/errors";
import { listProspects } from "@/server/services/prospects";
import { parseProspectQuery } from "@/lib/crm/list-query";
import { outreachStats, studioContext, listLibrary } from "@/server/outreach/queries";
import { studioData } from "@/server/outreach/views";
import { Studio } from "@/components/outreach/studio";
import { DraftStatusBadge, SimBadge } from "@/components/outreach/bits";
import { Badge, Card } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";
import { ASSET_KINDS, type AssetKind } from "@/lib/outreach/schemas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Outreach Studio" };
type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function OutreachPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams; const c = await getContext(); const prospectId = one(sp.prospect);
  if (prospectId) {
    if (!/^[0-9a-f-]{36}$/i.test(prospectId)) notFound();
    let loaded: [Awaited<ReturnType<typeof studioContext>>, Awaited<ReturnType<typeof studioData>>];
    try { loaded = await Promise.all([studioContext(c, { prospectId }), studioData(c, prospectId, one(sp.draft) ?? null)]); } catch (e) { if (isDomainError(e)) notFound(); throw e; }
    const [ctx, data] = loaded; const kinds = (one(sp.kinds) ?? "").split(",").filter((k): k is AssetKind => (ASSET_KINDS as readonly string[]).includes(k));
    return <Studio initialKinds={kinds} ctx={ctx} drafts={data.drafts} selectedId={data.selectedId} extra={data.extra} senders={data.senders} limits={data.limits} job={data.job} />;
  }
  const q = one(sp.q) ?? ""; const [list, stats, recent] = await Promise.all([listProspects(c, parseProspectQuery({ q, pageSize: "12", sort: "updated", dir: "desc" })), outreachStats(c), listLibrary(c, { limit: 6 })]);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold tracking-tight">Outreach Studio</h2><Badge tone="success">DRY_RUN · nothing is sent</Badge><div className="ml-auto flex gap-3 text-xs"><Link className="underline" href="/outreach/library">Library</Link><Link className="underline" href="/outreach/bulk">Bulk drafts</Link></div></div>
      <p className="max-w-3xl text-[13px] text-muted">Evidence-backed email and LinkedIn drafts for customer discovery. Choose a prospect to see readiness, eligible evidence, applicable instructions and generate drafts. Every draft needs your explicit approval and this app never sends anything.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[["Ready for generation", stats.readyForGeneration, "Active prospects with a contact channel, not suppressed, no drafts yet"], ["Drafts needing review", stats.requireReview, ""], ["Approved", stats.approved, ""], ["Manually reported sent", stats.manuallySent, "Delivery/replies are not tracked yet"]].map(([l, v, h]) => <Card key={String(l)} className="p-3"><div className="text-[11px] text-muted">{l}</div><div className="text-2xl font-semibold tabular-nums">{v}</div>{h ? <div className="text-[11px] text-muted">{h}</div> : null}</Card>)}</div>
      <section className="space-y-2"><div className="flex items-end justify-between gap-3"><h3 className="text-sm font-medium">Choose a prospect</h3><form className="flex gap-2" action="/outreach"><input name="q" defaultValue={q} aria-label="Search prospects" placeholder="Search prospects…" className="h-8 rounded-md border border-border-strong bg-surface px-2 text-xs" /><button className="h-8 cursor-pointer rounded-md border border-border-strong px-2 text-xs hover:bg-subtle">Search</button></form></div>
        <Card className="divide-y divide-border">{list.rows.map((p) => <Link key={p.id} href={`/outreach?prospect=${p.id}`} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px] hover:bg-subtle" data-testid="prospect-row"><span className="font-medium">{p.displayName ?? p.email}</span><span className="text-xs text-muted">{[p.designation, p.companyName].filter(Boolean).join(" · ")}</span>{p.suppressed && <Badge tone="danger">Suppressed</Badge>}<Badge tone="outline" className="ml-auto">{p.engagementStatus.replace(/_/g, " ")}</Badge></Link>)}{!list.rows.length && <p className="p-4 text-center text-xs text-muted">No prospects found. Add one with Quick Add.</p>}</Card></section>
      {!!recent.length && <section className="space-y-2"><h3 className="text-sm font-medium">Recent drafts</h3><Card className="divide-y divide-border">{recent.map((d) => <Link key={d.id} href={`/outreach?prospect=${d.prospectId}&draft=${d.id}`} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px] hover:bg-subtle"><span className="font-medium">{d.prospectName}</span><span className="text-xs text-muted">{d.channel} · {d.current.subject ?? d.current.body.slice(0, 50)}</span><DraftStatusBadge status={d.status} />{d.simulated && <SimBadge />}<span className="ml-auto text-xs text-muted">{formatDate(d.createdAt.toISOString())}</span></Link>)}</Card></section>}
    </div>
  );
}
