"use client";
import { useState } from "react";
import Link from "next/link";
import { Building2, Copy, Upload, UserPlus, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { Badge, Button, Dialog, DialogContent, EmptyState } from "@/components/ui/primitives";
import { EditableSections } from "./record-sections";
import { COMPANY_SECTIONS } from "@/lib/crm/form-config";
import { createCompanyAction } from "@/app/actions/crm";
import { ActiveFilters, BulkBar, ColumnMenu, DataTable, ExportButton, MultiFilter, Pager, SearchBox, SelectFilter, ViewsMenu, useHiddenColumns, useListParams, type Col } from "./list-kit";
import { Completeness, PriorityBadge, StatusBadge, SuppressedBadge } from "./bits";
import { useQuickAdd } from "./quick-add";
import { ENGAGEMENT, ENGAGEMENT_LABELS, ICP_FITS, PRIORITIES, RESEARCH_STATUSES, SENIORITIES } from "@/lib/crm/types";
import { formatDate } from "@/lib/utils";

const o = (vals: readonly string[], labels: Record<string, string> = {}) => vals.map((v) => ({ value: v, label: labels[v] ?? v.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) }));
const strs = (a: string[]) => a.map((v) => ({ value: v, label: v }));
type Page<T> = { rows: T[]; total: number; page: number; pageSize: number; pages: number };
type Facets = { industries: string[]; businessModels: string[]; sizes: string[]; tags: string[]; geographies: string[]; campaigns: { id: string; name: string }[] };
type View = { id: string; name: string; config: unknown };
const nameLink = (href: string, name: string, sub?: string | null, archived?: boolean) => (
  <Link href={href} className="block min-w-0 hover:underline"><span className="font-medium">{name}</span>{archived && <Badge className="ml-1.5">Archived</Badge>}{sub && <span className="block truncate text-xs text-muted">{sub}</span>}</Link>
);
const dim = (v?: string | null) => v ? <span>{v}</span> : <span className="text-muted">–</span>;
const Tags = ({ t }: { t: string[] }) => t.length ? <span className="flex flex-wrap gap-1">{t.slice(0, 3).map((x) => <span key={x} className="rounded bg-subtle px-1.5 py-0.5 text-xs">{x}</span>)}{t.length > 3 && <span className="text-xs text-muted">+{t.length - 3}</span>}</span> : <span className="text-muted">–</span>;

export type CompanyListRow = { id: string; name: string; domain: string | null; industry: string | null; businessModel: string | null; sizeRange: string | null; headquarters: string | null; priority: string; icpFit: string; qualificationStatus: string; researchStatus: string; completeness: number; tags: string[]; people: number; suppressed: boolean; archivedAt: Date | null; createdAt: Date; updatedAt: Date };

function Toolbar({ type, filters, views, hidden, setHidden, cols, exportHref, archived }: { type: "company" | "prospect"; filters: React.ReactNode; views: View[]; hidden: string[]; setHidden: (h: string[]) => void; cols: Col<never>[]; exportHref: string; archived: string }) {
  const { get } = useListParams();
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox placeholder={type === "company" ? "Search companies…" : "Search name, email, title, company…"} />
        {filters}
        <div className="ml-auto flex items-center gap-2"><ViewsMenu type={type} views={views} /><ColumnMenu cols={cols as never} hidden={hidden} setHidden={setHidden} /><ExportButton href={exportHref} /></div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-border-strong p-0.5 text-xs" role="group" aria-label="Show">{(["active", "archived", "all"] as const).map((v) => <ArchiveToggle key={v} v={v} on={(get("archived") || "active") === v} />)}</div>
        <ActiveFilters />
      </div>
      <span className="sr-only">{archived}</span>
    </div>
  );
}
function ArchiveToggle({ v, on }: { v: string; on: boolean }) { const { set } = useListParams(); return <button aria-pressed={on} onClick={() => set({ archived: v === "active" ? null : v })} className={`cursor-pointer rounded px-2 py-1 ${on ? "bg-subtle font-medium" : "text-muted"}`}>{v[0].toUpperCase() + v.slice(1)}</button>; }

export function CompaniesList({ data, facets, views, archived }: { data: Page<CompanyListRow>; facets: Facets; views: View[]; archived: string }) {
  const qa = useQuickAdd(); const router = useRouter(); const [newOpen, setNewOpen] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const cols: Col<CompanyListRow>[] = [
    { id: "name", label: "Company", sort: "name", locked: true, cell: (r) => <div className="flex items-center gap-2">{nameLink(`/companies/${r.id}`, r.name, r.domain, !!r.archivedAt)}{r.suppressed && <SuppressedBadge />}</div> },
    { id: "industry", label: "Industry", cell: (r) => dim(r.industry) }, { id: "size", label: "Size", cell: (r) => dim(r.sizeRange) },
    { id: "people", label: "People", sort: "people", cell: (r) => <span className="inline-flex items-center gap-1 tabular-nums"><Users className="h-3 w-3 text-muted" />{r.people}</span> },
    { id: "priority", label: "Priority", sort: "priority", cell: (r) => <PriorityBadge p={r.priority} /> },
    { id: "icp", label: "ICP fit (yours)", cell: (r) => r.icpFit === "unknown" ? <span className="text-muted">Unknown</span> : <Badge tone={r.icpFit === "strong" ? "success" : r.icpFit === "excluded" ? "danger" : "neutral"}>{r.icpFit}</Badge> },
    { id: "research", label: "Research", cell: (r) => <Badge>{r.researchStatus.replace("_", " ")}</Badge> },
    { id: "completeness", label: "Completeness", sort: "completeness", cell: (r) => <Completeness value={r.completeness} /> },
    { id: "tags", label: "Tags", cell: (r) => <Tags t={r.tags} /> },
    { id: "model", label: "Business model", defaultHidden: true, cell: (r) => dim(r.businessModel) }, { id: "hq", label: "Headquarters", defaultHidden: true, cell: (r) => dim(r.headquarters) },
    { id: "qual", label: "Qualification", defaultHidden: true, cell: (r) => <span className="capitalize">{r.qualificationStatus.replace("_", " ")}</span> },
    { id: "updated", label: "Updated", sort: "updated", defaultHidden: true, cell: (r) => <span className="text-xs text-muted">{formatDate(r.updatedAt.toString())}</span> },
    { id: "created", label: "Created", sort: "created", defaultHidden: true, cell: (r) => <span className="text-xs text-muted">{formatDate(r.createdAt.toString())}</span> },
  ];
  const [hidden, setHidden] = useHiddenColumns("companies", cols);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-lg font-semibold tracking-tight">Companies</h2><p className="text-[13px] text-muted">Intelligence profiles that research and outreach attach to. {data.total} record{data.total === 1 ? "" : "s"}.</p></div>
        <div className="flex flex-wrap gap-2"><Link href="/duplicates?type=company" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] hover:bg-subtle"><Copy className="h-3.5 w-3.5" />Duplicates</Link><Link href="/import?kind=companies" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] hover:bg-subtle"><Upload className="h-3.5 w-3.5" />Import CSV</Link><Button onClick={() => setNewOpen(true)}><Building2 className="h-3.5 w-3.5" />New company</Button><Button variant="primary" onClick={() => qa.open()}><UserPlus className="h-3.5 w-3.5" />Quick add</Button></div>
      </div>
      <Dialog open={newOpen} onOpenChange={setNewOpen}><DialogContent title="New company" description="Only the name is required. Unknown fields stay unknown." className="top-[5vh] max-h-[90vh] max-w-2xl overflow-y-auto"><EditableSections sections={COMPANY_SECTIONS.slice(0, 1)} record={{}} startEditing onCancel={() => setNewOpen(false)} onSave={(patch) => createCompanyAction({ name: "", ...patch })} onSaved={(id) => { setNewOpen(false); router.push(`/companies/${id}`); }} /></DialogContent></Dialog>
      <Toolbar type="company" views={views} hidden={hidden} setHidden={setHidden} cols={cols as never} exportHref="/api/export/companies" archived={archived}
        filters={<>
          <MultiFilter label="Industry" param="industry" options={strs(facets.industries)} /><MultiFilter label="Business model" param="businessModel" options={strs(facets.businessModels)} /><MultiFilter label="Size" param="size" options={strs(facets.sizes)} />
          <MultiFilter label="Geography" param="geography" options={strs(facets.geographies)} /><MultiFilter label="Tags" param="tag" options={strs(facets.tags)} /><MultiFilter label="Campaign" param="campaign" options={facets.campaigns.map((c) => ({ value: c.id, label: c.name }))} />
          <MultiFilter label="Priority" param="priority" options={o(PRIORITIES, { none: "Not set" })} /><MultiFilter label="Research" param="research" options={o(RESEARCH_STATUSES)} /><MultiFilter label="ICP fit" param="icpFit" options={o(ICP_FITS)} />
          <MultiFilter label="Completeness" param="completeness" options={[{ value: "low", label: "Low (<40%)" }, { value: "medium", label: "Medium (40–74%)" }, { value: "high", label: "High (75%+)" }]} />
          <SelectFilter label="Suppression" param="suppressed" options={[{ value: "yes", label: "Suppressed" }, { value: "no", label: "Not suppressed" }]} />
        </>} />
      <DataTable rows={data.rows} cols={cols} hidden={hidden} selected={sel} setSelected={setSel}
        empty={<EmptyState icon={<Building2 className="h-5 w-5" />} title={data.total === 0 && archived === "active" ? "No companies yet" : "No companies match these filters"} action={<Button variant="primary" onClick={() => qa.open()}><UserPlus className="h-3.5 w-3.5" />Quick add a prospect</Button>}>Companies are created automatically when you add a prospect, or import a CSV. Nothing here is synthetic.</EmptyState>} />
      <Pager page={data.page} pages={data.pages} total={data.total} pageSize={data.pageSize} />
      <BulkBar type="company" selected={sel} clear={() => setSel(new Set())} archivedView={archived === "archived"} total={data.total} campaigns={facets.campaigns} />
    </div>
  );
}

export type ProspectListRow = { id: string; displayName: string | null; email: string | null; linkedinCanonical: string | null; designation: string | null; seniority: string | null; location: string | null; companyId: string | null; companyName: string | null; industry: string | null; engagementStatus: string; priority: string; completeness: number; tags: string[]; preferredChannel: string; researchStatus: string; suppressed: boolean; emailIsShared: boolean; archivedAt: Date | null; createdAt: Date; updatedAt: Date };

export function ProspectsList({ data, facets, views, archived }: { data: Page<ProspectListRow>; facets: Facets & { locations: string[]; ptags: string[] }; views: View[]; archived: string }) {
  const qa = useQuickAdd(); const [sel, setSel] = useState<Set<string>>(new Set());
  const cols: Col<ProspectListRow>[] = [
    { id: "name", label: "Prospect", sort: "name", locked: true, cell: (r) => <div className="flex items-center gap-2">{nameLink(`/prospects/${r.id}`, r.displayName ?? r.email ?? "Unnamed prospect", r.displayName ? r.email ?? r.linkedinCanonical?.replace("https://www.linkedin.com", "") : r.linkedinCanonical?.replace("https://www.linkedin.com", ""), !!r.archivedAt)}{r.suppressed && <SuppressedBadge />}</div> },
    { id: "company", label: "Company", sort: "company", cell: (r) => r.companyId ? <Link href={`/companies/${r.companyId}`} className="hover:underline">{r.companyName}</Link> : dim(null) },
    { id: "designation", label: "Designation", cell: (r) => dim(r.designation) },
    { id: "channels", label: "Channels", cell: (r) => <span className="flex gap-1">{r.email && <Badge title={r.emailIsShared ? "Shared inbox" : "Email"}>{r.emailIsShared ? "email·shared" : "email"}</Badge>}{r.linkedinCanonical && <Badge>linkedin</Badge>}</span> },
    { id: "status", label: "Engagement", cell: (r) => <StatusBadge status={r.engagementStatus} /> },
    { id: "outreach", label: "Outreach", cell: (r) => (r.suppressed ? <span className="text-xs text-muted">Suppressed</span> : <Link href={`/outreach?prospect=${r.id}`} data-reveal className="rounded-full bg-primary-soft px-3 py-1 text-xs font-medium text-primary hover:brightness-95">Draft outreach</Link>) },
    { id: "priority", label: "Priority", sort: "priority", cell: (r) => <PriorityBadge p={r.priority} /> },
    { id: "completeness", label: "Completeness", sort: "completeness", cell: (r) => <Completeness value={r.completeness} /> },
    { id: "tags", label: "Tags", cell: (r) => <Tags t={r.tags} /> },
    { id: "seniority", label: "Seniority", defaultHidden: true, cell: (r) => <span className="capitalize">{r.seniority && r.seniority !== "unknown" ? r.seniority.replace(/_/g, " ") : "–"}</span> },
    { id: "location", label: "Location", defaultHidden: true, cell: (r) => dim(r.location) }, { id: "industry", label: "Industry", defaultHidden: true, cell: (r) => dim(r.industry) },
    { id: "research", label: "Research", defaultHidden: true, cell: (r) => <Badge>{r.researchStatus.replace("_", " ")}</Badge> },
    { id: "created", label: "Added", sort: "created", defaultHidden: true, cell: (r) => <span className="text-xs text-muted">{formatDate(r.createdAt.toString())}</span> },
  ];
  const [hidden, setHidden] = useHiddenColumns("prospects", cols);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-lg font-semibold tracking-tight">Prospects</h2><p className="text-[13px] text-muted">People you want to learn from. {data.total} record{data.total === 1 ? "" : "s"}.</p></div>
        <div className="flex flex-wrap gap-2"><Link href="/duplicates?type=prospect" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] hover:bg-subtle"><Copy className="h-3.5 w-3.5" />Duplicates</Link><Link href="/import" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] hover:bg-subtle"><Upload className="h-3.5 w-3.5" />Import CSV</Link><Button variant="primary" onClick={() => qa.open()}><UserPlus className="h-3.5 w-3.5" />Quick add</Button></div>
      </div>
      <Toolbar type="prospect" views={views} hidden={hidden} setHidden={setHidden} cols={cols as never} exportHref="/api/export/prospects" archived={archived}
        filters={<>
          <MultiFilter label="Industry" param="industry" options={strs(facets.industries)} /><MultiFilter label="Business model" param="businessModel" options={strs(facets.businessModels)} /><MultiFilter label="Company size" param="size" options={strs(facets.sizes)} />
          <MultiFilter label="Seniority" param="seniority" options={o(SENIORITIES)} /><MultiFilter label="Geography" param="geography" options={strs([...new Set([...facets.geographies, ...facets.locations])])} /><MultiFilter label="Tags" param="tag" options={strs(facets.ptags)} />
          <MultiFilter label="Campaign" param="campaign" options={facets.campaigns.map((c) => ({ value: c.id, label: c.name }))} /><MultiFilter label="Priority" param="priority" options={o(PRIORITIES, { none: "Not set" })} />
          <MultiFilter label="Engagement" param="engagement" options={o(ENGAGEMENT).map((x) => ({ ...x, label: ENGAGEMENT_LABELS[x.value as keyof typeof ENGAGEMENT_LABELS] }))} /><MultiFilter label="Research" param="research" options={o(RESEARCH_STATUSES)} />
          <MultiFilter label="Completeness" param="completeness" options={[{ value: "low", label: "Low (<40%)" }, { value: "medium", label: "Medium (40–74%)" }, { value: "high", label: "High (75%+)" }]} />
          <SelectFilter label="Channel" param="channel" options={[{ value: "email", label: "Has email" }, { value: "linkedin", label: "Has LinkedIn" }]} /><SelectFilter label="Suppression" param="suppressed" options={[{ value: "yes", label: "Suppressed" }, { value: "no", label: "Not suppressed" }]} />
        </>} />
      <DataTable rows={data.rows} cols={cols} hidden={hidden} selected={sel} setSelected={setSel}
        empty={<EmptyState icon={<Users className="h-5 w-5" />} title={data.total === 0 && archived === "active" ? "No prospects yet" : "No prospects match these filters"} action={<Button variant="primary" onClick={() => qa.open()}><UserPlus className="h-3.5 w-3.5" />Quick add a prospect</Button>}>Add a prospect in under 30 seconds, or import a CSV. Nothing here is synthetic.</EmptyState>} />
      <Pager page={data.page} pages={data.pages} total={data.total} pageSize={data.pageSize} />
      <BulkBar type="prospect" selected={sel} clear={() => setSel(new Set())} archivedView={archived === "archived"} total={data.total} campaigns={facets.campaigns} />
    </div>
  );
}
