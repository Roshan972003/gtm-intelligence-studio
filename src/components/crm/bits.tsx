import { Check, CircleDot, FilePlus2, GitMerge, Mail, ShieldBan, Tag, Users, Pencil, Archive, Upload, ScrollText, Megaphone, UserPlus, Building2 } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { ENGAGEMENT_LABELS, ORIGIN_LABELS, type Origin } from "@/lib/crm/types";
import { formatDate, cn } from "@/lib/utils";

const originTone: Record<Origin, "neutral" | "primary" | "success" | "warning"> = { user_provided: "neutral", imported: "neutral", public_source: "primary", verified_research: "success", customer_stated: "success", ai_inferred: "warning", unknown: "neutral" };
export function ProvenanceBadge({ origin, verification, conflicts }: { origin: Origin; verification?: string; conflicts?: number }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tone={originTone[origin]} title={verification === "verified" ? "Verified by you" : "Not verified – origin only"}>{verification === "verified" && <Check className="h-3 w-3" />}{ORIGIN_LABELS[origin]}</Badge>
      {!!conflicts && <Badge tone="warning" title="Contradicting evidence is stored for review">{conflicts} conflict{conflicts > 1 ? "s" : ""}</Badge>}
    </span>
  );
}

const statusTone: Record<string, "neutral" | "primary" | "success" | "warning" | "danger"> = { not_contacted: "neutral", contacted: "primary", replied: "success", discovery_conversation: "success", interview_scheduled: "success", pilot_interest: "success", not_interested: "warning", suppressed: "danger" };
export const StatusBadge = ({ status }: { status: string }) => <Badge tone={statusTone[status] ?? "neutral"}>{ENGAGEMENT_LABELS[status as keyof typeof ENGAGEMENT_LABELS] ?? status}</Badge>;
export const PriorityBadge = ({ p }: { p: string }) => (p === "none" ? <span className="text-muted">–</span> : <Badge tone={p === "high" ? "danger" : p === "medium" ? "warning" : "neutral"}>{p}</Badge>);
export const SuppressedBadge = () => <Badge tone="danger"><ShieldBan className="h-3 w-3" />Suppressed</Badge>;

export function Completeness({ value }: { value: number }) {
  const tone = value >= 75 ? "bg-success" : value >= 40 ? "bg-warning" : "bg-border-strong";
  return <div className="flex items-center gap-2" title="Profile completeness – how much information we hold. Not research quality or likelihood to respond."><div className="h-1.5 w-14 overflow-hidden rounded-full bg-subtle"><div className={cn("h-full", tone)} style={{ width: `${value}%` }} /></div><span className="w-8 text-xs tabular-nums text-muted">{value}%</span></div>;
}

const ICONS: [string, React.ElementType][] = [["company.created", Building2], ["prospect.created", UserPlus], ["merged", GitMerge], ["suppress", ShieldBan], ["tags", Tag], ["campaign", Megaphone], ["instructions", ScrollText], ["import", Upload], ["archived", Archive], ["updated", Pencil], ["status", CircleDot], ["note", FilePlus2]];
export type TimelineEvent = { id: string; type: string; summary: string; createdAt: Date | string; origin: string; actor: string };
/** Reusable timeline. Shows only recorded events – never inferred ones. */
export function ActivityTimeline({ events, empty = "No activity recorded yet." }: { events: TimelineEvent[]; empty?: string }) {
  if (!events.length) return <p className="py-6 text-center text-[13px] text-muted">{empty}</p>;
  return (
    <ol className="relative space-y-3 border-l border-border pl-5">
      {events.map((e) => {
        const Icon = ICONS.find(([k]) => e.type.includes(k))?.[1] ?? Mail;
        return (
          <li key={e.id} className="relative">
            <span className="absolute -left-[29px] top-0.5 grid h-5 w-5 place-items-center rounded-full border border-border bg-surface text-muted"><Icon className="h-3 w-3" /></span>
            <div className="text-[13px]">{e.summary}</div>
            <div className="text-[11px] text-muted">{formatDate(typeof e.createdAt === "string" ? e.createdAt : e.createdAt.toISOString())} · {e.type} · via {e.origin.replace("_", " ")}</div>
          </li>
        );
      })}
    </ol>
  );
}

export function FutureEmpty({ icon: Icon, title, children, phase }: { icon: React.ElementType; title: string; children: React.ReactNode; phase: number }) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-dashed border-border-strong px-6 py-10 text-center">
      <div className="mb-3 rounded-md bg-subtle p-2 text-muted"><Icon className="h-5 w-5" /></div>
      <div className="flex items-center gap-2"><h3 className="text-sm font-medium">{title}</h3><Badge tone="warning">Not implemented · Phase {phase}</Badge></div>
      <p className="mt-1 max-w-md text-[13px] text-muted">{children}</p>
    </div>
  );
}
export const Users2 = Users;
