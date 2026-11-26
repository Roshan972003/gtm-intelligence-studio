import type { Evaluation } from "@/lib/outreach/score";
import type { StudioContext } from "@/server/outreach/queries";

export type { StudioContext, Evaluation };
export type VersionView = {
  id: string; number: number; source: string; subject: string | null; body: string; contentHash: string; score: number | null; blocking: boolean; evaluation: Evaluation | null; claims: { excerpt: string; type: string; evidenceIds: string[] }[]; strategy: string | null; discoveryObjective: string | null;
  primaryQuestion: string | null; rationale: string | null; weaknesses: string[]; subjectOptions: string[]; note: string | null; createdAt: string; createdBy: string; simulated: boolean; wordCount: number; charCount: number; promptVersion: string | null; provider: string | null; model: string | null; instructionVersion: number | null;
};
export type DraftView = {
  id: string; channel: string; kind: string; slot: number; label: string | null; conditional: boolean; isRecommended: boolean; preferred: boolean; status: string; outreachState: string; simulated: boolean; packageId: string | null; prospectId: string; createdAt: string;
  current: VersionView; approval: { state: "none" | "approved" | "stale" | "rejected"; reasons: string[]; approvedAt: string | null; acceptedWarnings: string[]; reason: string | null };
};
export type DraftExtra = {
  versions: { id: string; number: number; source: string; score: number | null; blocking: boolean; createdAt: string; note: string | null; createdBy: string }[];
  events: { id: string; type: string; occurredAt: string; notes: string | null; editedAfterApproval: boolean; subject: string | null }[];
  pkg: { id: string; counters: { aiCalls: number; aiCacheHits: number; inputTokens: number; outputTokens: number; costUsd: number | null; budget: number } | null; provider: string | null; model: string | null; simulated: boolean; exploratory: boolean; strategy: { chosen: string; reasoning: string } | null; instructionSnapshot: { published: { number: number } | null; draftTesting: boolean; blockIds: string[]; temporary: { text: string } | null; unchecked: { source: string; text: string }[] } | null; notes: string[]; promptVersions: Record<string, string>; contextVersion: string | null } | null;
  approvals: { id: string; decision: string; decidedAt: string; reason: string | null; invalidatedAt: string | null; invalidatedReason: string | null; acceptedWarnings: string[] }[];
};
export type SenderView = { id: string; label: string; name: string; designation: string | null; organisation: string | null; isDefault: boolean };
export type Limits = { linkedinConnectionChars: number; linkedinMessageChars: number; threshold: number; maxAiCalls: number; variations: number };
export type CopilotMsg = { id: string; role: string; content: string; draftId: string | null; proposal: { subject: string | null; body: string; note: string; check: { hardFailures: string[]; warnings: number; score: number; blocking: boolean } } | null; proposalStatus: string | null; simulated: boolean; createdAt: string };
export type ActiveJob = { id: string; status: string; stage: string; items: { name: string | null; status: string; error: string | null }[] } | null;
export type ResearchProgress = { id: string; status: string } | null;
