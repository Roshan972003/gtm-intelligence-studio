"use client";
import { useState } from "react";
import { AlertTriangle, Check, Copy, ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export const STATUS_LABEL: Record<string, string> = { generated: "Generated", requires_review: "Requires review", quality_blocked: "Quality blocked", manually_edited: "Manually edited", ready_for_approval: "Ready for approval", approved: "Approved", rejected: "Rejected", archived: "Archived" };
const TONE: Record<string, "neutral" | "primary" | "success" | "warning" | "danger"> = { generated: "neutral", requires_review: "warning", quality_blocked: "danger", manually_edited: "primary", ready_for_approval: "success", approved: "success", rejected: "danger", archived: "neutral" };
export const DraftStatusBadge = ({ status }: { status: string }) => <Badge tone={TONE[status] ?? "neutral"}>{STATUS_LABEL[status] ?? status}</Badge>;
export const SimBadge = () => <Badge tone="warning" title="Produced with the mock provider – templated, not real AI writing">Simulated</Badge>;
export const TIER_LABEL: Record<string, string> = { verified: "Verified by you", user_supplied: "User-supplied (unverified)", source_backed: "Source-backed · automated match only" };
export const TierBadge = ({ tier }: { tier: string }) => <Badge tone={tier === "verified" ? "success" : tier === "user_supplied" ? "primary" : "neutral"}>{TIER_LABEL[tier] ?? tier}</Badge>;
export const OUTREACH_STATE_LABEL: Record<string, string> = { none: "Not used", copied: "Copied (not sent)", manually_sent: "Reported sent manually", sent_gmail: "Sent via Gmail" };
export const KIND_LABEL: Record<string, string> = { email: "Email", email_followup: "Follow-up email (conditional)", linkedin_connection: "LinkedIn connection note", linkedin_dm: "LinkedIn message", linkedin_existing: "LinkedIn (existing connection)", linkedin_followup: "LinkedIn follow-up (conditional)", linkedin_invite: "LinkedIn invitation", linkedin_reply: "LinkedIn reply" };
export const READINESS: Record<string, { label: string; tone: "success" | "primary" | "warning" | "danger" }> = { ready: { label: "Ready", tone: "success" }, limited: { label: "Ready with limitations", tone: "primary" }, needs_info: { label: "Requires additional information", tone: "warning" }, blocked: { label: "Blocked", tone: "danger" } };
export const SOURCE_LABEL: Record<string, string> = { generated: "Generated", refined: "AI refinement", user_edit: "Your edit", ai_edit: "AI edit", composed: "Composed", restored: "Restored" };

export function ScoreMeter({ score, threshold, blocking }: { score: number | null; threshold: number; blocking: boolean }) {
  const s = score ?? 0; const tone = blocking ? "text-danger" : s >= threshold ? "text-success" : s >= threshold - 10 ? "text-warning" : "text-danger";
  return (
    <div className="flex items-center gap-3" aria-label={`Internal quality heuristic ${score ?? "n/a"} out of 100`}>
      <div className={cn("text-3xl font-semibold tabular-nums", tone)}>{score ?? "–"}<span className="text-sm font-normal text-muted">/100</span></div>
      <div className="min-w-0 flex-1 text-[11px] text-muted"><div className="h-1.5 overflow-hidden rounded-full bg-subtle"><div className={cn("h-full rounded-full", blocking ? "bg-danger" : s >= threshold ? "bg-success" : "bg-warning")} style={{ width: `${Math.max(0, Math.min(100, s))}%` }} /></div>Internal heuristic · threshold {threshold}{blocking && <b className="text-danger"> · hard failure overrides the score</b>}</div>
    </div>
  );
}
export function Bar({ label, points, max, note }: { label: string; points: number; max: number; note?: string }) {
  const pct = max ? (points / max) * 100 : 0;
  return <div className="text-xs" title={note}><div className="flex justify-between"><span>{label}</span><span className="tabular-nums text-muted">{points}/{max}</span></div><div className="mt-0.5 h-1 overflow-hidden rounded-full bg-subtle"><div className={cn("h-full rounded-full", pct >= 90 ? "bg-success" : pct >= 65 ? "bg-primary" : "bg-warning")} style={{ width: `${pct}%` }} /></div></div>;
}
export function CopyButton({ label, getText, onCopied, disabled }: { label: string; getText: () => Promise<string | null> | string | null; onCopied?: () => void; disabled?: boolean }) {
  const [done, setDone] = useState(false); const [err, setErr] = useState(false);
  return (
    <button type="button" disabled={disabled} className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border-strong px-2 py-1 text-xs hover:bg-subtle disabled:opacity-50" onClick={async () => {
      setErr(false); const t = await getText(); if (t == null) return;
      try { await navigator.clipboard.writeText(t); setDone(true); onCopied?.(); setTimeout(() => setDone(false), 1500); } catch { setErr(true); }
    }}>{done ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}{err ? "Copy failed" : done ? "Copied" : label}</button>
  );
}
export const SeverityIcon = ({ s }: { s: string }) => (s === "hard" ? <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" /> : s === "soft" ? <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" /> : <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />);
export function Section({ title, children, hint, className }: { title: string; children: React.ReactNode; hint?: React.ReactNode; className?: string }) {
  return <section className={cn("space-y-1.5", className)}><div className="flex items-baseline justify-between gap-2"><h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</h4>{hint}</div>{children}</section>;
}
