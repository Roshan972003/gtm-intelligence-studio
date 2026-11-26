import { Badge, Card } from "@/components/ui/primitives";
import { brand } from "@/config/brand";
import { runtime } from "@/config/runtime";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  const rows: [string, string, React.ReactNode][] = [
    ["Product name", "NEXT_PUBLIC_APP_NAME", <span key="a">{brand.name}</span>],
    ["DRY_RUN", "DRY_RUN", <Badge key="b" tone={runtime.dryRun ? "success" : "warning"}>{runtime.dryRun ? "Enabled (default)" : "Disabled"}</Badge>],
    ["AI provider", "AI_PROVIDER", <Badge key="c">{runtime.aiProvider}</Badge>],
    ["Database", "DATABASE_URL", <Badge key="d">{runtime.databaseConfigured ? "Configured (not yet used)" : "Not configured – using local JSON store"}</Badge>],
  ];
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2"><h2 className="text-lg font-semibold tracking-tight">Settings</h2><Badge tone="warning">Read-only in Phase 1</Badge></div>
      <p className="max-w-2xl text-[13px] text-muted">Runtime configuration comes from environment variables and is never exposed to the browser except the public product name. Editable workspace settings (retention, research staleness, providers) arrive with the database in Phase 2.</p>
      <Card className="divide-y divide-border">
        {rows.map(([k, env, v]) => (
          <div key={k} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div><div className="text-[13px] font-medium">{k}</div><code className="font-mono text-[11px] text-muted">{env}</code></div>{v}
          </div>
        ))}
      </Card>
    </div>
  );
}
