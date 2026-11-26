"use client";
import Link from "next/link";
import { AlertTriangle, Check, ShieldAlert, UserCheck } from "lucide-react";
import { Badge, Card } from "@/components/ui/primitives";
import { FindingCard, IntelItems, type Finding, type Item } from "./intel";
import { PastePanel } from "./paste-panel";
import { StartButtons } from "./company-research";
import { AutoRefresh, ACTIVE, JobStatusBadge, SimulatedBadge } from "./bits";
import { cn } from "@/lib/utils";

type Readiness = { level: string; personalisation: "individual" | "company_only" | "none"; summary: string; blockers: string[]; verifiedCount?: number; acceptedCount?: number; opportunities?: number };
type Data = { linked: boolean; readiness: Readiness; individual?: Finding[]; companyLevel?: Finding[]; intel: { items: { hypotheses: Item[]; opportunities: Item[]; questions: Item[]; avoid: Item[] }; findings: Finding[]; missing: string[]; activeJob: { id: string; status: string } | null; lastJob: { id: string; status: string; simulated: boolean } | null } | null };

export function ProspectIntelligence({ prospect, company, data }: { prospect: { id: string; displayName: string | null; designation: string | null; email: string | null }; company: { id: string; name: string } | null; data: Data }) {
  const r = data.readiness;
  if (!company || !data.linked || !data.intel) return <Card className="p-4 text-[13px]">Link a company to this prospect to research and personalise. {r.blockers.map((b) => <p key={b} className="text-muted">{b}</p>)}</Card>;
  const intel = data.intel; const individual = data.individual ?? []; const companyLevel = data.companyLevel ?? [];
  const tone = r.personalisation === "individual" ? "success" : r.personalisation === "company_only" ? "primary" : "warning";
  return (
    <div className="space-y-6">
      <AutoRefresh active={!!intel.activeJob && ACTIVE.includes(intel.activeJob.status)} />
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-medium">Personalisation intelligence</h3><p className="text-xs text-muted">Source-backed context for future outreach (Phase 4). No messages are written here.</p></div><StartButtons companyId={company.id} companyName={company.name} prospectId={prospect.id} prospectName={prospect.displayName} /></div>

      <Card className={cn("space-y-2 p-4", r.personalisation === "none" && "border-warning/50")}>
        <div className="flex flex-wrap items-center gap-2"><h4 className="text-sm font-medium">Outreach readiness (Phase 4)</h4><Badge tone={tone}>{r.personalisation === "individual" ? "Individual context available" : r.personalisation === "company_only" ? "Company context only" : "No usable personalisation evidence"}</Badge><Badge tone="outline">{r.acceptedCount ?? 0} accepted · {r.verifiedCount ?? 0} verified</Badge>
          {intel.activeJob ? <Link className="text-xs underline" href={`/research/${intel.activeJob.id}`}>live run <JobStatusBadge status={intel.activeJob.status} /></Link> : intel.lastJob && <Link className="text-xs underline" href={`/research/${intel.lastJob.id}`}>last run <JobStatusBadge status={intel.lastJob.status} />{intel.lastJob.simulated && <SimulatedBadge />}</Link>}</div>
        <p className="text-[13px]">{r.summary}</p>
        {r.blockers.map((b) => <p key={b} className="flex gap-1.5 text-xs text-warning"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{b}</p>)}
        <p className="text-[11px] text-muted">A prospect is never blocked from outreach solely because individual research is unavailable – personalisation just has to stay within verified company context. Readiness is about evidence, not reply likelihood.</p>
      </Card>

      <section><h4 className="mb-2 flex items-center gap-1.5 text-sm font-medium"><UserCheck className="h-4 w-4" />Confirmed professional identity</h4>
        <Card className="space-y-1 p-3 text-[13px]"><div>Name: {prospect.displayName ? <b>{prospect.displayName}</b> : <span className="text-warning">not confirmed – individual claims are not allowed (never inferred from an email address)</span>}</div><div>Designation: {prospect.designation ? <b>{prospect.designation}</b> : <span className="text-muted">unknown</span>} <span className="text-xs text-muted">(user-provided unless an individual finding below says otherwise)</span></div><div>Company: <Link className="underline" href={`/companies/${company.id}`}>{company.name}</Link></div>
          {individual.length === 0 && <p className="text-xs text-muted">No individual-specific evidence has been found or pasted. Paste a bio or posts below to add it.</p>}</Card></section>

      <section><h4 className="mb-2 text-sm font-medium">Individual-specific evidence ({individual.length})</h4>{individual.length ? <ul className="space-y-2">{individual.map((f) => <FindingCard key={f.id} f={f} compact />)}</ul> : <p className="text-[13px] text-muted">None.</p>}</section>
      <section><h4 className="mb-2 text-sm font-medium">Company context ({companyLevel.length}) <span className="text-xs font-normal text-muted">shared by every prospect at this company</span></h4>{companyLevel.length ? <ul className="space-y-2">{companyLevel.slice(0, 6).map((f) => <FindingCard key={f.id} f={f} compact />)}</ul> : <p className="text-[13px] text-muted">No accepted company evidence.</p>}{companyLevel.length > 6 && <p className="mt-1 text-xs"><Link className="underline" href={`/companies/${company.id}`}>All {companyLevel.length} on the company page</Link></p>}</section>

      <IntelItems items={intel.items} findings={intel.findings} prospectId={prospect.id} />

      <section className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-1.5 p-4"><h4 className="flex items-center gap-1.5 text-sm font-medium"><AlertTriangle className="h-4 w-4 text-warning" />Information gaps</h4>{intel.missing.length ? <ul className="list-disc space-y-1 pl-4 text-[13px]">{intel.missing.map((m) => <li key={m}>{m}</li>)}</ul> : <p className="text-[13px] text-muted">{r.acceptedCount ? "No gaps recorded." : "Everything is unknown until research exists."}</p>}</Card>
        <Card className="space-y-1.5 p-4"><h4 className="flex items-center gap-1.5 text-sm font-medium"><ShieldAlert className="h-4 w-4" />Personalisation risks</h4><ul className="list-disc space-y-1 pl-4 text-[13px]"><li>Do not imply individual knowledge unless an individual-specific, source-backed finding supports it.</li><li>Source-backed ≠ true: prefer <Check className="inline h-3 w-3" /> verified items for anything sent externally.</li><li>Technologies mentioned in blogs or job ads are not proof of internal use.</li>{r.blockers.some((b) => /SIMULATED/.test(b)) && <li className="text-warning">Current evidence is simulated – do not use it.</li>}</ul></Card>
      </section>
      <PastePanel companyId={company.id} prospectId={prospect.id} hint="prospect" />
    </div>
  );
}
