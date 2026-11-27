import type { Metadata } from "next";
import { and, asc, eq, isNull } from "drizzle-orm";
import { prospects } from "@/db/schema";
import { getContext } from "@/server/db/context";
import { accountContext, getThread, listThreads } from "@/server/conversations/service";
import { contactEligibility } from "@/server/services/suppression";
import { Inbox } from "@/components/discovery/inbox";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inbox" };

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ prospect?: string }> }) {
  const sp = await searchParams; const c = await getContext(); const sel = sp.prospect && /^[0-9a-f-]{36}$/i.test(sp.prospect) ? sp.prospect : null;
  const [threads, people] = await Promise.all([listThreads(c), c.db.select({ id: prospects.id, name: prospects.displayName, email: prospects.email }).from(prospects).where(and(eq(prospects.workspaceId, c.ws), isNull(prospects.archivedAt), isNull(prospects.mergedIntoId))).orderBy(asc(prospects.displayName)).limit(500)]);
  const t = sel ? await getThread(c, sel).catch(() => null) : null; const elig = sel && t ? await contactEligibility(c, sel) : null; const ctxInfo = sel && t ? await accountContext(c, sel) : null;
  return (
    <div className="space-y-5"><div><h2 className="text-3xl font-light tracking-tight sm:text-4xl">Inbox</h2><p className="text-[13px] text-muted">Paste what people reply, then analyse it and draft your next message. With Gmail connected, use Sync replies; otherwise paste replies yourself.</p></div>
      <Inbox threads={threads.map((x) => ({ prospectId: x.prospectId, name: x.name, company: x.company, n: x.n, replies: x.replies, last: x.last ? new Date(x.last).toISOString() : null, cls: x.cls }))} prospects={people.map((p) => ({ id: p.id, name: p.name ?? p.email ?? "Unnamed" }))} selected={sel}
        thread={t ? { name: t.prospect.displayName ?? t.prospect.email ?? "Unnamed", messages: t.messages.map((m) => ({ id: m.id, kind: m.kind, channel: m.channel, body: m.body, sentAt: m.sentAt.toISOString(), responseClass: m.responseClass, classSource: m.classSource })), analysis: t.analysis ? { summary: t.analysis.summary, simulated: t.analysis.simulated, unknowns: ((t.analysis.result as { unknowns?: string[] }).unknowns) ?? [], detail: ((t.analysis.result as { detail?: unknown }).detail ?? null) as never, answers: ((t.analysis.result as { questionAnswers?: unknown[] }).questionAnswers ?? []) as never } : null, stale: !!("stale" in t && t.stale), findings: t.findings.map((f) => ({ id: f.id, type: f.type, statement: f.statement, evidenceQuote: f.evidenceQuote, kind: f.kind, simulated: f.simulated })), suppressed: elig ? !elig.eligible : false } : null} context={ctxInfo ? { ...ctxInfo, lastSent: ctxInfo.lastSent ? new Date(ctxInfo.lastSent).toISOString() : null } : null} />
    </div>
  );
}
