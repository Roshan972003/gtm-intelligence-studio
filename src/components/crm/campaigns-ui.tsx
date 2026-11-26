"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Megaphone, Plus, X } from "lucide-react";
import { Badge, Button, Card, Dialog, DialogContent, EmptyState, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/primitives";
import { CAMPAIGN_SECTIONS } from "@/lib/crm/form-config";
import { createCampaignAction, unassignCampaignAction, updateCampaignAction } from "@/app/actions/crm";
import { ActivityTimeline, PriorityBadge, StatusBadge, type TimelineEvent } from "./bits";
import { EditableSections, SectionCard } from "./record-sections";
import { EffectivePreview, EntityInstructions } from "./profile-panels";
import { useAction } from "./use-action";

type Camp = { id: string; name: string; status: string; priority: string; targetSegment: string | null; startDate: string | null; endDate: string | null; companyCount: number; prospectCount: number; discoveryObjective: string | null };

export function CampaignsList({ campaigns }: { campaigns: Camp[] }) {
  const [open, setOpen] = useState(false); const router = useRouter();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-semibold tracking-tight">Campaigns</h2><p className="text-[13px] text-muted">Customer discovery initiatives. No automated sequences exist; nothing is sent.</p></div><Button variant="primary" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />New campaign</Button></div>
      {campaigns.length === 0 ? <EmptyState icon={<Megaphone className="h-5 w-5" />} title="No campaigns yet" action={<Button variant="primary" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />Create your first campaign</Button>}>A campaign groups companies and prospects around a learning goal, with its own discovery questions, hypotheses and instruction overrides. None are created for you.</EmptyState> : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface"><table className="w-full min-w-[560px] text-[13px]"><thead className="bg-subtle text-left text-xs text-muted"><tr><th className="px-3 py-2">Campaign</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Priority</th><th className="px-3 py-2">Companies</th><th className="px-3 py-2">Prospects</th><th className="px-3 py-2">Dates</th></tr></thead>
          <tbody className="divide-y divide-border">{campaigns.map((c) => <tr key={c.id} className="hover:bg-subtle/60"><td className="px-3 py-2"><Link href={`/campaigns/${c.id}`} className="font-medium hover:underline">{c.name}</Link>{c.targetSegment && <div className="text-xs text-muted">{c.targetSegment}</div>}</td><td className="px-3 py-2"><Badge tone={c.status === "active" ? "success" : "neutral"}>{c.status}</Badge></td><td className="px-3 py-2"><PriorityBadge p={c.priority} /></td><td className="px-3 py-2 tabular-nums">{c.companyCount}</td><td className="px-3 py-2 tabular-nums">{c.prospectCount}</td><td className="px-3 py-2 text-xs text-muted">{c.startDate ?? "–"} → {c.endDate ?? "–"}</td></tr>)}</tbody></table></div>)}
      <Dialog open={open} onOpenChange={setOpen}><DialogContent title="New campaign" description="Only the name is required." className="top-[6vh] max-h-[88vh] max-w-2xl overflow-y-auto">
        <EditableSections sections={CAMPAIGN_SECTIONS} record={{ status: "draft", priority: "none" }} startEditing onCancel={() => setOpen(false)} onSave={(patch) => createCampaignAction({ name: "", ...patch })} onSaved={(id) => { setOpen(false); router.push(`/campaigns/${id}`); }} />
      </DialogContent></Dialog>
    </div>
  );
}

export function CampaignProfile(p: { campaign: Record<string, unknown>; members: { companies: { id: string; name: string; domain: string | null; industry: string | null }[]; prospects: { id: string; name: string | null; email: string | null; designation: string | null; status: string; company: string | null }[] }; instructions: { id: string; title: string; description: string; category: string; priority: number; enabled: boolean; classification: string; updatedAt: Date | string }[]; events: TimelineEvent[] }) {
  const c = p.campaign as { id: string; name: string; status: string; priority: string };
  const { run } = useAction();
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><div className="flex items-center gap-2"><h2 className="text-xl font-semibold tracking-tight">{c.name}</h2><Badge tone={c.status === "active" ? "success" : "neutral"}>{c.status}</Badge><PriorityBadge p={c.priority} /></div><p className="mt-1 text-[13px] text-muted">{p.members.companies.length} companies · {p.members.prospects.length} prospects · membership only – nothing is sent.</p></div>
        <div className="flex flex-wrap gap-2"><a href={`/outreach/bulk?campaign=${c.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] hover:bg-subtle">Draft outreach for members</a><a href={`/api/export/campaign/${c.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] hover:bg-subtle"><Download className="h-3.5 w-3.5" />Export members</a></div></div>
      <Tabs defaultValue="overview">
        <TabsList aria-label="Campaign sections">{[["overview", "Overview"], ["members", "Members"], ["instructions", `Instructions (${p.instructions.length})`], ["activity", "Activity"]].map(([v, l]) => <TabsTrigger key={v} value={v}>{l}</TabsTrigger>)}</TabsList>
        <div className="pt-4">
          <TabsContent value="overview"><SectionCard><EditableSections sections={CAMPAIGN_SECTIONS} record={p.campaign} onSave={(patch) => updateCampaignAction(c.id, patch)} /></SectionCard></TabsContent>
          <TabsContent value="members"><div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4"><h4 className="mb-2 text-sm font-medium">Companies</h4>{p.members.companies.length === 0 ? <p className="text-[13px] text-muted">None. Add from a company page or via bulk selection.</p> : <ul className="divide-y divide-border">{p.members.companies.map((x) => <li key={x.id} className="flex items-center gap-2 py-1.5 text-[13px]"><Link href={`/companies/${x.id}`} className="flex-1 hover:underline">{x.name}<span className="ml-1.5 text-xs text-muted">{x.domain}</span></Link><button aria-label={`Remove ${x.name}`} className="cursor-pointer text-muted hover:text-danger" onClick={() => void run(() => unassignCampaignAction(c.id, { companyIds: [x.id] }))}><X className="h-3.5 w-3.5" /></button></li>)}</ul>}</Card>
            <Card className="p-4"><h4 className="mb-2 text-sm font-medium">Prospects</h4>{p.members.prospects.length === 0 ? <p className="text-[13px] text-muted">None yet.</p> : <ul className="divide-y divide-border">{p.members.prospects.map((x) => <li key={x.id} className="flex items-center gap-2 py-1.5 text-[13px]"><Link href={`/prospects/${x.id}`} className="min-w-0 flex-1 truncate hover:underline">{x.name ?? x.email}<span className="ml-1.5 text-xs text-muted">{x.company}</span></Link><StatusBadge status={x.status} /><button aria-label={`Remove ${x.name ?? x.email}`} className="cursor-pointer text-muted hover:text-danger" onClick={() => void run(() => unassignCampaignAction(c.id, { prospectIds: [x.id] }))}><X className="h-3.5 w-3.5" /></button></li>)}</ul>}</Card>
          </div></TabsContent>
          <TabsContent value="instructions"><div className="space-y-5"><EntityInstructions kind="campaign" entityId={c.id} items={p.instructions} /><EffectivePreview campaignId={c.id} refreshKey={JSON.stringify(p.instructions.map((i) => [i.id, i.updatedAt]))} /></div></TabsContent>
          <TabsContent value="activity"><SectionCard><ActivityTimeline events={p.events} /></SectionCard></TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
