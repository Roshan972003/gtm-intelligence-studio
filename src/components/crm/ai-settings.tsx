"use client";
import { useState } from "react";
import { CheckCircle2, KeyRound, Loader2, XCircle } from "lucide-react";
import { Badge, Button, Card, Field, Input, Select } from "@/components/ui/primitives";
import { clearAiCacheAction, saveProviderAction, saveResearchSettingsAction, testProviderAction } from "@/app/actions/research";
import { ErrorNote, useAction } from "./use-action";
import type { ResearchSettings } from "@/server/research/settings";
import type { ProviderHealth } from "@/lib/ai/provider";

type Status = { selected: "mock" | "gemini"; model: string | null; geminiKeyConfigured: boolean; envModel: string | null; pricingConfigured: boolean; simulated: boolean };

export function AiSettings({ status, settings }: { status: Status; settings: ResearchSettings }) {
  const [provider, setProvider] = useState<"mock" | "gemini">(status.selected); const [model, setModel] = useState(status.model ?? "");
  const [health, setHealth] = useState<ProviderHealth | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const { run, pending, error } = useAction(); const t = useAction(); const cache = useAction();
  const [s, setS] = useState(settings); const rs = useAction();
  const num = (k: keyof ResearchSettings, label: string, hint?: string) => <Field label={label} hint={hint ? <p className="mt-0.5 text-[11px] text-muted">{hint}</p> : undefined}><Input type="number" value={String(s[k] as number)} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} /></Field>;
  return (
    <div className="space-y-5">
      <Card className="space-y-4 p-4">
        <div><h3 className="text-sm font-medium">AI provider</h3><p className="text-xs text-muted">The app works without credentials using the offline mock provider; its outputs are always labelled <b>simulated</b> and kept out of real intelligence.</p></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Provider"><Select value={provider} onChange={(e) => setProvider(e.target.value as "mock")}><option value="mock">Mock (offline, simulated)</option><option value="gemini">Google Gemini</option></Select></Field>
          <Field label="Gemini model" hint={<p className="mt-0.5 text-[11px] text-muted">Never assumed: test the connection to list the models your key can use, then pick one. Env default: {status.envModel ?? "not set"}.</p>}><Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="choose after testing the connection" disabled={provider !== "gemini"} /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px]"><KeyRound className="h-4 w-4 text-muted" />API key: {status.geminiKeyConfigured ? <Badge tone="success">Configured on the server</Badge> : <Badge tone="warning">Not set</Badge>}<span className="text-xs text-muted">The key is read from the <code className="font-mono">GEMINI_API_KEY</code> environment variable only; it is never stored in the database or sent to the browser. Changing it needs a server restart.</span></div>
        <div className="text-xs text-muted">Pricing: {status.pricingConfigured ? "configured via GEMINI_PRICE_INPUT_PER_M / GEMINI_PRICE_OUTPUT_PER_M" : "not configured – cost is reported as unknown, never estimated"}. Provider and model choices are saved in the database and apply immediately (no restart).</div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" disabled={pending} onClick={() => void run(() => saveProviderAction(provider, model), { onOk: () => setMsg("Saved.") })}>Save provider</Button>
          <Button disabled={t.pending} onClick={() => void t.run(() => testProviderAction(), { refresh: false, onOk: (h) => setHealth(h) })}>{t.pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Test connection</Button>
        </div>
        <p className="text-[11px] text-muted">The test tests the <i>saved</i> provider choice and makes one metadata request (no generation, no tokens). Save first if you changed the selection.</p>
        {msg && <p role="status" className="text-xs text-success">{msg}</p>}<ErrorNote error={error ?? t.error} />
        {health && (
          <div className="space-y-1.5 rounded-md border border-border bg-subtle p-3 text-[13px]" role="status">
            <div className="flex items-center gap-1.5 font-medium">{health.reachable ? <CheckCircle2 className="h-4 w-4 text-success" /> : <XCircle className="h-4 w-4 text-danger" />}{health.provider}{health.simulated && <Badge tone="warning">simulated</Badge>}</div>
            <p>{health.message}</p>
            {health.availableModels && health.availableModels.length > 0 && <div className="flex flex-wrap gap-1.5">{health.availableModels.map((m) => <button key={m} type="button" onClick={() => { setProvider("gemini"); setModel(m); }} className={`cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[11px] ${m === model ? "border-primary bg-primary-soft" : "border-border-strong"}`}>{m}</button>)}</div>}
          </div>
        )}
      </Card>

      <Card className="space-y-4 p-4">
        <div><h3 className="text-sm font-medium">Research budgets, limits &amp; freshness</h3><p className="text-xs text-muted">Conservative defaults; adjustable within safe bounds. Budget values apply to new runs. Fetch concurrency limits are read when the server process starts (restart to change them). robots.txt is always respected.</p></div>
        <div className="grid gap-3 sm:grid-cols-3">
          {num("quickMaxPages", "Quick research: max pages")}{num("deepMaxPages", "Deep research: max pages")}{num("maxFetchAttempts", "Max fetch attempts per run")}{num("maxRedirects", "Max redirect hops")}{num("perDomainConcurrency", "Concurrent requests per domain")}{num("globalConcurrency", "Global concurrent requests")}
          {num("maxCharsPerSource", "Max characters per source", "Longer pages are compressed selectively")}{num("maxAiCallsPerRun", "Max AI calls per run", "Extraction + analysis = 2")}{num("maxOutputTokens", "AI output token limit")}{num("fetchTimeoutMs", "Fetch timeout (ms)")}{num("maxResponseBytes", "Max response size (bytes)")}{num("aiTimeoutMs", "AI timeout (ms)")}
        </div>
        <div><div className="mb-1 text-xs font-medium">Freshness windows (days before evidence is stale)</div><div className="grid gap-3 sm:grid-cols-4">{(["company", "marketing", "signals", "prospect"] as const).map((k) => <Field key={k} label={k === "signals" ? "Business signals" : k[0].toUpperCase() + k.slice(1)}><Input type="number" value={s.freshnessDays[k]} onChange={(e) => setS({ ...s, freshnessDays: { ...s.freshnessDays, [k]: Number(e.target.value) } })} /></Field>)}</div></div>
        <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-0.5" checked={s.groundedDiscovery} onChange={(e) => setS({ ...s, groundedDiscovery: e.target.checked })} /><span>Use Google Search grounding to find extra public pages <span className="text-muted">(Gemini only; adds one AI call per fresh research run; found pages are fetched and verified like any other source, and the search answer itself is never used as evidence)</span></span></label>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={s.cacheEnabled} onChange={(e) => setS({ ...s, cacheEnabled: e.target.checked })} />Reuse identical, still-valid research results (cache)</label>
        <div className="flex flex-wrap items-center gap-2"><Button variant="primary" disabled={rs.pending} onClick={() => void rs.run(() => saveResearchSettingsAction(s), { onOk: () => setMsg("Research settings saved.") })}>Save research settings</Button>
          <Button variant="danger-ghost" disabled={cache.pending} onClick={() => { if (confirm("Clear cached AI responses? Stored sources and findings are kept.")) void cache.run(() => clearAiCacheAction(), { onOk: (n) => setMsg(`Cleared ${n} cached AI response(s).`) }); }}>Clear AI cache</Button></div>
        <ErrorNote error={rs.error ?? cache.error} />
        <p className="text-[11px] text-muted">Optional search provider: none configured. A Brave Search adapter exists as an interface (tested with mocked HTTP) but is not wired into research runs in this version, so no internet-wide discovery is performed.</p>
      </Card>
    </div>
  );
}
