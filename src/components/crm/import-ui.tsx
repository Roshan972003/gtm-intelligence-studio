"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Check, Download, FileUp, Loader2 } from "lucide-react";
import { Field, Badge, Button, Card, Label, Select } from "@/components/ui/primitives";
import { TARGETS, TARGET_LABELS, CSV_LIMITS, type ImportKind, type Mapping, type Target } from "@/lib/crm/csv";
import { commitImportAction, createImportAction, detectImportAction, setRowResolutionAction } from "@/app/actions/crm";
import { ErrorNote, useAction } from "./use-action";
import { formatDate } from "@/lib/utils";

const KIND_HELP: Record<ImportKind, string> = { companies: "One row per company.", prospects: "One row per person; an email or LinkedIn URL is required. Company columns link or create the company.", combined: "Company and person on the same row (the usual export shape)." };

export function ImportWizard({ batches }: { batches: { id: string; filename: string | null; kind: string; status: string; counts: Record<string, number>; createdAt: Date | string }[] }) {
  const router = useRouter(); const sp = useSearchParams();
  const [kind, setKind] = useState<ImportKind>((sp.get("kind") as ImportKind) || "combined"); const [mode, setMode] = useState<"skip" | "review">("review");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [det, setDet] = useState<{ headers: string[]; sample: string[][]; rowCount: number; warnings: string[] } | null>(null); const [mapping, setMapping] = useState<Mapping>({});
  const { run, pending, error } = useAction();
  const load = async (f: File) => {
    if (f.size > CSV_LIMITS.maxBytes) { setFile(null); setDet(null); return; }
    const text = await f.text(); setFile({ name: f.name, text });
    await run(() => detectImportAction(text, kind), { refresh: false, onOk: (d) => { setDet(d); setMapping(d.mapping); } });
  };
  const redetect = (k: ImportKind) => { setKind(k); if (file) void run(() => detectImportAction(file.text, k), { refresh: false, onOk: (d) => { setDet(d); setMapping(d.mapping); } }); };
  return (
    <div className="space-y-6">
      <div><h2 className="text-lg font-semibold tracking-tight">Import CSV</h2><p className="max-w-2xl text-[13px] text-muted">Upload, map columns, review validation and duplicates, then confirm. Nothing is written until you confirm, existing data is never overwritten, and suppressed contacts are blocked.</p></div>
      <Card className="space-y-4 p-4 sm:p-5">
        <h3 className="text-sm font-medium">1 · Upload</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="What are you importing?" hint={<p className="mt-1 text-[11px] text-muted">{KIND_HELP[kind]}</p>}><Select value={kind} onChange={(e) => redetect(e.target.value as ImportKind)}><option value="combined">Companies + prospects</option><option value="prospects">Prospects</option><option value="companies">Companies only</option></Select></Field>
          <Field label="When records conflict" hint={<p className="mt-1 text-[11px] text-muted">Either way, nothing is overwritten.</p>}><Select value={mode} onChange={(e) => setMode(e.target.value as "skip")}><option value="review">Let me review each conflict</option><option value="skip">Skip conflicting rows</option></Select></Field>
          <div><Label htmlFor="csv">CSV file</Label><label htmlFor="csv" className="flex h-8 cursor-pointer items-center gap-2 rounded-md border border-dashed border-border-strong px-2.5 text-[13px] hover:bg-subtle"><FileUp className="h-3.5 w-3.5" />{file?.name ?? "Choose file…"}</label><input id="csv" type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = ""; }} />
            <p className="mt-1 text-[11px] text-muted">Max {CSV_LIMITS.maxBytes / 1024 / 1024} MB / {CSV_LIMITS.maxRows} rows · UTF-8 · <a className="underline" href="/api/sample-csv"><Download className="mr-0.5 inline h-3 w-3" />sample template</a></p></div>
        </div>
        <ErrorNote error={error} />
      </Card>

      {det && file && (
        <Card className="space-y-3 p-4 sm:p-5">
          <div className="flex items-center justify-between"><h3 className="text-sm font-medium">2 · Map columns</h3><span className="text-xs text-muted">{det.rowCount} data rows</span></div>
          {det.warnings.map((w) => <p key={w} className="flex gap-1.5 rounded-md bg-warning-soft px-2.5 py-1.5 text-xs text-warning"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{w}</p>)}
          <div className="overflow-x-auto rounded-md border border-border"><table className="w-full min-w-[520px] text-[13px]"><thead className="bg-subtle text-left text-xs text-muted"><tr><th className="px-3 py-2">CSV column</th><th className="px-3 py-2">Sample</th><th className="px-3 py-2">Import as</th></tr></thead>
            <tbody className="divide-y divide-border">{det.headers.map((h, i) => <tr key={`${h}-${i}`}><td className="px-3 py-2 font-medium">{h || <i className="text-muted">(blank)</i>}</td><td className="max-w-[260px] truncate px-3 py-2 text-xs text-muted">{det.sample.map((r) => r[i]).filter(Boolean).slice(0, 2).join(" · ") || "–"}</td>
              <td className="px-3 py-2"><Select aria-label={`Map ${h}`} className="h-7 text-xs" value={mapping[h] ?? "ignore"} onChange={(e) => setMapping((m) => ({ ...m, [h]: e.target.value as Target | "ignore" }))}><option value="ignore">Ignore</option>{TARGETS.filter((t) => kind === "companies" ? !t.startsWith("prospect.") : true).map((t) => <option key={t} value={t}>{TARGET_LABELS[t]}</option>)}</Select></td></tr>)}</tbody></table></div>
          <div className="flex items-center gap-2"><Button variant="primary" disabled={pending} onClick={() => void run(() => createImportAction({ csvText: file.text, filename: file.name, kind, mode, mapping }), { refresh: false, onOk: (id) => router.push(`/import/${id}`) })}>{pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}3 · Validate &amp; preview</Button><span className="text-xs text-muted">No records are created yet.</span></div>
        </Card>
      )}

      <section>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Recent imports</h3>
        {batches.length === 0 ? <p className="rounded-lg border border-dashed border-border-strong px-4 py-8 text-center text-[13px] text-muted">No imports yet.</p> : (
          <Card className="divide-y divide-border">{batches.map((b) => <Link key={b.id} href={`/import/${b.id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-subtle"><span className="min-w-0 flex-1 truncate font-medium">{b.filename ?? "Untitled"}</span><Badge tone="outline">{b.kind}</Badge><Badge tone={b.status === "committed" ? "success" : "warning"}>{b.status}</Badge><span className="text-xs text-muted">{b.counts.total ?? 0} rows · {b.counts.imported ?? 0} imported</span><span className="text-xs text-muted">{formatDate(new Date(b.createdAt).toISOString())}</span></Link>)}</Card>)}
      </section>
    </div>
  );
}

type Row = { id: string; rowNumber: number; status: string; resolution: string | null; data: { company: Record<string, unknown>; prospect: Record<string, unknown> }; issues: { severity: string; message: string; conflict?: { type: string; entity: string; existingId: string; existingName: string | null; diffs: { field: string; existing: unknown; incoming: unknown }[] } }[]; resultNote: string | null };
const TONE: Record<string, "success" | "danger" | "warning" | "neutral" | "primary"> = { new: "success", imported: "success", filled: "success", invalid: "danger", failed: "danger", blocked_suppressed: "danger", conflict: "warning", skipped: "neutral", unchanged: "neutral", duplicate_in_file: "neutral", blank: "neutral" };

export function ImportReview({ batch, rows, filter }: { batch: { id: string; filename: string | null; kind: string; mode: string; status: string; counts: Record<string, unknown>; createdAt: Date | string; committedAt: Date | string | null }; rows: Row[]; filter: string }) {
  const router = useRouter(); const { run, pending, error } = useAction(); const [confirm, setConfirm] = useState(false);
  const c = batch.counts as Record<string, number & string[] & string>; const committed = batch.status === "committed";
  // status names (used in URLs) differ from the count keys stored on the batch
  const KEY: Record<string, string> = { conflict: "conflicts", blocked_suppressed: "blockedSuppressed", duplicate_in_file: "duplicateInFile" };
  const show = (k: string, label: string, tone: "success" | "danger" | "warning" | "neutral") => <button key={k} onClick={() => router.push(`/import/${batch.id}${filter === k ? "" : `?status=${k}`}`)} aria-pressed={filter === k} className={`cursor-pointer rounded-lg border px-3 py-2 text-left ${filter === k ? "border-primary bg-primary-soft" : "border-border bg-surface hover:bg-subtle"}`}><div className="text-lg font-semibold tabular-nums">{Number(c[KEY[k] ?? k] ?? 0)}</div><div className="text-xs text-muted">{label}</div><span className="sr-only">{tone}</span></button>;
  const unresolved = Number(c.conflictsUnresolved ?? 0);
  const willImport = Number(c.new ?? 0) + rows.filter((r) => r.status === "conflict" && r.resolution && r.resolution !== "skip").length;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2"><Link href="/import" className="text-xs text-muted hover:underline">← Imports</Link><h2 className="text-lg font-semibold tracking-tight">{batch.filename ?? "Import"}</h2><Badge tone={committed ? "success" : "warning"}>{committed ? "Committed" : "Preview – nothing written yet"}</Badge><Badge tone="outline">{batch.kind}</Badge></div>
      {Boolean((c as unknown as { previouslyImportedAt?: string }).previouslyImportedAt) && <p className="flex gap-1.5 rounded-md bg-warning-soft px-3 py-2 text-xs text-warning"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />An identical file was already imported. Matching rows show as “unchanged”, so re-importing creates no duplicates.</p>}
      {(c as unknown as { warnings?: string[] }).warnings?.map((w) => <p key={w} className="rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">{w}</p>)}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {committed ? <>{show("imported", "Imported", "success")}{show("filled", "Updated (empty fields)", "success")}{show("skipped", "Skipped", "neutral")}{show("unchanged", "Already up to date", "neutral")}{show("invalid", "Invalid", "danger")}{show("blocked_suppressed", "Blocked (suppressed)", "danger")}{show("duplicate_in_file", "Duplicate in file", "neutral")}{show("failed", "Failed", "danger")}</>
          : <>{show("new", "New", "success")}{show("conflict", "Conflicts", "warning")}{show("unchanged", "Already up to date", "neutral")}{show("invalid", "Invalid", "danger")}{show("blocked_suppressed", "Blocked (suppressed)", "danger")}{show("duplicate_in_file", "Duplicate in file", "neutral")}{show("blank", "Blank", "neutral")}<div className="rounded-lg border border-border bg-surface px-3 py-2"><div className="text-lg font-semibold tabular-nums">{Number(c.total ?? 0)}</div><div className="text-xs text-muted">Total rows</div></div></>}
      </div>

      {!committed && (
        <Card className="space-y-3 p-4">
          {Number(c.conflicts ?? 0) > 0 && <div className="flex flex-wrap items-center gap-2 text-[13px]"><b>{unresolved}</b> unresolved conflict(s). Apply to all:
            <Button size="sm" disabled={pending} onClick={() => void run(() => setRowResolutionAction(batch.id, "all", "skip"))}>Skip all</Button>
            <Button size="sm" disabled={pending} onClick={() => void run(() => setRowResolutionAction(batch.id, "all", "fill_empty"))} title="Fills blank fields on existing records only">Fill empty fields (existing matches)</Button></div>}
          <ErrorNote error={error} />
          {!confirm ? <Button variant="primary" onClick={() => setConfirm(true)}>Review &amp; confirm import…</Button> : (
            <div className="space-y-2 rounded-md bg-subtle p-3 text-[13px]">
              <p>This will create about <b>{willImport}</b> new record row(s) and apply your conflict choices. Unresolved conflicts ({unresolved}) will be <b>skipped</b>. Existing values are never overwritten, suppressed contacts stay blocked, and nothing is sent.</p>
              <div className="flex gap-2"><Button variant="primary" disabled={pending} onClick={() => void run(() => commitImportAction(batch.id), { refresh: false, onOk: () => { setConfirm(false); router.refresh(); } })}>{pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Import now</Button><Button onClick={() => setConfirm(false)}>Back</Button></div>
            </div>)}
        </Card>
      )}
      {committed && <p className="flex items-center gap-1.5 text-[13px] text-success"><Check className="h-4 w-4" />Import applied {batch.committedAt && formatDate(new Date(batch.committedAt).toISOString())}. <Link href="/prospects" className="underline">View prospects</Link> · <Link href="/companies" className="underline">View companies</Link></p>}

      <div className="flex items-center gap-2 text-xs text-muted">Showing {filter ? <Badge tone="primary">{filter}</Badge> : "all"} rows{rows.length >= 300 ? " (first 300)" : ""}. {filter && <button className="cursor-pointer underline" onClick={() => router.push(`/import/${batch.id}`)}>Show all</button>}</div>
      <div className="overflow-x-auto rounded-lg border border-border bg-surface"><table className="w-full min-w-[720px] text-[13px]"><thead className="bg-subtle text-left text-xs text-muted"><tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Record</th><th className="px-3 py-2">Details</th>{!committed && <th className="px-3 py-2">Resolution</th>}</tr></thead>
        <tbody className="divide-y divide-border">{rows.map((r) => {
          const co = r.data.company; const pr = r.data.prospect; const cf = r.issues.find((i) => i.conflict)?.conflict;
          return (
            <tr key={r.id} className="align-top"><td className="px-3 py-2 tabular-nums text-muted">{r.rowNumber}</td><td className="px-3 py-2"><Badge tone={TONE[r.status] ?? "neutral"}>{r.status.replace(/_/g, " ")}</Badge></td>
              <td className="px-3 py-2"><div className="font-medium">{String(co.name ?? pr.displayName ?? "–")}</div><div className="text-xs text-muted">{String(pr.email ?? pr.linkedinUrl ?? co.domain ?? "")}</div></td>
              <td className="px-3 py-2 text-xs">
                {r.issues.map((i, k) => <div key={k} className={i.severity === "error" ? "text-danger" : "text-warning"}>{i.message}</div>)}
                {cf && cf.diffs.length > 0 && <ul className="mt-1 space-y-0.5 text-muted">{cf.diffs.map((d) => <li key={d.field}><b>{d.field}</b>: {d.existing ? <>existing “{String(d.existing).slice(0, 40)}” vs incoming “{String(d.incoming).slice(0, 40)}” <i>(kept)</i></> : <>empty → “{String(d.incoming).slice(0, 40)}” <i>(can fill)</i></>}</li>)}</ul>}
                {cf && <div className="mt-1"><Link className="underline" href={`/${cf.entity === "company" ? "companies" : "prospects"}/${cf.existingId}`}>Open existing {cf.existingName ?? "record"}</Link></div>}
                {r.resultNote && <div className="text-muted">{r.resultNote}</div>}</td>
              {!committed && <td className="px-3 py-2">{r.status === "conflict" ? <Select aria-label={`Resolution for row ${r.rowNumber}`} className="h-7 w-44 text-xs" value={r.resolution ?? ""} onChange={(e) => void run(() => setRowResolutionAction(batch.id, [r.id], e.target.value as "skip"))}><option value="" disabled>Choose…</option><option value="skip">Skip</option>{cf?.type === "existing_record" && <option value="fill_empty">Fill empty fields only</option>}{cf?.type === "possible_duplicate_company" && <><option value="create_new">Create as new company</option><option value="link_existing">Link to existing company</option></>}</Select> : <span className="text-xs text-muted">–</span>}</td>}
            </tr>);
        })}{rows.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-muted">No rows in this view.</td></tr>}</tbody></table></div>
    </div>
  );
}
