import type { Metadata } from "next";
import { Badge, Card } from "@/components/ui/primitives";
import { brand } from "@/config/brand";
import { runtime } from "@/config/runtime";
import { getContext } from "@/server/db/context";
import { resolveDbMode } from "@/server/db/client";
import { listFieldDefs } from "@/server/services/custom-fields";
import { listSuppressions } from "@/server/services/suppression";
import { CustomFieldsAdmin, SuppressionAdmin } from "@/components/crm/settings-admin";
import { AiSettings } from "@/components/crm/ai-settings";
import { getProviderStatus } from "@/server/ai/provider";
import { getResearchSettings } from "@/server/research/settings";
import { getOutreachSettings } from "@/server/outreach/settings";
import { listSenders } from "@/server/outreach/senders";
import { IntegrationsPanel } from "@/components/crm/integrations-panel";
import { gmailStatus } from "@/server/integrations/gmail";
import { openTrackingState } from "@/server/integrations/tracking";
import { OutreachSettingsPanel } from "@/components/outreach/settings-panel";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ gmail?: string; msg?: string }> }) {
  const sp = await searchParams;
  const c = await getContext(); const mode = resolveDbMode();
  const [defs, sups, provider, research, outreach, senders] = await Promise.all([listFieldDefs(c), listSuppressions(c), getProviderStatus(c), getResearchSettings(c), getOutreachSettings(c), listSenders(c)]);
  const rows: [string, string, React.ReactNode][] = [
    ["Product name", "NEXT_PUBLIC_APP_NAME", <span key="a">{brand.name}</span>],
    ["DRY_RUN", "DRY_RUN", <Badge key="b" tone={runtime.dryRun ? "success" : "warning"}>{runtime.dryRun ? "Enabled (default)" : "Disabled"}</Badge>],
    ["Sending", "DRY_RUN", <Badge key="s" tone={runtime.dryRun ? "success" : "warning"}>{runtime.dryRun ? "Off – sends are checked, not delivered" : "ON – Gmail sends are real"}</Badge>],
    ["AI provider", "AI_PROVIDER / Settings", <Badge key="c" tone={provider.simulated ? "warning" : "success"}>{provider.selected}{provider.simulated ? " (simulated)" : ""}</Badge>],
    ["Database", "DATABASE_URL", <Badge key="d" tone={mode === "postgres" ? "primary" : "neutral"}>{mode === "postgres" ? "PostgreSQL (Neon)" : mode === "memory" ? "In-memory (tests)" : "Local persistent Postgres (PGlite)"}</Badge>],
    ["Deployment", "GTM_DEPLOYMENT", <Badge key="e" tone={process.env.GTM_DEPLOYMENT === "production" ? "warning" : "neutral"}>{process.env.GTM_DEPLOYMENT === "production" ? "production (auth required)" : "local development"}</Badge>],
  ];
  return (
    <div className="space-y-5">
      <div><h2 className="text-3xl font-light tracking-tight sm:text-4xl">Settings</h2><p className="max-w-2xl text-[13px] text-muted">Runtime configuration comes from environment variables and is never exposed to the browser. Custom fields and the suppression list are managed here.</p></div>
      <Card className="divide-y divide-border">{rows.map(([k, env, v]) => <div key={k} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"><div><div className="text-[13px] font-medium">{k}</div><code className="font-mono text-[11px] text-muted">{env}</code></div>{v}</div>)}</Card>
      <IntegrationsPanel gemini={provider} apolloConfigured={Boolean(process.env.APOLLO_API_KEY)} hunterConfigured={Boolean(process.env.HUNTER_API_KEY)} serperConfigured={Boolean(process.env.SERPER_API_KEY || process.env.SERPAPI_API_KEY)} gmail={await gmailStatus(c)} tracking={await openTrackingState(c)} notice={sp.gmail === "connected" ? "Gmail connected." : sp.gmail === "denied" ? "Gmail sign-in was cancelled." : sp.gmail === "error" ? `Gmail sign-in failed: ${sp.msg ?? ""}` : null} />
      <AiSettings status={provider} settings={research} />
      <OutreachSettingsPanel senders={senders.map((x) => ({ id: x.id, label: x.label, name: x.name, email: x.email, designation: x.designation, organisation: x.organisation, affiliation: x.affiliation, intro: x.intro, signature: x.signature, contactDetails: x.contactDetails, profileLinks: x.profileLinks, approvedClaims: x.approvedClaims, isDefault: x.isDefault }))} settings={outreach} />
      <CustomFieldsAdmin defs={defs} />
      <SuppressionAdmin items={sups.map((x) => ({ id: x.s.id, kind: x.s.kind, value: x.s.value, reason: x.s.reason, source: x.s.source, createdAt: x.s.createdAt, liftedAt: x.s.liftedAt, prospectName: x.prospectName, companyName: x.companyName }))} />
    </div>
  );
}
