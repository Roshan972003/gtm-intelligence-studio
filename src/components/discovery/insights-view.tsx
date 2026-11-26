"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, Loader2 } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { chatAskAction } from "@/app/actions/discovery";
import { CopyButton } from "@/components/outreach/bits";
import type { Insights } from "@/server/conversations/insights";

type T = { label: string; count: number };
function ThemeChart({ title, data, category, n, active, href }: { title: string; data: T[]; category: string; n: number; active: boolean; href: string }) {
  return (
    <Card className="space-y-2 p-4"><div className="flex items-baseline justify-between"><h3 className="text-sm font-medium">{title}</h3><span className="text-xs text-muted">n = {n} respondents</span></div>
      {data.length ? <div className="h-48" role="img" aria-label={`${title} chart`}><ResponsiveContainer width="100%" height="100%"><BarChart data={data} layout="vertical" margin={{ left: 8, right: 16 }}><CartesianGrid horizontal={false} strokeOpacity={0.15} /><XAxis type="number" allowDecimals={false} hide /><YAxis type="category" dataKey="label" width={130} tick={{ fontSize: 11 }} tickFormatter={(v: string) => (v.length > 22 ? `${v.slice(0, 21)}…` : v)} /><Tooltip /><Bar dataKey="count" name="Respondents" fill="var(--color-primary, #0f766e)" radius={3} /></BarChart></ResponsiveContainer></div> : <p className="py-6 text-center text-xs text-muted">No data yet.</p>}
      {category && <div className="flex justify-end"><Link className={`text-xs underline ${active ? "font-medium" : ""}`} href={href}>See the customer quotes</Link></div>}</Card>
  );
}
export function InsightsView({ d, filters }: { d: Insights; filters: { industry: string; designation: string; sim: boolean; category: string } }) {
  const router = useRouter(); const sp = useSearchParams(); const a = useAction(); const [summary, setSummary] = useState<string | null>(null);
  const set = (k: string, v: string) => { const q = new URLSearchParams(sp.toString()); if (v) q.set(k, v); else q.delete(k); router.push(`/discovery?${q}`); };
  const n = d.counts.analysedRespondents; const drillHref = (cat: string) => { const q = new URLSearchParams(sp.toString()); q.set("category", cat); return `/discovery?${q}`; }; const clearHref = (() => { const q = new URLSearchParams(sp.toString()); q.delete("category"); return `/discovery?${q}`; })(); const sel = "h-8 rounded-md border border-border-strong bg-surface px-2 text-xs";
  const gen = () => void a.run(() => chatAskAction({ question: "Write a consolidated GTM research summary: customer segments, key pain points, current tools, what to build first (MVP), objections and recommended next steps. Cite evidence and state the sample size." }), { refresh: false, onOk: async () => { const r = await fetch("/api/chat/latest"); const j = await r.json(); setSummary(j.answer); } });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-2"><select className={sel} aria-label="Industry" value={filters.industry} onChange={(e) => set("industry", e.target.value)}><option value="">All industries</option>{d.industries.map((i) => <option key={i}>{i}</option>)}</select>
        <select className={sel} aria-label="Designation" value={filters.designation} onChange={(e) => set("designation", e.target.value)}><option value="">All designations</option>{d.designations.map((i) => <option key={i}>{i}</option>)}</select>
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={filters.sim} onChange={(e) => set("sim", e.target.checked ? "1" : "")} />Include simulated (demo) findings</label>
        <div className="ml-auto flex flex-wrap gap-2 text-xs">{(["contacts", "outreach", "responses", "findings"] as const).map((t) => <a key={t} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2 hover:bg-subtle" href={`/api/export/discovery?type=${t}`}><Download className="h-3 w-3" />{t}.csv</a>)}</div></div>
      {d.hiddenSimulated > 0 && !filters.sim && <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs">{d.hiddenSimulated} simulated finding(s) from the mock AI are hidden. They are not real customer insight.</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">{[["Companies contacted", d.counts.companiesContacted], ["Prospects contacted", d.counts.prospectsContacted], ["Unique respondents", d.counts.respondents], ["Meaningful conversations", d.counts.meaningful], ["Reply rate", d.replyRate.pct === null ? "–" : `${d.replyRate.pct}%`]].map(([k, v]) => <Card key={String(k)} className="p-3"><div className="text-[11px] text-muted">{k}</div><div className="text-2xl font-semibold tabular-nums">{v}</div></Card>)}</div>
      <p className="text-xs text-muted">Reply rate: {d.replyRate.respondents} of {d.replyRate.contacted}. {d.replyRate.definition}{d.replyRate.unlinked > 0 && ` Separately, ${d.replyRate.unlinked} response(s) came from people not recorded as contacted (not in the rate).`} “Meaningful” = analysed with at least one direct customer quote. Findings analysed so far: {n} respondent(s). Small samples are indicative only.</p>
      <div className="grid gap-4 md:grid-cols-2">
        <ThemeChart title="Most reported pain points" data={d.pain} category="pain_point" n={n} active={filters.category === "pain_point"} href={drillHref("pain_point")} /><ThemeChart title="Existing marketing tools" data={d.tools} category="tool" n={n} active={filters.category === "tool"} href={drillHref("tool")} />
        <ThemeChart title="Most requested features" data={d.features} category="feature_request" n={n} active={filters.category === "feature_request"} href={drillHref("feature_request")} /><ThemeChart title="AI adoption barriers (trust, objections)" data={d.barriers} category="trust_concern" n={n} active={filters.category === "trust_concern"} href={drillHref("trust_concern")} />
        <ThemeChart title="Automation opportunities" data={d.automation} category="automation_opportunity" n={n} active={filters.category === "automation_opportunity"} href={drillHref("automation_opportunity")} /><ThemeChart title="Emerging product opportunities" data={d.opportunities} category="unmet_need" n={n} active={filters.category === "unmet_need"} href={drillHref("unmet_need")} />
        <ThemeChart title="Respondents by industry" data={d.byIndustry} category="" n={d.counts.respondents} active={false} href={drillHref("")} /><ThemeChart title="Respondents by designation" data={d.byDesignation} category="" n={d.counts.respondents} active={false} href={drillHref("")} />
      </div>
      <p className="text-xs text-muted">Each bar counts distinct respondents for identical statement wording, so one person is never counted twice.</p>
      {filters.category && d.drillLabel && <Card className="space-y-2 p-4" data-testid="drill"><div className="flex items-center gap-2"><h3 className="text-sm font-medium">{d.drillLabel}: original customer evidence</h3><Link className="text-xs underline" href={clearHref}>Clear</Link></div>
        <ul className="divide-y divide-border">{d.drill.map((r) => <li key={r.id} className="py-2 text-[13px]"><Link className="font-medium underline" href={`/conversations?prospect=${r.prospectId}`}>{r.who}{r.company ? `, ${r.company}` : ""}</Link> {r.simulated && <Badge tone="warning">Simulated</Badge>}<p>{r.statement}</p>{r.kind === "explicit" ? <blockquote className="border-l-2 border-primary pl-2 text-xs text-muted">Customer: “{r.quote}”</blockquote> : r.kind === "unattributed" ? <blockquote className="border-l-2 border-warning pl-2 text-xs text-muted">Speaker not confirmed: “{r.quote}”</blockquote> : <p className="text-xs text-muted">AI interpretation – no direct quote</p>}</li>)}{!d.drill.length && <li className="py-3 text-xs text-muted">Nothing for this filter.</li>}</ul></Card>}
      <Card className="space-y-2 p-4"><div className="flex items-center gap-2"><h3 className="text-sm font-medium">Consolidated GTM research summary</h3><Button size="sm" onClick={gen} disabled={a.pending}>{a.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Generate</Button>{summary && <CopyButton label="Copy summary" getText={() => summary} />}</div><ErrorNote error={a.error} />{summary ? <p className="whitespace-pre-wrap text-[13px]">{summary}</p> : <p className="text-xs text-muted">Uses retrieved evidence only, with sources. Generated on request (one AI call).</p>}</Card>
    </div>
  );
}
