"use client";
import Link from "next/link";
import { useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Badge, Button, Card, Field, Input } from "@/components/ui/primitives";
import { addCompaniesAction, findCompaniesAction } from "@/app/actions/integrations";
import { ErrorNote, useAction } from "./use-action";
import type { CompanyCandidate } from "@/server/integrations/serper";

export function FindCompanies({ configured }: { configured: boolean }) {
  const s = useAction(); const a = useAction(); const [q, setQ] = useState(""); const [cc, setCc] = useState(""); const [list, setList] = useState<CompanyCandidate[] | null>(null); const [sel, setSel] = useState<string[]>([]); const [note, setNote] = useState<string | null>(null); const [out, setOut] = useState<{ domain: string; result: string; companyId?: string }[] | null>(null);
  if (!configured) return <Card className="p-3 text-xs text-muted">Find companies needs <code>SERPER_API_KEY</code> or <code>SERPAPI_API_KEY</code> (see Settings → Integrations). You can still add companies manually or by CSV.</Card>;
  return (
    <details className="rounded-lg border border-border" data-testid="find-companies"><summary className="cursor-pointer px-3 py-2 text-sm font-medium">Find companies (web search)</summary>
      <div className="space-y-3 border-t border-border p-3">
        <p className="text-xs text-muted">Describe the kind of company, for example “B2B SaaS marketing automation startups”. Each fresh search uses 1 Serper credit; repeats within 24 hours are free. Results are public web hits, not verified.</p>
        <div className="flex flex-wrap items-end gap-2"><Field label="What kind of companies?"><Input value={q} onChange={(e) => setQ(e.target.value)} className="w-80" placeholder="e.g. D2C skincare brands India" /></Field><Field label="Country (optional, 2 letters)"><Input value={cc} onChange={(e) => setCc(e.target.value.slice(0, 2))} className="w-20" placeholder="us" /></Field>
          <Button variant="primary" disabled={s.pending || q.trim().length < 3} onClick={() => void s.run(() => findCompaniesAction({ query: q, country: cc.length === 2 ? cc : undefined }), { refresh: false, onOk: (d) => { setList(d.candidates); setSel([]); setOut(null); setNote(d.cached ? "From your saved search (no credit used)." : "Used 1 search credit."); } })}>{s.pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}Search</Button></div>
        <ErrorNote error={s.error ?? a.error} />{note && <p className="text-xs text-muted" role="status">{note}</p>}
        {list && (list.length ? <><ul className="divide-y divide-border rounded-md border border-border text-[13px]">{list.map((x) => <li key={x.domain} className="flex items-start gap-3 px-3 py-2"><input type="checkbox" className="mt-1" aria-label={`Select ${x.name}`} disabled={x.status === "in_crm"} checked={sel.includes(x.domain)} onChange={() => setSel(sel.includes(x.domain) ? sel.filter((d) => d !== x.domain) : [...sel, x.domain])} /><div className="min-w-0 flex-1"><div><b>{x.name}</b> <a className="text-xs text-primary" href={x.url} target="_blank" rel="noreferrer noopener">{x.domain}</a></div><div className="line-clamp-2 text-xs text-muted">{x.snippet}</div></div>{x.status === "in_crm" && <Link href={`/companies/${x.companyId}`}><Badge tone="neutral">In companies</Badge></Link>}</li>)}</ul>
          {!!sel.length && <Button variant="primary" size="sm" disabled={a.pending} onClick={() => void a.run(() => addCompaniesAction(list.filter((x) => sel.includes(x.domain)).map((x) => ({ domain: x.domain, name: x.name }))), { onOk: (r) => { setOut(r); setSel([]); } })}>{a.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Add {sel.length} to companies</Button>}</> : <p className="text-xs text-muted">No company websites found. Try a more specific description.</p>)}
        {out && <ul className="space-y-0.5 text-xs" role="status">{out.map((o) => <li key={o.domain}>{o.domain}: {o.result === "created" ? "added" : o.result === "existing" ? "already in companies" : "failed"}{o.companyId && <> · <Link className="text-primary" href={`/companies/${o.companyId}`}>Open → find contacts</Link></>}</li>)}</ul>}
      </div></details>
  );
}
