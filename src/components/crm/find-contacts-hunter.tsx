"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Badge, Button, Card, Field, Select } from "@/components/ui/primitives";
import { addContactsAction, previewContactSearchAction, searchContactsAction } from "@/app/actions/integrations";
import { ErrorNote, useAction } from "./use-action";
import type { AddOutcome, HunterPerson } from "@/server/integrations/hunter";

const DEPTS = ["", "marketing", "executive", "sales", "product", "communication", "management", "operations", "design", "it"]; const SEN = ["", "executive", "senior", "junior"];
const OUT: Record<AddOutcome["result"], string> = { created: "Added to contacts", existing: "Already in contacts", suppressed: "Suppressed – not added", error: "Failed" };

export function FindContactsHunter({ companyId, domain }: { companyId: string; domain: string | null }) {
  const s = useAction(); const a = useAction(); const [dept, setDept] = useState("marketing"); const [sen, setSen] = useState(""); const [people, setPeople] = useState<HunterPerson[] | null>(null); const [meta, setMeta] = useState<{ cached: boolean; creditsUsed: number; domain: string } | null>(null); const [sel, setSel] = useState<string[]>([]); const [out, setOut] = useState<AddOutcome[] | null>(null); const [credits, setCredits] = useState<number | null>(null);
  const filt = () => ({ companyId, department: dept || undefined, seniority: sen || undefined });
  useEffect(() => { void previewContactSearchAction(filt()).then((r) => setCredits(r.ok ? r.data.maxCredits : null)); }, [dept, sen]);   // eslint-disable-line react-hooks/exhaustive-deps
  const search = () => s.run(() => searchContactsAction(filt()), { refresh: false, onOk: (d) => { setPeople(d.people); setMeta({ cached: d.cached, creditsUsed: d.creditsUsed, domain: d.domain }); setSel([]); setOut(null); } });
  return (
    <Card className="space-y-3 p-3" data-testid="find-contacts">
      <div><h4 className="text-sm font-medium">Find contacts (Hunter)</h4><p className="text-xs text-muted">Searching a company uses Hunter credits and returns people with their emails. Adding people to your contacts is free. Repeat searches within 7 days are free.</p></div>
      <div className="flex flex-wrap items-end gap-2"><Field label="Department"><Select value={dept} onChange={(e) => setDept(e.target.value)}>{DEPTS.map((x) => <option key={x} value={x}>{x || "Any"}</option>)}</Select></Field><Field label="Seniority"><Select value={sen} onChange={(e) => setSen(e.target.value)}>{SEN.map((x) => <option key={x} value={x}>{x || "Any"}</option>)}</Select></Field>
        <Button variant="primary" disabled={s.pending || !domain} onClick={() => void search()}>{s.pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}Find contacts{credits !== null && ` (${credits === 0 ? "free – cached" : "up to 1 credit"})`}</Button>{!domain && <span className="text-xs text-danger">Add a website/domain to this company first.</span>}</div>
      <ErrorNote error={s.error ?? a.error} />
      {meta && <p className="text-xs text-muted" role="status">{meta.cached ? "From your saved search (no credit used)." : `Used ${meta.creditsUsed} Hunter credit(s).`} {people?.length ?? 0} person(s) at {meta.domain}. Hunter&apos;s email status is a vendor signal, not verification by you.</p>}
      {people && (people.length ? <>
        <ul className="divide-y divide-border rounded-md border border-border text-[13px]">{people.map((p) => <li key={p.email} className="flex items-center gap-3 px-3 py-2"><input type="checkbox" aria-label={`Select ${p.firstName ?? p.email}`} disabled={p.status === "in_crm"} checked={sel.includes(p.email)} onChange={() => setSel(sel.includes(p.email) ? sel.filter((x) => x !== p.email) : [...sel, p.email])} /><div className="min-w-0 flex-1"><div className="truncate"><b>{p.firstName} {p.lastName}</b> <span className="text-muted">{p.position ?? "Title unknown"}</span></div><div className="truncate text-xs text-muted">{p.email}</div></div>{p.verification && <Badge tone={p.verification === "valid" ? "success" : "neutral"}>{p.verification}</Badge>}{p.confidence !== null && <span className="text-xs text-muted">{p.confidence}%</span>}{p.status === "in_crm" && <Badge tone="neutral">In contacts</Badge>}</li>)}</ul>
        {!!sel.length && <div className="flex items-center gap-3 rounded-md bg-subtle p-2.5 text-xs"><span>{sel.length} selected (free to add).</span><Button variant="primary" size="sm" disabled={a.pending} onClick={() => void a.run(() => addContactsAction({ domain: meta!.domain, emails: sel, companyId, department: dept || undefined, seniority: sen || undefined }), { onOk: (r) => { setOut(r); setSel([]); } })}>{a.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Add to contacts</Button></div>}
      </> : <p className="text-xs text-muted">No named people found. Try removing the filters.</p>)}
      {out && <ul className="space-y-0.5 text-xs" role="status">{out.map((o) => <li key={o.email}>{OUT[o.result]}{o.message ? ` – ${o.message}` : ""}{o.prospectId && <> · <Link className="text-primary" href={`/prospects/${o.prospectId}`}>Open</Link></>}</li>)}</ul>}
    </Card>
  );
}
