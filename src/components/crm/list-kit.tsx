"use client";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronDown, Columns3, Download, Filter, Search, X } from "lucide-react";
import { Badge, Button, Input, Select } from "@/components/ui/primitives";
import { saveViewAction, deleteViewAction, archiveCompaniesAction, archiveProspectsAction, bulkTagsAction, assignCampaignAction, listIdsAction } from "@/app/actions/crm";
import { ErrorNote, useAction } from "./use-action";
import { cn } from "@/lib/utils";

export function useListParams() {
  const router = useRouter(); const pathname = usePathname(); const sp = useSearchParams();
  const get = (k: string) => sp.get(k) ?? ""; const getAll = (k: string) => (sp.get(k) ?? "").split(",").filter(Boolean);
  const set = (updates: Record<string, string | string[] | null>, keepPage = false) => {
    const n = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(updates)) { const s = Array.isArray(v) ? v.join(",") : v; if (!s) n.delete(k); else n.set(k, s); }
    if (!keepPage) n.delete("page");
    router.push(`${pathname}${n.toString() ? `?${n}` : ""}`);
  };
  return { get, getAll, set, params: sp.toString(), pathname };
}

export function SearchBox({ placeholder }: { placeholder: string }) {
  const { get, set } = useListParams();
  const [v, setV] = useState(get("q")); const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  return (
    <div className="relative w-full sm:w-72">
      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
      <Input value={v} aria-label={placeholder} placeholder={placeholder} className="pl-8" onChange={(e) => { setV(e.target.value); clearTimeout(t.current); t.current = setTimeout(() => set({ q: e.target.value }), 350); }} />
    </div>
  );
}

export function MultiFilter({ label, param, options }: { label: string; param: string; options: { value: string; label: string }[] }) {
  const { getAll, set } = useListParams(); const sel = getAll(param);
  if (!options.length) return null;
  return (
    <details className="group relative">
      <summary className={cn("flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-md border px-2.5 text-[13px] hover:bg-subtle", sel.length ? "border-primary bg-primary-soft text-primary" : "border-border-strong bg-surface")}>
        {label}{sel.length > 0 && <span className="rounded bg-primary px-1 text-[10px] text-primary-fg">{sel.length}</span>}<ChevronDown className="h-3 w-3 opacity-60" />
      </summary>
      <div className="absolute z-20 mt-1 max-h-64 w-56 overflow-auto rounded-lg border border-border bg-surface p-1 shadow-lg">
        {options.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] hover:bg-subtle">
            <input type="checkbox" checked={sel.includes(o.value)} onChange={() => set({ [param]: sel.includes(o.value) ? sel.filter((x) => x !== o.value) : [...sel, o.value] })} />
            <span className="truncate">{o.label}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

export function ActiveFilters({ ignore = ["page", "pageSize", "sort", "dir", "archived"] }: { ignore?: string[] }) {
  const sp = useSearchParams(); const { set } = useListParams();
  const entries = [...sp.entries()].filter(([k, v]) => v && !ignore.includes(k));
  if (!entries.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {entries.map(([k, v]) => <Badge key={k} tone="primary" className="gap-1.5 py-1">{k}: {v.length > 40 ? `${v.slice(0, 40)}…` : v}<button aria-label={`Remove ${k} filter`} className="cursor-pointer" onClick={() => set({ [k]: null })}><X className="h-3 w-3" /></button></Badge>)}
      <button className="cursor-pointer text-xs text-muted underline" onClick={() => set(Object.fromEntries(entries.map(([k]) => [k, null])))}>Clear all</button>
    </div>
  );
}

export function SelectFilter({ label, param, options }: { label: string; param: string; options: { value: string; label: string }[] }) {
  const { get, set } = useListParams();
  return <Select aria-label={label} className="w-auto" value={get(param)} onChange={(e) => set({ [param]: e.target.value })}><option value="">{label}: any</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>;
}

export function Pager({ page, pages, total, pageSize }: { page: number; pages: number; total: number; pageSize: number }) {
  const { set } = useListParams();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
      <span>{total === 0 ? "No results" : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`}</span>
      <div className="flex items-center gap-2">
        <Select aria-label="Rows per page" className="h-7 w-auto text-xs" value={String(pageSize)} onChange={(e) => set({ pageSize: e.target.value })}>{[10, 25, 50, 100, 200].map((n) => <option key={n} value={n}>{n} / page</option>)}</Select>
        <Button size="sm" disabled={page <= 1} onClick={() => set({ page: String(page - 1) }, true)}>Previous</Button>
        <span>Page {page} of {pages}</span>
        <Button size="sm" disabled={page >= pages} onClick={() => set({ page: String(page + 1) }, true)}>Next</Button>
      </div>
    </div>
  );
}

export function ExportButton({ href }: { href: string }) {
  const { params } = useListParams();
  return <a href={`${href}${params ? `?${params}` : ""}`} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] hover:bg-subtle"><Download className="h-3.5 w-3.5" />Export CSV</a>;
}

export function ViewsMenu({ type, views }: { type: "company" | "prospect"; views: { id: string; name: string; config: unknown }[] }) {
  const { params, pathname } = useListParams(); const router = useRouter();
  const [name, setName] = useState(""); const { run, error } = useAction();
  return (
    <details className="relative">
      <summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-[13px] hover:bg-subtle"><Filter className="h-3.5 w-3.5" />Views{views.length > 0 && <span className="text-[10px] text-muted">{views.length}</span>}</summary>
      <div className="absolute right-0 z-20 mt-1 w-72 rounded-lg border border-border bg-surface p-2 shadow-lg">
        {views.length === 0 && <p className="px-2 py-1.5 text-xs text-muted">No saved views yet.</p>}
        {views.map((v) => (
          <div key={v.id} className="flex items-center gap-1 rounded px-2 py-1 hover:bg-subtle">
            <button className="min-w-0 flex-1 cursor-pointer truncate text-left text-[13px]" onClick={() => router.push(`${pathname}?${(v.config as { params: string }).params}`)}>{v.name}</button>
            <button aria-label={`Delete view ${v.name}`} className="cursor-pointer text-muted hover:text-danger" onClick={() => void run(() => deleteViewAction(v.id))}><X className="h-3.5 w-3.5" /></button>
          </div>
        ))}
        <form className="mt-2 flex gap-1.5 border-t border-border pt-2" onSubmit={(e) => { e.preventDefault(); void run(() => saveViewAction(type, name, params.replace(/(^|&)page=\d+/, "")), { onOk: () => setName("") }); }}>
          <Input aria-label="View name" placeholder="Save current filters as…" value={name} onChange={(e) => setName(e.target.value)} className="h-7 text-xs" />
          <Button size="sm" type="submit" disabled={!name.trim()}>Save</Button>
        </form>
        <ErrorNote error={error} />
      </div>
    </details>
  );
}

export type Col<T> = { id: string; label: string; sort?: string; cell: (r: T) => React.ReactNode; defaultHidden?: boolean; className?: string; locked?: boolean };

export function ColumnMenu<T>({ cols, hidden, setHidden }: { cols: Col<T>[]; hidden: string[]; setHidden: (h: string[]) => void }) {
  return (
    <details className="relative">
      <summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-[13px] hover:bg-subtle"><Columns3 className="h-3.5 w-3.5" />Columns</summary>
      <div className="absolute right-0 z-20 mt-1 w-52 rounded-lg border border-border bg-surface p-1 shadow-lg">
        {cols.filter((c) => !c.locked).map((c) => (
          <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] hover:bg-subtle"><input type="checkbox" checked={!hidden.includes(c.id)} onChange={() => setHidden(hidden.includes(c.id) ? hidden.filter((x) => x !== c.id) : [...hidden, c.id])} />{c.label}</label>
        ))}
      </div>
    </details>
  );
}

const colEvt = "gtm-cols";
export function useHiddenColumns<T>(tableId: string, cols: Col<T>[]): [string[], (h: string[]) => void] {
  const def = useMemo(() => cols.filter((c) => c.defaultHidden).map((c) => c.id), [cols]);
  const key = `gtm.cols.${tableId}`;
  const subscribe = (cb: () => void) => { window.addEventListener(colEvt, cb); return () => window.removeEventListener(colEvt, cb); };
  const raw = useSyncExternalStore(subscribe, () => { try { return localStorage.getItem(key); } catch { return null; } }, () => null);
  let hidden = def; try { if (raw) hidden = JSON.parse(raw); } catch {}
  return [hidden, (h) => { try { localStorage.setItem(key, JSON.stringify(h)); } catch {} window.dispatchEvent(new Event(colEvt)); }];
}

export function DataTable<T extends { id: string }>({ rows, cols, hidden, selected, setSelected, empty }: { rows: T[]; cols: Col<T>[]; hidden: string[]; selected: Set<string>; setSelected: (s: Set<string>) => void; empty: React.ReactNode }) {
  const { get, set } = useListParams(); const sort = get("sort"); const dir = get("dir") || "desc";
  const visible = cols.filter((c) => !hidden.includes(c.id));
  const all = rows.length > 0 && rows.every((r) => selected.has(r.id));
  if (!rows.length) return <>{empty}</>;
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-surface">
      <table className="w-full min-w-[640px] border-collapse text-[13px]">
        <thead className="bg-subtle text-left text-xs text-muted">
          <tr>
            <th className="w-9 px-3 py-2"><input type="checkbox" aria-label="Select all on this page" checked={all} onChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.id)))} /></th>
            {visible.map((c) => (
              <th key={c.id} className={cn("px-3 py-2 font-medium whitespace-nowrap", c.className)} aria-sort={c.sort && sort === c.sort ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                {c.sort ? <button className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground" onClick={() => set({ sort: c.sort!, dir: sort === c.sort && dir === "asc" ? "desc" : "asc" }, true)}>{c.label}{sort === c.sort && (dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}</button> : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.id} data-kb-item className={cn("group transition-colors hover:bg-subtle/60", selected.has(r.id) && "bg-primary-soft/40")}>
              <td className="px-3 py-2"><input type="checkbox" aria-label="Select row" checked={selected.has(r.id)} onChange={() => { const n = new Set(selected); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); setSelected(n); }} /></td>
              {visible.map((c) => <td key={c.id} className={cn("px-3 py-2 align-middle", c.className)}>{c.cell(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BulkBar({ type, selected, clear, archivedView, total, campaigns }: { type: "company" | "prospect"; selected: Set<string>; clear: () => void; archivedView: boolean; total: number; campaigns: { id: string; name: string }[] }) {
  const { params } = useListParams(); const { run, error, pending } = useAction();
  const [ids, setIds] = useState<string[] | null>(null); const [tag, setTag] = useState(""); const [camp, setCamp] = useState(""); const [msg, setMsg] = useState("");
  const target = ids ?? [...selected];
  if (!selected.size) return null;
  const done = (m: string) => () => { setMsg(m); setIds(null); clear(); };
  return (
    <div role="region" aria-label="Bulk actions" className="sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-border-strong bg-surface p-2.5 shadow-lg">
      <span className="text-[13px] font-medium">{target.length} selected</span>
      {ids === null && total > selected.size && <button className="cursor-pointer text-xs text-primary underline" onClick={async () => { const r = await listIdsAction(type, params); if (r.ok) setIds(r.data); }}>Select all {total} matching</button>}
      <Input aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)} placeholder="tag" className="h-8 w-28" />
      <Button size="sm" disabled={!tag.trim() || pending} onClick={() => void run(() => bulkTagsAction(type, target, { add: [tag] }), { onOk: () => { setTag(""); done("Tag added")(); } })}>Add tag</Button>
      <Button size="sm" disabled={!tag.trim() || pending} onClick={() => void run(() => bulkTagsAction(type, target, { remove: [tag] }), { onOk: () => { setTag(""); done("Tag removed")(); } })}>Remove tag</Button>
      <Select aria-label="Campaign" className="h-8 w-40" value={camp} onChange={(e) => setCamp(e.target.value)}><option value="">Campaign…</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
      <Button size="sm" disabled={!camp || pending} onClick={() => void run(() => assignCampaignAction(camp, type === "company" ? { companyIds: target } : { prospectIds: target }), { onOk: done("Added to campaign") })}>Add to campaign</Button>
      <Button size="sm" variant={archivedView ? "secondary" : "danger-ghost"} disabled={pending} onClick={() => void run(() => (type === "company" ? archiveCompaniesAction : archiveProspectsAction)(target, !archivedView), { onOk: done(archivedView ? "Restored" : "Archived") })}>{archivedView ? "Restore" : "Archive"}</Button>
      <Button size="sm" variant="ghost" onClick={clear}>Clear</Button>
      {msg && <span role="status" className="text-xs text-success">{msg}</span>}
      <ErrorNote error={error} />
    </div>
  );
}
export { Link };
