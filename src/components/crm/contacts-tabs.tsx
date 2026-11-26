import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [["people", "People", "/prospects"], ["companies", "Companies", "/companies"], ["campaigns", "Campaigns", "/campaigns"], ["import", "Import", "/import"], ["duplicates", "Duplicates", "/duplicates"]] as const;
/** One "Contacts" area: People and Companies are the main tabs; the rest are quiet secondary links. */
export function ContactsTabs({ active }: { active: (typeof TABS)[number][0] }) {
  return (
    <nav aria-label="Contacts sections" className="mb-5 flex items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-border text-[13px]">
      {TABS.map(([id, label, href], i) => <Link key={id} href={href} aria-current={id === active ? "page" : undefined} className={cn("-mb-px border-b-2 px-3 py-2", i > 1 && "text-xs", id === active ? "border-primary font-medium text-foreground" : "border-transparent text-muted hover:text-foreground")}>{label}</Link>)}
    </nav>
  );
}
