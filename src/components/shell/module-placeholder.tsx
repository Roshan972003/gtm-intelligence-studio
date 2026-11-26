import { Hammer } from "lucide-react";
import { Badge, EmptyState } from "@/components/ui/primitives";
import { NAV, matchesNav } from "@/config/nav";

/** Honest placeholder: no fake data, no pretend controls. */
export function ModulePlaceholder({ href }: { href: string }) {
  const n = NAV.find((x) => matchesNav(x, href))!;
  return (
    <div>
      <div className="mb-5 flex items-center gap-2">
        <h2 className="text-lg font-semibold tracking-tight">{n.label}</h2>
        <Badge tone="warning">Not implemented · Phase {n.phase}</Badge>
      </div>
      <EmptyState icon={<Hammer className="h-5 w-5" />} title={`${n.label} is planned for Phase ${n.phase}`}>
        {n.blurb} Nothing on this page is functional yet, and no data is shown until the module exists.
      </EmptyState>
    </div>
  );
}
