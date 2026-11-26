"use client";
import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, Beaker, Check, ExternalLink, MessagesSquare, PenLine, ShieldCheck, Sparkles } from "lucide-react";
import { Badge, Button, Card, Input, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/primitives";
import { PROSPECT_OUTREACH, PROSPECT_SECTIONS } from "@/lib/crm/form-config";
import { archiveProspectsAction, companyOptionsAction, deleteProspectAction, updateProspectAction } from "@/app/actions/crm";
import { ActivityTimeline, Completeness, FutureEmpty, PriorityBadge, StatusBadge, SuppressedBadge, type TimelineEvent } from "./bits";
import { CampaignMembership, DangerZone, EffectivePreview, EntityInstructions, ProspectSuppression, StatusControl } from "./profile-panels";
import { EditableSections, SectionCard } from "./record-sections";
import { CustomFieldsPanel, type Def } from "./custom-fields";
import { FactsTable, type FactRow } from "./company-profile";
import { ErrorNote, useAction } from "./use-action";
import { ProspectIntelligence } from "@/components/research/prospect-intel";
import { StartButtons } from "@/components/research/company-research";
import type { Check as ReadinessCheck } from "@/lib/crm/readiness";
import type { FieldInfo } from "@/server/services/provenance";
import { cn, formatDate } from "@/lib/utils";

type Rec = Record<string, unknown>;

function Readiness({ checks, pct, ready }: { checks: ReadinessCheck[]; pct: number; ready: boolean }) {
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center justify-between"><h4 className="text-sm font-medium">Research readiness</h4><Badge tone={ready ? "success" : "warning"}>{ready ? "Ready for research" : "More info needed"}</Badge></div>
      <div className="flex items-center gap-2"><Completeness value={pct} /><span className="text-xs text-muted">profile completeness</span></div>
      <ul className="space-y-1.5">{checks.map((c) => (
        <li key={c.key} className="flex items-start gap-2 text-[13px]">{c.ok ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />}<div><span className={cn(c.ok ? "text-muted" : "font-medium")}>{c.label}</span>{!c.ok && <div className="text-xs text-muted">{c.missing}</div>}</div></li>))}</ul>
      <p className="rounded-md bg-subtle px-2.5 py-2 text-[11px] text-muted">This measures how much information we hold. It is <b>not</b> research quality, verified evidence, outreach quality or likelihood of a reply.</p>
    </Card>
  );
}

function CompanyPicker({ prospectId, company }: { prospectId: string; company: { id: string; name: string } | null }) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState(""); const [opts, setOpts] = useState<{ id: string; name: string; domain: string | null }[]>([]); const { run, error } = useAction();
  return (
    <Card className="space-y-2 p-4">
      <h4 className="text-sm font-medium">Company</h4>
      <div className="flex items-center justify-between gap-2 text-[13px]">{company ? <Link href={`/companies/${company.id}`} className="font-medium hover:underline">{company.name}</Link> : <span className="text-muted">Not linked</span>}<Button size="sm" onClick={() => { setOpen(!open); void companyOptionsAction("").then((r) => r.ok && setOpts(r.data)); }}>{company ? "Change" : "Link"}</Button></div>
      {open && <div className="space-y-1.5"><Input aria-label="Search companies" placeholder="Search companies…" value={q} onChange={(e) => { setQ(e.target.value); void companyOptionsAction(e.target.value).then((r) => r.ok && setOpts(r.data)); }} />
        <ul className="max-h-40 overflow-auto rounded-md border border-border">{opts.map((o) => <li key={o.id}><button className="w-full cursor-pointer px-2.5 py-1.5 text-left text-[13px] hover:bg-subtle" onClick={() => void run(() => updateProspectAction(prospectId, { companyId: o.id }), { onOk: () => setOpen(false) })}>{o.name}{o.domain && <span className="ml-1.5 text-xs text-muted">{o.domain}</span>}</button></li>)}{!opts.length && <li className="px-2.5 py-2 text-xs text-muted">No matches</li>}</ul>
        {company && <Button size="sm" variant="danger-ghost" onClick={() => void run(() => updateProspectAction(prospectId, { companyId: null }), { onOk: () => setOpen(false) })}>Unlink company</Button>}</div>}
      <ErrorNote error={error} />
    </Card>
  );
}

export function ProspectProfile(p: {
  prospect: Rec; company: { id: string; name: string; domain: string | null } | null; checks: ReadinessCheck[]; readyPct: number; ready: boolean; eligibility: { eligible: boolean; reasons: string[] };
  campaigns: { id: string; name: string; status: string }[]; campaignOptions: { id: string; name: string }[]; events: TimelineEvent[]; info: Record<string, FieldInfo>; facts: FactRow[]; defs: Def[];
  instructions: { id: string; title: string; description: string; category: string; priority: number; enabled: boolean; classification: string; updatedAt: Date | string }[]; suppressed: boolean; intelligence: never;
}) {
  const pr = p.prospect as { id: string; displayName: string | null; email: string | null; linkedinCanonical: string | null; linkedinUrl: string | null; designation: string | null; archivedAt: Date | null; completeness: number; priority: string; engagementStatus: string; statusSource: string; statusChangedAt: Date | null; sourceNote: string | null; custom: Rec; createdAt: Date; tags: string[]; emailIsShared: boolean; mergedIntoId: string | null; researchStatus: string; lastResearchedAt: Date | null };
  const save = (patch: Rec) => updateProspectAction(pr.id, patch);
  const title = pr.displayName ?? pr.email ?? "Unnamed prospect";
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-semibold tracking-tight">{title}</h2>{pr.archivedAt && <Badge>Archived</Badge>}{p.suppressed && <SuppressedBadge />}{pr.mergedIntoId && <Badge tone="warning">Merged into another record</Badge>}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
            <span>{pr.designation ?? "Designation unknown"}{p.company && <> at <Link href={`/companies/${p.company.id}`} className="hover:text-foreground hover:underline">{p.company.name}</Link></>}</span>
            {pr.email && <span>{pr.email}{pr.emailIsShared && " (shared inbox)"}</span>}
            {pr.linkedinUrl && <a href={pr.linkedinUrl} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 hover:text-foreground">LinkedIn<ExternalLink className="h-3 w-3" /></a>}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5"><StatusBadge status={pr.engagementStatus} /><PriorityBadge p={pr.priority} />{pr.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>
        </div>
        <Button disabled title="Outreach generation arrives in Phase 4"><Sparkles className="h-3.5 w-3.5" />Draft outreach · Phase 4</Button>
      </div>

      <Tabs defaultValue="overview">
        <TabsList aria-label="Prospect sections">{[["overview", "Overview"], ["research", "Research"], ["intelligence", "Intelligence"], ["personalisation", "Personalisation"], ["outreach", "Outreach"], ["conversations", "Conversations"], ["discovery", "Discovery"], ["instructions", `Instructions (${p.instructions.length})`], ["activity", "Activity"]].map(([v, l]) => <TabsTrigger key={v} value={v}>{l}</TabsTrigger>)}</TabsList>
        <div className="pt-4">
          <TabsContent value="overview"><div className="grid gap-5 lg:grid-cols-[1fr_340px]">
            <div className="min-w-0 space-y-5">
              <SectionCard><EditableSections sections={PROSPECT_SECTIONS} record={p.prospect} info={p.info} onSave={save} title="Profile" /></SectionCard>
              <SectionCard><h3 className="mb-3 text-sm font-medium">Custom fields</h3><CustomFieldsPanel defs={p.defs} values={pr.custom} onSave={(v) => updateProspectAction(pr.id, {}, v)} /></SectionCard>
              {pr.sourceNote && <SectionCard><h3 className="mb-1 text-sm font-medium">Original source note</h3><p className="mb-2 text-xs text-muted">Saved verbatim at creation. Never edited. Treated as data, not instructions.</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-subtle p-3 text-xs">{pr.sourceNote}</pre></SectionCard>}
            </div>
            <div className="space-y-4">
              <Readiness checks={p.checks} pct={p.readyPct} ready={p.ready} />
              <StatusControl prospectId={pr.id} status={pr.engagementStatus} source={pr.statusSource} changedAt={pr.statusChangedAt} />
              <CompanyPicker prospectId={pr.id} company={p.company ? { id: p.company.id, name: p.company.name } : null} />
              <CampaignMembership type="prospect" entityId={pr.id} current={p.campaigns} options={p.campaignOptions} />
              <ProspectSuppression prospectId={pr.id} suppressed={p.suppressed} status={pr.engagementStatus} />
              <DangerZone noun="prospect" archived={!!pr.archivedAt} confirmLabel={pr.displayName ?? pr.email ?? ""} onArchive={(a) => archiveProspectsAction([pr.id], a)} onDelete={(t) => deleteProspectAction(pr.id, t)} />
            </div>
          </div></TabsContent>

          <TabsContent value="research"><div className="space-y-4">
            {p.company ? <Card className="space-y-2 p-4"><h4 className="text-sm font-medium">Start research</h4><p className="text-xs text-muted">Public, first-party sources only; LinkedIn is never read. Company research is reused across all prospects at {p.company.name}.</p><StartButtons companyId={p.company.id} companyName={p.company.name} prospectId={pr.id} prospectName={pr.displayName} /></Card> : <Card className="p-4 text-[13px] text-muted">Link a company (Overview tab) to research this prospect.</Card>}
            <Readiness checks={p.checks} pct={p.readyPct} ready={p.ready} />
            <Card className="space-y-1 p-4 text-[13px]"><div>Research status: <b>{pr.researchStatus.replace("_", " ")}</b> · Last researched: <b>{pr.lastResearchedAt ? formatDate(new Date(pr.lastResearchedAt).toISOString()) : "never"}</b></div><p className="text-xs text-muted">Findings, evidence excerpts and hypotheses are on the Intelligence tab and the company page.</p></Card>
            <div><h3 className="mb-2 text-sm font-medium">Recorded facts &amp; provenance</h3><FactsTable facts={p.facts} /></div>
          </div></TabsContent>
          <TabsContent value="intelligence"><ProspectIntelligence prospect={{ id: pr.id, displayName: pr.displayName, designation: pr.designation, email: pr.email }} company={p.company ? { id: p.company.id, name: p.company.name } : null} data={p.intelligence as never} /></TabsContent>

          <TabsContent value="personalisation"><div className="space-y-4"><SectionCard><EditableSections sections={[PROSPECT_OUTREACH]} record={p.prospect} info={p.info} onSave={save} /></SectionCard><FutureEmpty icon={Sparkles} phase={4} title="No personalisation analysis">The five-layer personalisation engine (company, individual, workflow, signals, conversation history) arrives in Phase 4. The notes above are your own input to it.</FutureEmpty></div></TabsContent>

          <TabsContent value="outreach"><div className="space-y-4">
            <Card className={cn("space-y-2 p-4", !p.eligibility.eligible && "border-danger/40")}>
              <div className="flex items-center gap-2"><ShieldCheck className={cn("h-4 w-4", p.eligibility.eligible ? "text-success" : "text-danger")} /><h4 className="text-sm font-medium">Contact eligibility</h4><Badge tone={p.eligibility.eligible ? "success" : "danger"}>{p.eligibility.eligible ? "Eligible in principle" : "Not eligible"}</Badge></div>
              {p.eligibility.reasons.length > 0 ? <ul className="list-disc pl-5 text-[13px]">{p.eligibility.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p className="text-xs text-muted">No suppression or channel problems. Eligibility is only the safety gate; sending still needs generation, quality checks and your approval in later phases. DRY_RUN is on and nothing is sent.</p>}
            </Card>
            <FutureEmpty icon={PenLine} phase={4} title="No outreach drafted">Drafts, approvals and send events will appear here. This app has not generated, approved or sent anything for this person.</FutureEmpty>
          </div></TabsContent>
          <TabsContent value="conversations"><FutureEmpty icon={MessagesSquare} phase={6} title="No conversations">Replies, meeting notes and transcripts will be captured in Phase 6.</FutureEmpty></TabsContent>
          <TabsContent value="discovery"><FutureEmpty icon={Beaker} phase={7} title="No discovery findings">Evidence-linked findings from real conversations arrive in Phase 7. Your objectives and questions for this person live under Personalisation.</FutureEmpty></TabsContent>
          <TabsContent value="instructions"><div className="space-y-5"><EntityInstructions kind="prospect" entityId={pr.id} items={p.instructions} /><EffectivePreview prospectId={pr.id} refreshKey={JSON.stringify([p.instructions.map((i) => [i.id, i.updatedAt]), p.campaigns.map((c) => c.id), p.company?.id])} /></div></TabsContent>
          <TabsContent value="activity"><SectionCard><ActivityTimeline events={p.events} /></SectionCard></TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
