"use client";
import type { SectionDef } from "@/lib/instructions/fields";
import type { InstructionSnapshot } from "@/lib/instructions/types";
import { Label, Textarea } from "@/components/ui/primitives";
import type { Update } from "./studio";

export function SectionForm({ section, draft, update }: { section: SectionDef; draft: InstructionSnapshot; update: Update }) {
  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-[13px] text-muted">{section.description} Fields start empty on purpose: anything left blank is treated as <b>unknown</b>, never guessed.</p>
      <div className="grid gap-4 md:grid-cols-2">
        {section.fields.map((f) => {
          const v = draft.fields[f.key] ?? "";
          const wide = (f.rows ?? 3) >= 5 || ["outreach.general", "outreach.email", "outreach.linkedin", "outreach.followUp"].includes(f.key);
          return (
            <div key={f.key} className={wide ? "md:col-span-2" : ""}>
              <div className="flex items-baseline justify-between"><Label htmlFor={f.key}>{f.label}</Label>{!v.trim() && <span className="text-[10px] uppercase tracking-wide text-muted">Empty</span>}</div>
              <Textarea id={f.key} rows={f.rows ?? 3} value={v} maxLength={20000} placeholder={f.placeholder}
                onChange={(e) => update((d) => ({ ...d, fields: { ...d.fields, [f.key]: e.target.value } }))} />
              {f.help && <p className="mt-1 text-[11px] text-muted">{f.help}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
