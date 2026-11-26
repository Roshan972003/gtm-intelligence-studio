"use client";
import { Input, Label } from "@/components/ui/primitives";
import { SCOPES, SCOPE_LABELS, type ResolutionContext, type Scope } from "@/lib/instructions/types";
import { cn } from "@/lib/utils";

export function ContextPicker({ value, onChange }: { value: ResolutionContext; onChange: (c: ResolutionContext) => void }) {
  const toggle = (s: Scope) => onChange({ ...value, scopes: value.scopes.includes(s) ? value.scopes.filter((x) => x !== s) : [...value.scopes, s] });
  return (
    <div className="space-y-3">
      <div>
        <Label>Active scopes for this task</Label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Active scopes">
          {SCOPES.filter((s) => s !== "global" && s !== "campaign" && s !== "prospect").map((s) => (
            <button key={s} type="button" aria-pressed={value.scopes.includes(s)} onClick={() => toggle(s)}
              className={cn("cursor-pointer rounded-md border px-2 py-1 text-xs", value.scopes.includes(s) ? "border-primary bg-primary-soft text-primary" : "border-border-strong hover:bg-subtle")}>{SCOPE_LABELS[s]}</button>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-muted">Global instructions always apply.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="ctx-camp">Campaign id (optional)</Label><Input id="ctx-camp" value={value.campaignId ?? ""} onChange={(e) => onChange({ ...value, campaignId: e.target.value || undefined })} /></div>
        <div><Label htmlFor="ctx-pros">Prospect id (optional)</Label><Input id="ctx-pros" value={value.prospectId ?? ""} onChange={(e) => onChange({ ...value, prospectId: e.target.value || undefined })} /></div>
      </div>
    </div>
  );
}
