import Link from "next/link";
import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { listLibrary, type LibraryFilters } from "@/server/outreach/queries";
import { listCampaigns } from "@/server/services/campaigns";
import { LibraryTable } from "@/components/outreach/library";
import { Badge } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Outreach Library" };
type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
const SEL = "h-8 rounded-md border border-border-strong bg-surface px-2 text-xs";

export default async function LibraryPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams; const c = await getContext();
  const f: LibraryFilters = { q: one(sp.q), channel: one(sp.channel), strategy: one(sp.strategy), quality: one(sp.quality) as LibraryFilters["quality"], status: one(sp.status), outreachState: one(sp.outreachState), campaignId: one(sp.campaign), from: one(sp.from), to: one(sp.to), instructionVersion: one(sp.instr) ? Number(one(sp.instr)) : undefined, includeArchived: one(sp.archived) === "1", prospectId: one(sp.prospect), companyId: one(sp.company), limit: 100 };
  const [rows, camps] = await Promise.all([listLibrary(c, f), listCampaigns(c)]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold tracking-tight">Outreach Library</h2><Badge tone="success">Nothing here has been sent by this app</Badge><div className="ml-auto flex gap-3 text-xs"><Link className="underline" href="/outreach">Studio</Link><Link className="underline" href="/outreach/bulk">Bulk drafts</Link></div></div>
      <form className="flex flex-wrap items-end gap-2" action="/outreach/library" aria-label="Library filters">
        <input name="q" defaultValue={f.q} aria-label="Search" placeholder="Search text, prospect, company…" className={`${SEL} w-52`} />
        <select name="channel" defaultValue={f.channel ?? ""} aria-label="Channel" className={SEL}><option value="">Any channel</option><option value="email">Email</option><option value="linkedin">LinkedIn</option></select>
        <select name="campaign" defaultValue={f.campaignId ?? ""} aria-label="Campaign" className={SEL}><option value="">Any campaign</option>{camps.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select name="strategy" defaultValue={f.strategy ?? ""} aria-label="Strategy" className={SEL}><option value="">Any strategy</option>{["research", "discovery", "direct_question", "curiosity", "insight", "problem", "feedback", "interview", "peer", "founder", "custom"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select>
        <select name="quality" defaultValue={f.quality ?? ""} aria-label="Quality status" className={SEL}><option value="">Any quality</option><option value="ready">Ready for approval</option><option value="review">Needs review</option><option value="blocked">Quality blocked</option></select>
        <select name="status" defaultValue={f.status ?? ""} aria-label="Approval status" className={SEL}><option value="">Any status</option>{["requires_review", "quality_blocked", "manually_edited", "ready_for_approval", "approved", "rejected", "archived"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select>
        <select name="outreachState" defaultValue={f.outreachState ?? ""} aria-label="Outreach state" className={SEL}><option value="">Any outreach state</option><option value="none">Not used</option><option value="copied">Copied</option><option value="manually_sent">Reported sent manually</option></select>
        <input type="date" name="from" defaultValue={f.from} aria-label="Created from" className={SEL} /><input type="date" name="to" defaultValue={f.to} aria-label="Created to" className={SEL} /><input type="number" min={1} name="instr" defaultValue={f.instructionVersion} aria-label="Instruction version" placeholder="Instr. v" className={`${SEL} w-20`} />
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="archived" value="1" defaultChecked={f.includeArchived} />Archived</label><button className={`${SEL} cursor-pointer hover:bg-subtle`}>Apply</button><Link href="/outreach/library" className="text-xs underline">Reset</Link>
      </form>
      <LibraryTable rows={rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) as never} />
    </div>
  );
}
