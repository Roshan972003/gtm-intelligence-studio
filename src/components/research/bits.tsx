"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Circle, Loader2, ShieldCheck, X } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

const TONE: Record<string, "neutral" | "primary" | "success" | "warning" | "danger"> = { queued: "neutral", planning: "primary", fetching: "primary", extracting: "primary", verifying: "primary", analysing: "primary", completed: "success", partial: "warning", failed: "danger", cancelled: "neutral", cache_hit: "success" };
export const JOB_LABEL: Record<string, string> = { queued: "Queued", planning: "Planning", fetching: "Fetching", extracting: "Extracting", verifying: "Verifying", analysing: "Analysing", completed: "Completed", partial: "Partially completed", failed: "Failed", cancelled: "Cancelled", cache_hit: "Cache hit" };
export const ACTIVE = ["queued", "planning", "fetching", "extracting", "verifying", "analysing"];

export function JobStatusBadge({ status }: { status: string }) {
  return <Badge tone={TONE[status] ?? "neutral"}>{ACTIVE.includes(status) && status !== "queued" && <Loader2 className="h-3 w-3 animate-spin" />}{JOB_LABEL[status] ?? status}</Badge>;
}
export const SimulatedBadge = ({ title }: { title?: string }) => <Badge tone="warning" title={title ?? "Produced by the mock provider – not real research"}>Simulated</Badge>;
export const ConfidenceBadge = ({ c }: { c: string }) => <Badge tone={c === "high" ? "success" : c === "medium" ? "primary" : "neutral"}>{c} confidence</Badge>;
export function VerificationBadge({ v, status }: { v: string; status?: string }) {
  if (v === "verified") return <Badge tone="success"><ShieldCheck className="h-3 w-3" />Verified by you</Badge>;
  if (v === "rejected") return <Badge tone="danger"><X className="h-3 w-3" />Rejected</Badge>;
  if (status === "flagged") return <Badge tone="warning"><AlertTriangle className="h-3 w-3" />Flagged</Badge>;
  if (status === "rejected") return <Badge tone="danger">Auto-rejected</Badge>;
  return <Badge>Source-backed · unverified</Badge>;
}
export const FreshnessBadge = ({ stale, at }: { stale: boolean; at?: Date | string | null }) => (at ? <Badge tone={stale ? "warning" : "success"} title={stale ? "Older than the configured freshness window" : "Within the freshness window"}>{stale ? "Stale" : "Fresh"}</Badge> : null);

/** Re-reads server data while a run is active so the page shows REAL persisted stages (no fake animation). */
export function AutoRefresh({ active, everyMs = 2000 }: { active: boolean; everyMs?: number }) {
  const router = useRouter();
  useEffect(() => { if (!active) return; const t = setInterval(() => router.refresh(), everyMs); return () => clearInterval(t); }, [active, everyMs, router]);
  return null;
}

const STAGES = ["queued", "planning", "fetching", "extracting", "verifying", "analysing"] as const;
/** Stage rail derived only from the persisted job status. */
export function StageRail({ status, stage }: { status: string; stage: string }) {
  const idx = (STAGES as readonly string[]).indexOf(status); const terminal = idx < 0;
  const failedAt = terminal && (status === "failed" || status === "cancelled") ? Math.max((STAGES as readonly string[]).indexOf(stage), 0) : -1;
  return (
    <ol className="flex flex-wrap items-center gap-x-1 gap-y-2 text-xs" aria-label="Research stages">
      {STAGES.map((s, i) => {
        const done = terminal ? status === "completed" || status === "partial" || status === "cache_hit" || (failedAt >= 0 && i < failedAt) : i < idx;
        const current = !terminal && i === idx; const failed = failedAt === i;
        return (
          <li key={s} className="flex items-center gap-1">
            <span className={cn("grid h-5 w-5 place-items-center rounded-full border", done ? "border-success bg-success-soft text-success" : current ? "border-primary bg-primary-soft text-primary" : failed ? "border-danger bg-danger-soft text-danger" : "border-border text-muted")}>
              {done ? <Check className="h-3 w-3" /> : current ? <Loader2 className="h-3 w-3 animate-spin" /> : failed ? <X className="h-3 w-3" /> : <Circle className="h-2 w-2" />}
            </span>
            <span className={cn(current ? "font-medium text-foreground" : "text-muted")}>{JOB_LABEL[s]}</span>
            {i < STAGES.length - 1 && <span className="mx-1 h-px w-4 bg-border" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
