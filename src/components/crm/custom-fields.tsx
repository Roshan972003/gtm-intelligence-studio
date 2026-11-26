"use client";
import { useState } from "react";
import { Button, Input, Label, Select, Textarea } from "@/components/ui/primitives";
import { FIELD_TYPE_LABELS, type FieldType } from "@/lib/crm/types";
import { ErrorNote, useAction } from "./use-action";
import type { R } from "@/app/actions/crm";

export type Def = { id: string; key: string; label: string; fieldType: string; options: unknown };

export function CustomFieldsPanel({ defs, values, onSave }: { defs: Def[]; values: Record<string, unknown>; onSave: (v: Record<string, unknown>) => Promise<R<unknown>> }) {
  const [vals, setVals] = useState<Record<string, unknown>>(values);
  const { run, pending, error, fieldErrors } = useAction();
  const [saved, setSaved] = useState(false);
  if (!defs.length) return <p className="text-[13px] text-muted">No custom fields defined yet. Create them under Settings → Custom fields.</p>;
  const set = (k: string, v: unknown) => { setVals((x) => ({ ...x, [k]: v })); setSaved(false); };
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(() => onSave(Object.fromEntries(defs.map((d) => [d.key, vals[d.key] ?? null]))), { onOk: () => setSaved(true) }); }}>
      <div className="grid gap-3 md:grid-cols-2">
        {defs.map((d) => {
          const t = d.fieldType as FieldType; const opts = (d.options as string[]) ?? []; const v = vals[d.key];
          return (
            <div key={d.id} className={t === "long_text" ? "md:col-span-2" : ""}>
              <Label htmlFor={`cf-${d.key}`}>{d.label} <span className="font-normal text-muted">· {FIELD_TYPE_LABELS[t]}</span></Label>
              {t === "long_text" ? <Textarea id={`cf-${d.key}`} rows={3} value={(v as string) ?? ""} onChange={(e) => set(d.key, e.target.value)} />
                : t === "boolean" ? <Select id={`cf-${d.key}`} value={v === true ? "true" : v === false ? "false" : ""} onChange={(e) => set(d.key, e.target.value === "" ? null : e.target.value === "true")}><option value="">Unknown</option><option value="true">Yes</option><option value="false">No</option></Select>
                : t === "single_select" ? <Select id={`cf-${d.key}`} value={(v as string) ?? ""} onChange={(e) => set(d.key, e.target.value || null)}><option value="">Unknown</option>{opts.map((o) => <option key={o}>{o}</option>)}</Select>
                : t === "multi_select" ? <div className="flex flex-wrap gap-1.5" role="group" aria-label={d.label}>{opts.map((o) => { const on = ((v as string[]) ?? []).includes(o); return <button key={o} type="button" aria-pressed={on} onClick={() => set(d.key, on ? ((v as string[]) ?? []).filter((x) => x !== o) : [...((v as string[]) ?? []), o])} className={`cursor-pointer rounded-md border px-2 py-1 text-xs ${on ? "border-primary bg-primary-soft text-primary" : "border-border-strong"}`}>{o}</button>; })}</div>
                : <Input id={`cf-${d.key}`} type={t === "number" ? "number" : t === "date" ? "date" : "text"} value={(v as string | number) ?? ""} onChange={(e) => set(d.key, e.target.value)} placeholder={t === "url" ? "https://…" : undefined} />}
              {fieldErrors[d.key] && <p className="mt-0.5 text-[11px] text-danger">{fieldErrors[d.key]}</p>}
            </div>
          );
        })}
      </div>
      <ErrorNote error={error} />
      <div className="flex items-center gap-2"><Button type="submit" variant="primary" disabled={pending}>Save custom fields</Button>{saved && <span role="status" className="text-xs text-success">Saved</span>}</div>
    </form>
  );
}
