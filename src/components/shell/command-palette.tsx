"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Copy, Keyboard, PenLine, Search, Upload, User, UserPlus } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/primitives";
import { quickSearchAction } from "@/app/actions/search";
import { NAV } from "@/config/nav";
import { cn } from "@/lib/utils";

type Item = { id: string; label: string; sub?: string; hint: string; icon: React.ComponentType<{ className?: string }>; run: () => void };
export const SHORTCUTS: [string, string][] = [["⌘ K", "Command bar: jump to any prospect, company or page"], ["J / K", "Move down / up through a list"], ["Enter", "Open the selected row"], ["E", "Approve the open draft (you still confirm)"], ["⌘ Enter", "Send via Gmail (you still tick the confirmation)"], ["?", "Show this list"], ["Esc", "Close"]];

/** Command bar: pages and actions instantly; prospects and companies via a debounced, read-only workspace search. */
export function CommandPalette({ open, onOpenChange, onQuickAdd }: { open: boolean; onOpenChange: (o: boolean) => void; onQuickAdd: () => void }) {
  const router = useRouter(); const [q, setQ] = useState(""); const [idx, setIdx] = useState(0); const [found, setFound] = useState<Item[]>([]); const [help, setHelp] = useState(false); const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => { const h = () => setHelp(true); window.addEventListener("gtm:help", h); return () => window.removeEventListener("gtm:help", h); }, []);
  const base = useMemo<Item[]>(() => [
    { id: "qa", label: "Quick add prospect", hint: "Action", icon: UserPlus, run: onQuickAdd },
    { id: "imp", label: "Import CSV", hint: "Action", icon: Upload, run: () => router.push("/import") },
    { id: "dup", label: "Review duplicates", hint: "Action", icon: Copy, run: () => router.push("/duplicates") },
    { id: "kb", label: "Keyboard shortcuts", hint: "Help", icon: Keyboard, run: () => setHelp(true) },
    ...NAV.map((n) => ({ id: n.href, label: n.label, hint: n.status === "live" ? "Go to" : "Coming soon", icon: n.icon, run: () => router.push(n.href) })),
  ], [router, onQuickAdd]);
  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true; const t = setTimeout(async () => {
      const r = await quickSearchAction(q).catch(() => null); if (!live || !r?.ok) return;
      setFound([
        ...r.data.prospects.flatMap((p): Item[] => [{ id: `p-${p.id}`, label: p.name ?? p.email ?? "Unnamed", sub: [p.role, p.company].filter(Boolean).join(" · "), hint: "Prospect", icon: User, run: () => router.push(`/prospects/${p.id}`) }, { id: `w-${p.id}`, label: `Write to ${p.name ?? p.email}`, sub: "Outreach Studio", hint: "Draft", icon: PenLine, run: () => router.push(`/outreach?prospect=${p.id}`) }]),
        ...r.data.companies.map((c): Item => ({ id: `c-${c.id}`, label: c.name, sub: [c.industry, c.domain].filter(Boolean).join(" · "), hint: "Company", icon: Building2, run: () => router.push(`/companies/${c.id}`) })),
      ]); setIdx(0);
    }, 160);
    return () => { live = false; clearTimeout(t); };
  }, [q, router]);
  const shown = useMemo(() => [...(q.trim().length >= 2 ? found : []), ...base.filter((i) => i.label.toLowerCase().includes(q.toLowerCase()))], [found, base, q]);
  useEffect(() => { listRef.current?.children[idx]?.scrollIntoView({ block: "nearest" }); }, [idx]);
  const go = (i: number) => { shown[i]?.run(); onOpenChange(false); };
  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { setQ(""); setIdx(0); setFound([]); } }}>
        <DialogContent title="Command bar" description="Jump to a prospect, company or page, or run an action." className="glass top-[14vh] max-w-xl overflow-hidden rounded-2xl p-0 [&>div]:mt-0 [&_h2]:sr-only [&_p]:sr-only">
          <div className="flex items-center gap-2.5 border-b border-border px-4">
            <Search className="h-4 w-4 text-muted" />
            <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setIdx(0); }} placeholder="Search prospects, companies, pages…" aria-label="Search prospects, companies and pages" className="h-12 w-full bg-transparent text-[15px] outline-none placeholder:text-muted/70"
              onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(i + 1, shown.length - 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); } if (e.key === "Enter") go(idx); }} />
          </div>
          <ul ref={listRef} className="max-h-80 overflow-y-auto p-1.5" role="listbox">
            {shown.length === 0 && <li className="px-3 py-8 text-center text-[13px] text-muted">No matches</li>}
            {shown.map((i, n) => (
              <li key={i.id} role="option" aria-selected={n === idx} onMouseEnter={() => setIdx(n)} onClick={() => go(n)} className={cn("flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-[13.5px]", n === idx && "bg-primary-soft")}>
                <i.icon className={cn("h-4 w-4 shrink-0", n === idx ? "text-primary" : "text-muted")} /><span className="min-w-0 flex-1 truncate">{i.label}{i.sub && <span className="ml-2 text-xs text-muted">{i.sub}</span>}</span><span className="text-[11px] text-muted">{i.hint}</span>
              </li>))}
          </ul>
          <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-[11px] text-muted"><span><kbd>↑↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span><span className="ml-auto"><kbd>?</kbd> shortcuts</span></div>
        </DialogContent>
      </Dialog>
      <Dialog open={help} onOpenChange={setHelp}><DialogContent title="Keyboard shortcuts" description="Fast, but nothing here skips a confirmation.">
        <table className="w-full text-[13px]"><tbody className="divide-y divide-border">{SHORTCUTS.map(([k, d]) => <tr key={k}><td className="w-28 py-2"><kbd className="rounded-md bg-subtle px-2 py-0.5 text-xs">{k}</kbd></td><td className="py-2 text-muted">{d}</td></tr>)}</tbody></table>
      </DialogContent></Dialog>
    </>
  );
}
