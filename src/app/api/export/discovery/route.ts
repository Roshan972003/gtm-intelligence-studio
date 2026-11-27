import { and, eq } from "drizzle-orm";
import { companies, conversationMessages, conversations, discoveryFindings, outreachDraftVersions, outreachDrafts, prospects } from "@/db/schema";
import { getContext } from "@/server/db/context";
import { toCsv } from "@/lib/crm/csv-export";
import { csvResponse, guarded } from "@/server/export-response";
import { exportCsv } from "@/server/conversations/exports";

export const dynamic = "force-dynamic";
const COLS = {
  contacts: [["name", "Name"], ["email", "Email"], ["company", "Company"], ["designation", "Designation"], ["status", "Engagement"], ["linkedin", "LinkedIn"]],
  outreach: [["prospect", "Prospect"], ["channel", "Channel"], ["kind", "Type"], ["status", "Status"], ["outreachState", "Outreach state"], ["subject", "Subject"], ["body", "Body"], ["simulated", "Simulated"], ["created", "Created"]],
  responses: [["prospect", "Prospect"], ["company", "Company"], ["type", "Type"], ["channel", "Channel"], ["date", "Date"], ["text", "Text (verbatim)"]],
  findings: [["prospect", "Prospect"], ["company", "Company"], ["category", "Category"], ["statement", "Statement"], ["quote", "Customer quote (verbatim)"], ["kind", "Customer statement / AI interpretation"], ["simulated", "Simulated"]],
} as const;
/** Simple CSV exports (workspace-scoped, formula-injection-safe). Export is not sending. */
export async function GET(req: Request) {
  const c = await getContext(); const url = new URL(req.url); const type = (url.searchParams.get("type") ?? "") as keyof typeof COLS;
  if (type === ("metrics" as string) || type === ("questions" as string) || type === ("insights" as string)) { const g = (k: string) => url.searchParams.get(k) || undefined; return guarded(c.ws, async () => csvResponse(await exportCsv(c, type as unknown as "metrics", { industry: g("industry"), designation: g("designation"), channel: g("channel"), strategy: g("strategy"), from: g("from"), to: g("to"), sim: g("sim") === "1" }), `gtm-${type}`)); }
  if (!COLS[type]) return new Response("Unknown export", { status: 400 });
  return guarded(c.ws, async () => {
    let rows: Record<string, unknown>[] = [];
    if (type === "contacts") rows = (await c.db.select({ p: prospects, co: companies.name }).from(prospects).leftJoin(companies, eq(companies.id, prospects.companyId)).where(eq(prospects.workspaceId, c.ws))).map((r) => ({ name: r.p.displayName, email: r.p.email, company: r.co, designation: r.p.designation, status: r.p.engagementStatus, linkedin: r.p.linkedinUrl }));
    if (type === "outreach") rows = (await c.db.select({ d: outreachDrafts, v: outreachDraftVersions, n: prospects.displayName }).from(outreachDrafts).innerJoin(outreachDraftVersions, eq(outreachDraftVersions.id, outreachDrafts.currentVersionId)).innerJoin(prospects, eq(prospects.id, outreachDrafts.prospectId)).where(eq(outreachDrafts.workspaceId, c.ws))).map((r) => ({ prospect: r.n, channel: r.d.channel, kind: r.d.kind, status: r.d.status, outreachState: r.d.outreachState, subject: r.v.subject, body: r.v.body, simulated: r.d.simulated ? "yes" : "no", created: r.d.createdAt.toISOString() }));
    if (type === "responses") rows = (await c.db.select({ m: conversationMessages, n: prospects.displayName, co: companies.name }).from(conversationMessages).innerJoin(conversations, eq(conversations.id, conversationMessages.conversationId)).innerJoin(prospects, eq(prospects.id, conversations.prospectId)).leftJoin(companies, eq(companies.id, prospects.companyId)).where(eq(conversationMessages.workspaceId, c.ws))).map((r) => ({ prospect: r.n, company: r.co, type: r.m.kind, channel: r.m.channel, date: r.m.sentAt.toISOString(), text: r.m.body }));
    if (type === "findings") rows = (await c.db.select({ f: discoveryFindings, n: prospects.displayName, co: companies.name }).from(discoveryFindings).leftJoin(prospects, eq(prospects.id, discoveryFindings.prospectId)).leftJoin(companies, eq(companies.id, prospects.companyId)).where(and(eq(discoveryFindings.workspaceId, c.ws)))).map((r) => ({ prospect: r.n, company: r.co, category: r.f.type, statement: r.f.statement, quote: r.f.evidenceQuote, kind: r.f.kind === "explicit" ? "customer statement" : r.f.kind === "unattributed" ? "quote, speaker not confirmed" : "AI interpretation", simulated: r.f.simulated ? "yes" : "no" }));
    return csvResponse(toCsv(COLS[type].map(([key, label]) => ({ key, label })), rows), `gtm-${type}`);
  });
}
