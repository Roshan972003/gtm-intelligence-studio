"use client";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { disconnectGmailAction, setOpenTrackingAction, testApolloAction, testHunterAction, testSearchAction, testGeminiAction } from "@/app/actions/integrations";
import { ErrorNote, useAction } from "./use-action";

type Props = { gemini: { selected: string; model: string | null; geminiKeyConfigured: boolean }; apolloConfigured: boolean; hunterConfigured: boolean; serperConfigured: boolean; gmail: { configured: boolean; connected: boolean; needsReconnect: boolean; account: string | null; dryRun: boolean }; tracking: { enabled: boolean; available: boolean }; notice?: string | null };

export function IntegrationsPanel({ gemini, apolloConfigured, hunterConfigured, serperConfigured, gmail, tracking, notice }: Props) {
  const t = useAction(); const g = useAction(); const o = useAction(); const h = useAction(); const w = useAction(); const d = useAction(); const [res, setRes] = useState<Record<string, string>>({});
  const row = (name: string, badge: React.ReactNode, detail: React.ReactNode, actions: React.ReactNode) => <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"><div className="space-y-0.5"><div className="flex items-center gap-2 text-[13px] font-medium">{name}{badge}</div><div className="text-xs text-muted">{detail}</div></div><div className="flex flex-wrap items-center gap-2">{actions}</div></div>;
  return (
    <Card className="divide-y divide-border" data-testid="integrations">
      <div className="px-4 py-3"><h3 className="text-sm font-medium">Integrations</h3><p className="text-xs text-muted">Keys and secrets live only in the server environment (<code>.env.local</code>); they are never shown here.</p></div>
      {notice && <p className="px-4 py-2 text-xs text-muted" role="status">{notice}</p>}
      {row("Gemini (AI)", <Badge tone={gemini.geminiKeyConfigured && gemini.selected === "gemini" ? "success" : "warning"}>{gemini.geminiKeyConfigured ? (gemini.selected === "gemini" ? "Active" : "Key set – mock selected") : "Not configured"}</Badge>, <>Model: {gemini.model ?? "not set"}{res.gemini && <> · {res.gemini}</>}</>,
        <Button size="sm" disabled={g.pending} onClick={() => void g.run(() => testGeminiAction(), { refresh: false, onOk: (h) => setRes((r) => ({ ...r, gemini: (h as { message: string }).message })) })}>{g.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Test</Button>)}
      {row("Hunter (find contacts)", <Badge tone={hunterConfigured ? "success" : "warning"}>{hunterConfigured ? "Key set" : "Not configured"}</Badge>, <>Searching a company&apos;s people costs Hunter credits (free repeats for 7 days); adding them is free. The check below is free and shows searches left.{res.hunter && <> · {res.hunter}</>}</>,
        <Button size="sm" disabled={h.pending || !hunterConfigured} onClick={() => void h.run(() => testHunterAction(), { refresh: false, onOk: (x) => setRes((r) => ({ ...r, hunter: `${(x as { message: string }).message}${(x as { searchesLeft: number | null }).searchesLeft !== null ? ` ${(x as { searchesLeft: number }).searchesLeft} searches left.` : ""}` })) })}>{h.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Test</Button>)}
      {row("Web search (find companies)", <Badge tone={serperConfigured ? "success" : "warning"}>{serperConfigured ? "Key set" : "Not configured"}</Badge>, <>Google web search via Serper or SerpApi (Companies page → Find companies). 1 search per fresh query; repeats within 24 h are free.{res.search && <> · {res.search}</>}</>, <Button size="sm" disabled={w.pending || !serperConfigured} onClick={() => void w.run(() => testSearchAction(), { refresh: false, onOk: (x) => setRes((r) => ({ ...r, search: (x as { message: string }).message })) })}>{w.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Test</Button>)}
      {row("Apollo (optional)", <Badge tone={apolloConfigured ? "success" : "warning"}>{apolloConfigured ? "Key set" : "Not configured"}</Badge>, <>Search is free; revealing an email costs Apollo credits and is always confirmed first. Phone and waterfall enrichment are off.{res.apollo && <> · {res.apollo}</>}</>,
        <Button size="sm" disabled={t.pending || !apolloConfigured} onClick={() => void t.run(() => testApolloAction(), { refresh: false, onOk: (h) => setRes((r) => ({ ...r, apollo: (h as { message: string }).message })) })}>{t.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Test</Button>)}
      {row("Gmail (send & read replies)", <Badge tone={gmail.connected ? "success" : gmail.needsReconnect ? "danger" : "warning"}>{gmail.connected ? `Connected${gmail.account ? ` · ${gmail.account}` : ""}` : gmail.needsReconnect ? "Reconnect needed" : gmail.configured ? "Not connected" : "Not configured"}</Badge>,
        <>Sending is <b>{gmail.dryRun ? "OFF (DRY_RUN is on) – sends are checked but not delivered" : "ON (DRY_RUN=false)"}</b>. Scopes: send + read. Every send needs your confirmation.</>,
        <>{gmail.connected ? <Button size="sm" disabled={d.pending} onClick={() => void d.run(() => disconnectGmailAction())}>Disconnect</Button> : <a href="/api/integrations/gmail/start" className={`rounded-md border border-border px-2.5 py-1 text-xs ${gmail.configured ? "hover:bg-subtle" : "pointer-events-none opacity-50"}`}>Connect Gmail</a>}</>)}
      {row("Email open tracking (optional)", <Badge tone={tracking.enabled && tracking.available ? "success" : "neutral"}>{!tracking.available ? "Unavailable" : tracking.enabled ? "On (estimates)" : "Off"}</Badge>, !tracking.available ? "Needs OPEN_TRACKING_BASE_URL: a public HTTPS address that reaches this app. Without it no tracking image is ever added." : "Adds a tiny image with an opaque id to emails sent via Gmail. Opens are estimates (mail apps may pre-load or block images). No IP, location or device data is stored.", <Button size="sm" disabled={o.pending || !tracking.available} onClick={() => void o.run(() => setOpenTrackingAction(!tracking.enabled))}>{tracking.enabled ? "Turn off" : "Turn on"}</Button>)}
      <ErrorNote error={t.error ?? g.error ?? d.error ?? o.error} />
      <details className="px-4 py-3 text-xs text-muted"><summary className="cursor-pointer">Setup (environment variables)</summary>
        <pre className="mt-2 overflow-x-auto rounded bg-subtle p-2 text-[11px]">{`# .env.local, then restart the server
GEMINI_API_KEY=…            GEMINI_MODEL=gemini-3-flash-preview
HUNTER_API_KEY=…            # hunter.io → API
SERPER_API_KEY=…            # serper.dev  (or SERPAPI_API_KEY=… from serpapi.com)
APOLLO_API_KEY=…            # optional
GOOGLE_CLIENT_ID=…  GOOGLE_CLIENT_SECRET=…   # Google Cloud OAuth "Web" client
#  redirect URI: <this app's address>/api/integrations/gmail/callback
INTEGRATION_ENCRYPTION_KEY=<long random string>   # required outside local dev
OPEN_TRACKING_BASE_URL=https://…  # optional; public HTTPS address of this app (open tracking)
DRY_RUN=false               # ONLY when you want real sending`}</pre></details>
    </Card>
  );
}
