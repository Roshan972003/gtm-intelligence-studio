"use client";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Field, Badge, Button, Card, Input, Select } from "@/components/ui/primitives";
import { FIELD_TYPES, FIELD_TYPE_LABELS, type FieldType } from "@/lib/crm/types";
import { createFieldDefAction, deleteFieldDefAction, liftSuppressionRowAction, suppressDomainAction, suppressEmailAction } from "@/app/actions/crm";
import { ErrorNote, useAction } from "./use-action";
import { formatDate } from "@/lib/utils";

export function CustomFieldsAdmin({ defs }: { defs: { id: string; entityType: string; key: string; label: string; fieldType: string; options: unknown }[] }) {
  const [f, setF] = useState({ entityType: "prospect" as "company" | "prospect", label: "", fieldType: "short_text" as FieldType, options: "" }); const { run, pending, error } = useAction();
  const sel = f.fieldType === "single_select" || f.fieldType === "multi_select";
  return (
    <Card className="space-y-4 p-4">
      <div><h3 className="text-sm font-medium">Custom fields</h3><p className="text-xs text-muted">Typed, validated fields for anything the defaults don’t cover. Values are included in exports and available to later phases.</p></div>
      {defs.length > 0 && <ul className="divide-y divide-border rounded-md border border-border">{defs.map((d) => <li key={d.id} className="flex items-center gap-2 px-3 py-2 text-[13px]"><span className="flex-1">{d.label} <span className="font-mono text-[11px] text-muted">{d.key}</span></span><Badge tone="outline">{d.entityType}</Badge><Badge>{FIELD_TYPE_LABELS[d.fieldType as FieldType]}</Badge><button aria-label={`Delete ${d.label}`} className="cursor-pointer text-muted hover:text-danger" onClick={() => { if (confirm(`Delete “${d.label}”? Its values are removed from all records.`)) void run(() => deleteFieldDefAction(d.id)); }}><Trash2 className="h-3.5 w-3.5" /></button></li>)}</ul>}
      <form className="grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void run(() => createFieldDefAction({ ...f, options: f.options.split(",").map((x) => x.trim()).filter(Boolean) }), { onOk: () => setF({ ...f, label: "", options: "" }) }); }}>
        <Field label="Applies to"><Select value={f.entityType} onChange={(e) => setF({ ...f, entityType: e.target.value as "company" })}><option value="prospect">Prospects</option><option value="company">Companies</option></Select></Field>
        <Field label="Name"><Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. Budget owner" /></Field>
        <Field label="Type"><Select value={f.fieldType} onChange={(e) => setF({ ...f, fieldType: e.target.value as FieldType })}>{FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABELS[t]}</option>)}</Select></Field>
        {sel ? <Field label="Options (comma separated)"><Input value={f.options} onChange={(e) => setF({ ...f, options: e.target.value })} /></Field> : <div />}
        <div className="sm:col-span-4"><Button type="submit" variant="primary" disabled={pending || !f.label.trim()}>Add field</Button></div>
      </form>
      <ErrorNote error={error} />
    </Card>
  );
}

type Sup = { id: string; kind: string; value: string | null; reason: string; source: string; createdAt: Date | string; liftedAt: Date | string | null; prospectName: string | null; companyName: string | null };
export function SuppressionAdmin({ items }: { items: Sup[] }) {
  const [kind, setKind] = useState<"email" | "domain">("email"); const [value, setValue] = useState(""); const [reason, setReason] = useState(""); const [lift, setLift] = useState<string | null>(null); const [note, setNote] = useState(""); const { run, pending, error } = useAction();
  return (
    <Card className="space-y-4 p-4">
      <div><h3 className="text-sm font-medium">Suppression list</h3><p className="text-xs text-muted">Contacts and domains that must never be contacted. Entries are never deleted; lifting one needs a note and is audited. Individual prospects and companies are suppressed from their own pages.</p></div>
      {items.length === 0 ? <p className="rounded-md border border-dashed border-border-strong px-3 py-5 text-center text-[13px] text-muted">No active suppressions.</p> : (
        <ul className="divide-y divide-border rounded-md border border-border">{items.map((s) => (
          <li key={s.id} className="space-y-1.5 px-3 py-2 text-[13px]">
            <div className="flex flex-wrap items-center gap-2"><Badge tone="danger">{s.kind}</Badge><span className="font-medium">{s.value ?? s.prospectName ?? s.companyName ?? "record"}</span><span className="text-xs text-muted">{s.reason} · {s.source} · {formatDate(new Date(s.createdAt).toISOString())}</span><Button size="sm" className="ml-auto" onClick={() => setLift(lift === s.id ? null : s.id)}>Lift…</Button></div>
            {lift === s.id && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => liftSuppressionRowAction(s.id, note), { onOk: () => { setLift(null); setNote(""); } }); }}><Input aria-label="Reason for lifting" placeholder="Why is it safe to lift? (audited)" value={note} onChange={(e) => setNote(e.target.value)} autoFocus /><Button type="submit" disabled={pending || note.trim().length < 3}>Confirm lift</Button></form>}
          </li>))}</ul>)}
      <form className="grid gap-3 sm:grid-cols-[120px_1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); void run(() => (kind === "email" ? suppressEmailAction : suppressDomainAction)(value, reason), { onOk: () => { setValue(""); setReason(""); } }); }}>
        <Field label="Add"><Select value={kind} onChange={(e) => setKind(e.target.value as "email")}><option value="email">Email</option><option value="domain">Domain</option></Select></Field>
        <Field label={kind === "email" ? "Email address" : "Domain"}><Input value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. opted out" /></Field>
        <div className="self-end"><Button type="submit" variant="danger" disabled={pending || !value.trim() || reason.trim().length < 3}>Suppress</Button></div>
      </form>
      <ErrorNote error={error} />
    </Card>
  );
}
