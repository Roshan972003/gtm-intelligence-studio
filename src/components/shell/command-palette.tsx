"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Search, Upload, UserPlus } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/primitives";
import { NAV } from "@/config/nav";
import { cn } from "@/lib/utils";

/**
 * Command palette architecture: a registry of {id,label,hint,run}. Phase 1 registers navigation only;
 * later phases append entity search (prospects, companies, messages) via the same shape.
 */
export function CommandPalette({ open, onOpenChange, onQuickAdd }: { open: boolean; onOpenChange: (o: boolean) => void; onQuickAdd: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const items = useMemo(() => [
    { id: "qa", label: "Quick add prospect", hint: "Action", icon: UserPlus, run: onQuickAdd },
    { id: "imp", label: "Import CSV", hint: "Action", icon: Upload, run: () => router.push("/import") },
    { id: "dup", label: "Review duplicates", hint: "Action", icon: Copy, run: () => router.push("/duplicates") },
    ...NAV.map((n) => ({ id: n.href, label: n.label, hint: n.status === "live" ? "Go to" : `Planned · Phase ${n.phase}`, icon: n.icon, run: () => router.push(n.href) })),
  ], [router, onQuickAdd]);
  const shown = items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase()));
  useEffect(() => { listRef.current?.children[idx]?.scrollIntoView({ block: "nearest" }); }, [idx]);
  const go = (i: number) => { shown[i]?.run(); onOpenChange(false); };
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { setQ(""); setIdx(0); } }}>
      <DialogContent title="Command palette" description="Jump to a page or run an action. Search across records arrives with later phases." className="max-w-md p-0 [&>div]:mt-0 [&_h2]:sr-only [&_p]:sr-only">
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="h-4 w-4 text-muted" />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setIdx(0); }} placeholder="Search pages…" aria-label="Search pages"
            className="h-11 w-full bg-transparent text-sm outline-none"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(i + 1, shown.length - 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
              if (e.key === "Enter") go(idx);
            }} />
        </div>
        <ul ref={listRef} className="max-h-72 overflow-y-auto p-1" role="listbox">
          {shown.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-muted">No matches</li>}
          {shown.map((i, n) => (
            <li key={i.id} role="option" aria-selected={n === idx} onMouseEnter={() => setIdx(n)} onClick={() => go(n)}
              className={cn("flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px]", n === idx && "bg-subtle")}>
              <i.icon className="h-4 w-4 text-muted" /><span className="flex-1">{i.label}</span><span className="text-[11px] text-muted">{i.hint}</span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
