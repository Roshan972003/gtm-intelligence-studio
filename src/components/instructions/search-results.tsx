"use client";
import { SECTIONS } from "@/lib/instructions/fields";
import type { InstructionSnapshot } from "@/lib/instructions/types";
import { SCOPE_LABELS } from "@/lib/instructions/types";
import { Badge, Card } from "@/components/ui/primitives";

function excerpt(text: string, q: string) {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  const s = Math.max(0, i - 40);
  return (s > 0 ? "…" : "") + text.slice(s, s + 140) + (text.length > s + 140 ? "…" : "");
}

export function SearchResults({ draft, query, onOpen }: { draft: InstructionSnapshot; query: string; onOpen: (tab: string) => void }) {
  const q = query.trim().toLowerCase();
  const fields = SECTIONS.flatMap((s) => s.fields.filter((f) => `${f.label} ${draft.fields[f.key] ?? ""}`.toLowerCase().includes(q)).map((f) => ({ s, f })));
  const blocks = draft.blocks.filter((b) => `${b.title} ${b.description}`.toLowerCase().includes(q));
  if (!fields.length && !blocks.length) return <p className="py-10 text-center text-[13px] text-muted">No instructions match “{query}”.</p>;
  return (
    <Card className="divide-y divide-border" role="list" aria-label="Search results">
      {fields.map(({ s, f }) => (
        <button key={f.key} role="listitem" onClick={() => onOpen(s.id)} className="block w-full cursor-pointer px-4 py-2.5 text-left hover:bg-subtle">
          <div className="flex items-center gap-1.5 text-[13px] font-medium">{f.label}<Badge tone="outline">{s.title}</Badge></div>
          <p className="truncate text-xs text-muted">{excerpt(draft.fields[f.key] ?? "(empty)", q)}</p>
        </button>
      ))}
      {blocks.map((b) => (
        <button key={b.id} role="listitem" onClick={() => onOpen("custom")} className="block w-full cursor-pointer px-4 py-2.5 text-left hover:bg-subtle">
          <div className="flex items-center gap-1.5 text-[13px] font-medium">{b.title || "Untitled"}<Badge tone="outline">Custom · {SCOPE_LABELS[b.scope]}</Badge></div>
          <p className="truncate text-xs text-muted">{excerpt(b.description, q)}</p>
        </button>
      ))}
    </Card>
  );
}
