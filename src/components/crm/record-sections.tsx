"use client";
import { useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { Button, Card, Input, Label, Select, Textarea } from "@/components/ui/primitives";
import { fromInput, getPath, toInput, type FieldCfg, type SectionCfg } from "@/lib/crm/form-config";
import type { FieldInfo } from "@/server/services/provenance";
import { ProvenanceBadge } from "./bits";
import { ErrorNote, useAction } from "./use-action";
import { cn } from "@/lib/utils";
import type { R } from "@/app/actions/crm";

type Rec = Record<string, unknown>;
type Info = Record<string, Pick<FieldInfo, "origin" | "verification" | "conflicts">>;

function show(f: FieldCfg, v: unknown, labels?: Record<string, string>) {
  if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length) || v === "unknown" || v === "none" || v === "unset" || v === "unreviewed") return null;
  if (Array.isArray(v)) return f.kind === "tags" ? <span className="flex flex-wrap gap-1">{v.map((x) => <span key={String(x)} className="rounded bg-subtle px-1.5 py-0.5 text-xs">{String(x)}</span>)}</span> : <ul className="list-disc pl-4">{v.map((x) => <li key={String(x)}>{String(x)}</li>)}</ul>;
  const s = String(v);
  return <span className="whitespace-pre-wrap break-words">{f.kind === "select" ? (f.options?.find((o) => o.value === s)?.label ?? labels?.[s] ?? s) : s}</span>;
}

/** Read view: unknown stays visibly unknown; provenance shown where recorded. */
export function RecordView({ sections, record, info }: { sections: SectionCfg[]; record: Rec; info?: Info }) {
  return (
    <div className="space-y-5">
      {sections.map((s) => (
        <section key={s.id}>
          <h4 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">{s.title}</h4>
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {s.fields.map((f) => {
              const v = show(f, getPath(record, f.path)); const fi = info?.[f.path.split(".").pop()!] ?? info?.[f.path];
              return (
                <div key={f.path} className={cn(f.wide && "sm:col-span-2")}>
                  <dt className="flex items-center gap-1.5 text-xs text-muted">{f.label}{v && fi && <ProvenanceBadge origin={fi.origin} verification={fi.verification} conflicts={fi.conflicts} />}</dt>
                  <dd className="mt-0.5 text-[13px]">{v ?? <span className="text-muted">Unknown</span>}</dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </div>
  );
}

function Control({ f, value, onChange, error }: { f: FieldCfg; value: string; onChange: (v: string) => void; error?: string }) {
  const id = `f-${f.path}`;
  return (
    <div className={cn(f.wide && "md:col-span-2")}>
      <Label htmlFor={id}>{f.label}</Label>
      {f.kind === "textarea" || f.kind === "list" ? <Textarea id={id} rows={f.kind === "list" ? 3 : 3} value={value} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} />
        : f.kind === "select" ? <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>{f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
        : <Input id={id} type={f.kind === "number" ? "number" : f.kind === "date" ? "date" : "text"} min={f.kind === "number" ? 0 : undefined} value={value} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} />}
      {f.help && <p className="mt-0.5 text-[11px] text-muted">{f.help}</p>}
      {error && <p className="mt-0.5 text-[11px] text-danger">{error}</p>}
    </div>
  );
}

/**
 * Edit-in-place for a set of sections. Sends ONLY changed fields (never blanks untouched ones). Marketing paths are folded into
 * a `marketing` object. `onSave` receives the patch and returns the action result.
 */
export function EditableSections({ sections, record, info, onSave, canEdit = true, title, startEditing = false, onCancel, onSaved }: { sections: SectionCfg[]; record: Rec; info?: Info; onSave: (patch: Rec) => Promise<R<unknown>>; canEdit?: boolean; title?: string; startEditing?: boolean; onCancel?: () => void; onSaved?: (d: unknown) => void }) {
  const [editing, setEditing] = useState(startEditing);
  const fields = sections.flatMap((s) => s.fields);
  const init = () => Object.fromEntries(fields.map((f) => [f.path, toInput(f, getPath(record, f.path))]));
  const [vals, setVals] = useState<Record<string, string>>(init);
  const { run, pending, error, fieldErrors } = useAction();
  const save = () => {
    const base = init(); const patch: Rec = {}; const marketing: Rec = {};
    for (const f of fields) {
      if (vals[f.path] === base[f.path]) continue;
      const v = fromInput(f, vals[f.path]);
      if (f.path.startsWith("marketing.")) marketing[f.path.slice(10)] = v; else patch[f.path] = f.kind === "select" || f.kind === "text" || f.kind === "textarea" ? (v as string) : v;
    }
    if (Object.keys(marketing).length) patch.marketing = { ...((record.marketing as Rec) ?? {}), ...marketing };
    if (!Object.keys(patch).length) { setEditing(false); return; }
    void run(() => onSave(patch), { onOk: (d) => { setEditing(false); onSaved?.(d); } });
  };
  if (!editing) return (
    <div>
      <div className="mb-3 flex items-center justify-between">{title ? <h3 className="text-sm font-medium">{title}</h3> : <span />}{canEdit && <Button size="sm" onClick={() => { setVals(init()); setEditing(true); }}><Pencil className="h-3.5 w-3.5" />Edit</Button>}</div>
      <RecordView sections={sections} record={record} info={info} />
    </div>
  );
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save(); }}>
      {sections.map((s) => (
        <section key={s.id}>
          <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{s.title}</h4>{s.description && <p className="mb-2 text-[12px] text-muted">{s.description}</p>}
          <div className="grid gap-3 md:grid-cols-2">{s.fields.map((f) => <Control key={f.path} f={f} value={vals[f.path] ?? ""} onChange={(v) => setVals((x) => ({ ...x, [f.path]: v }))} error={fieldErrors[f.path.split(".").pop()!]} />)}</div>
        </section>
      ))}
      <ErrorNote error={error} />
      <div className="flex gap-2"><Button variant="primary" type="submit" disabled={pending}>{pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Save changes</Button><Button onClick={() => { setEditing(false); onCancel?.(); }}>Cancel</Button></div>
    </form>
  );
}

export function SectionCard({ children }: { children: React.ReactNode }) { return <Card className="p-4 sm:p-5">{children}</Card>; }
