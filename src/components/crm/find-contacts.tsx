"use client";
import Link from "next/link";
import { useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Badge, Button, Card, Field, Input } from "@/components/ui/primitives";
import { estimateRevealAction, revealAction, searchPeopleAction } from "@/app/actions/integrations";
import { ErrorNote, useAction } from "./use-action";
import type { ApolloHit, RevealOutcome } from "@/server/integrations/apollo";

const SEN = ["c_suite", "vp", "head", "director", "manager", "senior"];
const OUT: Record<RevealOutcome["result"], string> = { created: "Added to contacts", existing: "Already in contacts", no_email: "No business email found", suppressed: "Suppressed – not added", error: "Failed" };

export function FindContacts({ companyId, domain, configured }: { companyId: string; domain: string | null; configured: boolean }) {
  const s = useAction(); const r = useAction(); const [titles, setTitles] = useState("Marketing, Growth"); const [sen, setSen] = useState<string[]>([]); const [dept, setDept] = useState("");
  const [hits, setHits] = useState<ApolloHit[] | null>(null); const [total, setTotal] = useState(0); const [sel, setSel] = useState<string[]>([]); const [est, setEst] = useState<{ maxCredits: number; alreadyRevealed: number } | null>(null); const [out, setOut] = useState<RevealOutcome[] | null>(null);
  if (!configured) return <Card className="p-3 text-xs text-muted">Find contacts needs <code>APOLLO_API_KEY</code> (Settings → Integrations shows how). You can still add people manually.</Card>;
  const search = () => s.run(() => searchPeopleAction({ companyId, titles: titles.split(",").map((x) => x.trim()).filter(Boolean), seniorities: sen, department: dept || undefined }), { refresh: false, onOk: (d) => { setHits(d.hits); setTotal(d.total); setSel([]); setEst(null); setOut(null); } });
  const pick = (id: string) => { const n = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]; setSel(n); setOut(null); setEst(null); if (n.length) void estimateRevealAction(n).then((e) => e.ok && setEst(e.data)); };
  return (
    <Card className="space-y-3 p-3" data-testid="find-contacts">
      <div><h4 className="text-sm font-medium">Find contacts</h4><p className="text-xs text-muted">Search is free and shows no emails. Pick people, then reveal their business emails (uses Apollo credits).</p></div>
      <div className="flex flex-wrap items-end gap-2"><Field label="Job titles (comma-separated)"><Input value={titles} onChange={(e) => setTitles(e.target.value)} className="w-64" /></Field><Button variant="primary" disabled={s.pending || !domain} onClick={() => void search()}>{s.pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}Find contacts</Button>{!domain && <span className="text-xs text-danger">Add a website/domain to this company first.</span>}</div>
      <details className="text-xs"><summary className="cursor-pointer text-muted">Filters</summary><div className="mt-2 flex flex-wrap items-end gap-3"><Field label="Department / keyword"><Input value={dept} onChange={(e) => setDept(e.target.value)} className="w-48" /></Field><fieldset className="flex flex-wrap gap-2"><legend className="text-xs text-muted">Seniority</legend>{SEN.map((x) => <label key={x} className="flex items-center gap-1"><input type="checkbox" checked={sen.includes(x)} onChange={() => setSen(sen.includes(x) ? sen.filter((y) => y !== x) : [...sen, x])} />{x}</label>)}</fieldset></div></details>
      <ErrorNote error={s.error ?? r.error} />
      {hits && (hits.length ? <>
        <p className="text-xs text-muted">{total} match(es) · showing {hits.length}. Last names are hidden by Apollo until a reveal.</p>
        <ul className="divide-y divide-border rounded-md border border-border text-[13px]">{hits.map((h) => <li key={h.apolloId} className="flex items-center gap-3 px-3 py-2"><input type="checkbox" aria-label={`Select ${h.firstName ?? "person"}`} disabled={h.status === "in_crm"} checked={sel.includes(h.apolloId)} onChange={() => pick(h.apolloId)} /><div className="min-w-0 flex-1"><div className="truncate"><b>{h.firstName ?? "—"} {h.lastNameObfuscated ?? ""}</b> <span className="text-muted">{h.title ?? "Title unknown"}</span></div></div>{h.status === "in_crm" ? <Link className="text-xs text-primary" href={`/prospects/${h.prospectId}`}>In contacts</Link> : h.status === "revealed" ? <Badge tone="neutral">Revealed earlier</Badge> : <Badge tone={h.hasEmail ? "success" : "neutral"}>{h.hasEmail ? "Email available" : "No email listed"}</Badge>}</li>)}</ul>
        {!!sel.length && <div className="flex flex-wrap items-center gap-3 rounded-md bg-subtle p-2.5 text-xs"><span>{sel.length} selected · will use <b>up to {est?.maxCredits ?? sel.length} Apollo credit(s)</b> (1 per email{est?.alreadyRevealed ? `; ${est.alreadyRevealed} already revealed are free` : ""}; no phone numbers).</span><Button variant="primary" size="sm" disabled={r.pending || !est} onClick={() => void r.run(() => revealAction({ apolloIds: sel, companyId, confirmMaxCredits: est!.maxCredits }), { onOk: (d) => { setOut(d.outcomes); setSel([]); } })}>{r.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Reveal emails &amp; add</Button></div>}
      </> : <p className="text-xs text-muted">No people found. Try broader titles.</p>)}
      {out && <ul className="space-y-0.5 text-xs" role="status">{out.map((o) => <li key={o.apolloId}>{OUT[o.result]}{o.emailStatus ? ` (email ${o.emailStatus})` : ""}{o.message ? ` – ${o.message}` : ""}{o.prospectId && <> · <Link className="text-primary" href={`/prospects/${o.prospectId}`}>Open</Link></>}</li>)}<li className="text-muted">Apollo email status is a vendor signal, not verification by you.</li></ul>}
    </Card>
  );
}
