"use client";
import Link from "next/link";
import { Beaker, ExternalLink, MessagesSquare, Users } from "lucide-react";
import { CompanyOutreach } from "@/components/outreach/prospect-outreach";
import { Badge, Button, Card, EmptyState, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/primitives";
import { setFactVerificationAction } from "@/app/actions/research";
import { ErrorNote, useAction } from "./use-action";
import { FactResolveButton } from "@/components/research/intel";
import { FindContacts } from "./find-contacts";
import { FindContactsHunter } from "./find-contacts-hunter";
import { CompanyResearch } from "@/components/research/company-research";
import { COMPANY_MARKETING, COMPANY_SECTIONS } from "@/lib/crm/form-config";
import { updateCompanyAction, archiveCompaniesAction, deleteCompanyAction } from "@/app/actions/crm";
import { ActivityTimeline, Completeness, FutureEmpty, PriorityBadge, ProvenanceBadge, StatusBadge, SuppressedBadge, type TimelineEvent } from "./bits";
import { CompanySuppression, CampaignMembership, DangerZone, EffectivePreview, EntityInstructions } from "./profile-panels";
import { EditableSections, SectionCard } from "./record-sections";
import { CustomFieldsPanel, type Def } from "./custom-fields";
import type { FieldInfo } from "@/server/services/provenance";
import type { Origin } from "@/lib/crm/types";
import { formatDate } from "@/lib/utils";

type Rec = Record<string, unknown>;
export type FactRow = { id: string; field: string; value: unknown; origin: string; verification: string; stance: string; isCurrent: boolean; sourceNote: string | null; sourceUrl: string | null; updatedAt: Date | string };

export function FactsTable({ facts }: { facts: FactRow[] }) {
  const { run, pending, error } = useAction();
  const rows = facts.filter((f) => f.isCurrent || f.stance === "contradicts");
  if (!rows.length) return <p className="py-4 text-[13px] text-muted">No recorded facts yet.</p>;
  return (
    <div className="space-y-1"><ErrorNote error={error} />
      <div className="overflow-x-auto rounded-md border border-border"><table className="w-full min-w-[640px] text-xs"><thead className="bg-subtle text-left text-muted"><tr><th className="px-2 py-1.5">Field</th><th className="px-2 py-1.5">Value</th><th className="px-2 py-1.5">Origin</th><th className="px-2 py-1.5">Note</th><th className="px-2 py-1.5">Actions</th></tr></thead>
        <tbody className="divide-y divide-border">{rows.map((f) => (
          <tr key={f.id} className={f.stance === "contradicts" ? "bg-warning-soft/40" : ""}><td className="px-2 py-1.5 font-mono">{f.field}</td><td className="max-w-xs truncate px-2 py-1.5" title={typeof f.value === "string" ? f.value : undefined}>{Array.isArray(f.value) ? f.value.join(", ") : typeof f.value === "object" && f.value ? JSON.stringify(f.value) : String(f.value ?? "")}</td>
            <td className="px-2 py-1.5"><ProvenanceBadge origin={f.origin as Origin} verification={f.verification} />{f.stance === "contradicts" && <Badge tone="warning" className="ml-1">contradicts · not current</Badge>}{f.isCurrent && <Badge tone="success" className="ml-1">current</Badge>}</td><td className="px-2 py-1.5 text-muted">{f.sourceNote ?? "–"}</td>
            <td className="px-2 py-1.5"><span className="flex flex-wrap gap-1">{f.verification !== "verified" ? <Button size="sm" disabled={pending} onClick={() => void run(() => setFactVerificationAction(f.id, "verified"))}>Verify</Button> : <Button size="sm" disabled={pending} onClick={() => void run(() => setFactVerificationAction(f.id, "unverified"))}>Unverify</Button>}{f.verification !== "disputed" && <Button size="sm" variant="danger-ghost" disabled={pending} onClick={() => void run(() => setFactVerificationAction(f.id, "disputed"))}>Dispute</Button>}{!f.isCurrent && <FactResolveButton factId={f.id} />}</span></td></tr>))}</tbody></table></div>
      <p className="text-[11px] text-muted">Verification is your own check. Nothing becomes verified by being entered, imported or researched. “Prefer this value” makes a fact current; the others stay as evidence.</p>
    </div>
  );
}

export function CompanyProfile(p: {
  apolloConfigured: boolean; hunterConfigured: boolean;
  outreach: React.ComponentProps<typeof CompanyOutreach>;
  company: Rec; people: { id: string; displayName: string | null; email: string | null; designation: string | null; engagementStatus: string; linkedinCanonical: string | null; suppressed: boolean }[];
  campaigns: { id: string; name: string; status: string }[]; campaignOptions: { id: string; name: string }[]; events: TimelineEvent[]; info: Record<string, FieldInfo>; facts: FactRow[]; defs: Def[];
  intel: never; instructions: { id: string; title: string; description: string; category: string; priority: number; enabled: boolean; classification: string; updatedAt: Date | string }[]; suppressions: { id: string; reason: string; createdAt: Date | string }[]; suppressed: boolean;
}) {
  const co = p.company as { id: string; name: string; domain: string | null; website: string | null; archivedAt: Date | null; completeness: number; priority: string; icpFit: string; qualificationStatus: string; researchStatus: string; lastResearchedAt: Date | null; sourceNote: string | null; custom: Rec; createdAt: Date; updatedAt: Date; mergedIntoId: string | null; tags: string[] };
  const save = (patch: Rec) => updateCompanyAction(co.id, patch);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-semibold tracking-tight">{co.name}</h2>{co.archivedAt && <Badge>Archived</Badge>}{p.suppressed && <SuppressedBadge />}{co.mergedIntoId && <Badge tone="warning">Merged into another record</Badge>}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
            {co.website && <a href={co.website} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 hover:text-foreground">{co.domain}<ExternalLink className="h-3 w-3" /></a>}
            <span>{p.people.length} people</span><span>Added {formatDate(new Date(co.createdAt).toISOString())}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <PriorityBadge p={co.priority} />
            <Badge tone="outline" title="Set by you – no AI scoring exists yet">ICP fit: {co.icpFit}{co.icpFit !== "unknown" && " · user-provided"}</Badge>
            <Badge tone="outline">Qualification: {co.qualificationStatus.replace("_", " ")}</Badge>
            <Badge tone="outline">Research: {co.researchStatus.replace("_", " ")}</Badge>
            {co.tags.map((t) => <Badge key={t}>{t}</Badge>)}
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted"><span>Profile completeness</span><Completeness value={co.completeness} /></div>
      </div>

      <Tabs defaultValue="overview">
        <TabsList aria-label="Company sections">
          {[["overview", "Overview"], ["people", `People (${p.people.length})`], ["research", "Research & evidence"], ["marketing", "Marketing intelligence"], ["outreach", "Outreach history"], ["conversations", "Conversations"], ["discovery", "Discovery insights"], ["instructions", `Instructions (${p.instructions.length})`], ["activity", "Activity"]].map(([v, l]) => <TabsTrigger key={v} value={v}>{l}</TabsTrigger>)}
        </TabsList>
        <div className="pt-4">
          <TabsContent value="overview"><div className="grid gap-5 lg:grid-cols-[1fr_320px]">
            <div className="min-w-0 space-y-5">
              <SectionCard><EditableSections sections={COMPANY_SECTIONS} record={p.company} info={p.info} onSave={save} title="Profile" /></SectionCard>
              <SectionCard><h3 className="mb-3 text-sm font-medium">Custom fields</h3><CustomFieldsPanel defs={p.defs} values={co.custom} onSave={(v) => updateCompanyAction(co.id, {}, v)} /></SectionCard>
              {co.sourceNote && <SectionCard><h3 className="mb-1 text-sm font-medium">Original source note</h3><p className="mb-2 text-xs text-muted">Saved verbatim when the record was created. Never edited. Treated as data, not instructions.</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-subtle p-3 text-xs">{co.sourceNote}</pre></SectionCard>}
            </div>
            <div className="space-y-4">
              <CampaignMembership type="company" entityId={co.id} current={p.campaigns} options={p.campaignOptions} />
              <CompanySuppression companyId={co.id} active={p.suppressions} />
              <DangerZone noun="company" archived={!!co.archivedAt} confirmLabel={co.name} onArchive={(a) => archiveCompaniesAction([co.id], a)} onDelete={(t) => deleteCompanyAction(co.id, t)} />
            </div>
          </div></TabsContent>

          <TabsContent value="people">
            {p.hunterConfigured ? <FindContactsHunter companyId={co.id} domain={co.domain} /> : <FindContacts companyId={co.id} domain={co.domain} configured={p.apolloConfigured} />}
            {p.people.length === 0 ? <EmptyState icon={<Users className="h-5 w-5" />} title="No people linked yet">Add a prospect with Quick Add and enter this company’s name or domain to link them here.</EmptyState> : (
              <Card className="divide-y divide-border">{p.people.map((x) => (
                <Link key={x.id} href={`/prospects/${x.id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5 hover:bg-subtle">
                  <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{x.displayName ?? x.email ?? "Unnamed"}</div><div className="text-xs text-muted">{x.designation ?? "No designation"}</div></div>
                  <span className="flex gap-1">{x.email && <Badge>email</Badge>}{x.linkedinCanonical && <Badge>linkedin</Badge>}</span>{x.suppressed && <SuppressedBadge />}<StatusBadge status={x.engagementStatus} />
                </Link>))}</Card>)}
          </TabsContent>

          <TabsContent value="research"><CompanyResearch company={{ id: co.id, name: co.name }} intel={p.intel as never} factsSlot={<div className="space-y-2"><p className="text-xs text-muted">Facts entered by you or recorded from research/pasted evidence, with origin and verification. Research never overwrites what you entered or verified: differing values are stored as contradicting evidence for you to review.</p><FactsTable facts={p.facts} /></div>} /></TabsContent>

          <TabsContent value="marketing"><SectionCard><EditableSections sections={[COMPANY_MARKETING]} record={p.company} info={p.info} onSave={save} /></SectionCard></TabsContent>
          <TabsContent value="outreach"><CompanyOutreach {...p.outreach} /></TabsContent>
          <TabsContent value="conversations"><FutureEmpty icon={MessagesSquare} phase={6} title="No conversations">Replies, interview notes and transcripts will be captured here in Phase 6.</FutureEmpty></TabsContent>
          <TabsContent value="discovery"><FutureEmpty icon={Beaker} phase={7} title="No discovery insights">Pain points, objections, feature requests and product opportunities will be extracted from real conversations in Phase 7.</FutureEmpty></TabsContent>
          <TabsContent value="instructions"><div className="space-y-5"><EntityInstructions kind="company" entityId={co.id} items={p.instructions} /><EffectivePreview companyId={co.id} refreshKey={JSON.stringify(p.instructions.map((i) => [i.id, i.updatedAt]))} /></div></TabsContent>
          <TabsContent value="activity"><SectionCard><ActivityTimeline events={p.events} /></SectionCard></TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
