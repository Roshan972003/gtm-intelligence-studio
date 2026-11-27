"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Menu, PanelLeftClose, PanelLeftOpen, Plus, Search, ShieldCheck } from "lucide-react";
import { useQuickAdd } from "@/components/crm/quick-add";
import { NAV, matchesNav } from "@/config/nav";
import { Badge, Button } from "@/components/ui/primitives";
import { ThemeToggle } from "./theme";
import { CommandPalette } from "./command-palette";
import { cn } from "@/lib/utils";

const KEY = "gtm.sidebar.collapsed";
function useCollapsed(): [boolean, (v: boolean) => void] {
  const subscribe = (cb: () => void) => { window.addEventListener("gtm-sidebar", cb); return () => window.removeEventListener("gtm-sidebar", cb); };
  const v = useSyncExternalStore(subscribe, () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } }, () => false);
  return [v, (n) => { try { localStorage.setItem(KEY, n ? "1" : "0"); } catch {} window.dispatchEvent(new Event("gtm-sidebar")); }];
}

export function AppShell({ brandName, dryRun, children }: { brandName: string; dryRun: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useCollapsed();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const quickAdd = useQuickAdd();
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen((o) => !o); } };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  }, []);
  const router = useRouter();
  useEffect(() => {   // Linear/Superhuman-style list keys. Nothing here confirms or sends anything: E and ⌘↵ only open the normal review/confirm dialogs.
    const typing = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable='true']");
    const dialogOpen = () => !!document.querySelector("[role='dialog'][data-state='open'], [role='alertdialog']");
    const h = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !dialogOpen()) { window.dispatchEvent(new Event("gtm:send")); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || dialogOpen()) return;
      const items = [...document.querySelectorAll<HTMLElement>("[data-kb-item]")]; const cur = items.findIndex((x) => x.dataset.kbActive === "true");
      if (e.key === "j" || e.key === "k") { if (!items.length) return; e.preventDefault(); const n = Math.max(0, Math.min(items.length - 1, cur + (e.key === "j" ? 1 : -1))); items.forEach((x) => { x.dataset.kbActive = "false"; }); items[n].dataset.kbActive = "true"; items[n].scrollIntoView({ block: "nearest" }); }
      else if (e.key === "Enter" && cur >= 0) { const a = items[cur].querySelector<HTMLAnchorElement>("a[href]"); if (a) { e.preventDefault(); router.push(a.getAttribute("href")!); } }
      else if (e.key === "e") window.dispatchEvent(new Event("gtm:approve"));
      else if (e.key === "?") window.dispatchEvent(new Event("gtm:help"));
    };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  }, [router]);
  const [prev, setPrev] = useState(pathname);
  if (prev !== pathname) { setPrev(pathname); setMobileOpen(false); }
  const current = NAV.find((n) => matchesNav(n, pathname));

  const nav = (
    <nav aria-label="Primary" className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
      {NAV.map((n) => {
        const active = n === current;
        return (
          <Link key={n.href} href={n.href} title={collapsed ? n.label : undefined} aria-current={active ? "page" : undefined}
            className={cn("group flex h-10 items-center gap-3 rounded-2xl px-3.5 text-[13.5px] transition-all", active ? "nav-active font-medium" : "text-muted hover:bg-foreground/5 hover:text-foreground", collapsed && "lg:justify-center lg:px-0")}>
            <n.icon className="h-4 w-4 shrink-0" />
            <span className={cn("flex-1 truncate", collapsed && "lg:hidden")}>{n.label}</span>
            {n.status === "planned" && <span className={cn("rounded bg-subtle px-1 text-[10px] text-muted", collapsed && "lg:hidden")}>Soon</span>}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-dvh">
      {mobileOpen && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setMobileOpen(false)} aria-hidden />}
      <aside className={cn("glass fixed inset-y-3 left-3 z-40 flex w-64 flex-col rounded-[2rem] border border-border shadow-[var(--shadow-card)] transition-transform lg:sticky lg:top-3 lg:m-3 lg:h-[calc(100dvh-1.5rem)] lg:translate-x-0 lg:transition-[width]", mobileOpen ? "translate-x-0" : "-translate-x-[115%]", collapsed && "lg:w-[68px]")}>
        <div className={cn("flex h-16 items-center gap-2.5 border-b border-border px-4", collapsed && "lg:justify-center lg:px-0")}>
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-accent text-[13px] font-bold text-accent-fg shadow-sm" aria-hidden>{brandName.charAt(0)}</div>
          <span className={cn("truncate text-[13px] font-semibold", collapsed && "lg:hidden")}>{brandName}</span>
        </div>
        {nav}
        <div className="border-t border-border p-3">
          <Button variant="ghost" size="sm" className={cn("hidden w-full justify-start lg:flex", collapsed && "lg:justify-center")} onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <><PanelLeftClose className="h-4 w-4" /><span>Collapse</span></>}
          </Button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass sticky top-3 z-20 mx-3 mt-3 flex h-14 items-center gap-2 rounded-full border border-border px-3 shadow-[var(--shadow-card)] sm:px-5 lg:ml-0">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu className="h-4 w-4" /></Button>
          <h1 className="truncate text-[15px] font-semibold tracking-tight">{current?.label ?? (pathname.startsWith("/demo") ? "Demo" : "Not found")}</h1>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="primary" size="sm" onClick={quickAdd.open} aria-label="Quick add prospect"><Plus className="h-3.5 w-3.5" /><span className="hidden sm:inline">Add contact</span></Button>
            <Badge tone={dryRun ? "success" : "warning"} title={dryRun ? "Send checks run but nothing is delivered" : "Real sending is ON: Gmail sends are delivered"}><ShieldCheck className="h-3 w-3" />{dryRun ? "DRY_RUN on" : "DRY_RUN off"}</Badge>
            <button onClick={() => setPaletteOpen(true)} className="hidden h-8 cursor-pointer items-center gap-2 rounded-full bg-subtle px-3 text-xs text-muted transition-colors hover:bg-border-strong/60 sm:flex" aria-label="Open command palette">
              <Search className="h-3.5 w-3.5" />Search<kbd className="rounded bg-subtle px-1 font-mono text-[10px]">⌘K</kbd>
            </button>
            <Button variant="ghost" size="icon" className="sm:hidden" aria-label="Search" onClick={() => setPaletteOpen(true)}><Search className="h-4 w-4" /></Button>
            <ThemeToggle />
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:pr-5">{children}</main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} onQuickAdd={quickAdd.open} />
    </div>
  );
}
