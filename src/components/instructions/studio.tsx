"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, CloudOff, Loader2, Rocket, Search } from "lucide-react";
import { Badge, Button, Dialog, DialogClose, DialogContent, Input, Label, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from "@/components/ui/primitives";
import { SECTIONS } from "@/lib/instructions/fields";
import { isDirty, latestVersion, diffSnapshots } from "@/lib/instructions/state";
import { resolveInstructions } from "@/lib/instructions/resolve";
import type { InstructionSnapshot, InstructionState, InstructionVersion } from "@/lib/instructions/types";
import { publishAction, restoreAction, saveDraftAction } from "@/app/instructions/actions";
import { formatDate } from "@/lib/utils";
import { SectionForm } from "./section-form";
import { BlocksTab } from "./blocks-tab";
import { PreviewTab } from "./preview-tab";
import { PlaygroundTab } from "./playground-tab";
import { VersionsTab } from "./versions-tab";
import { ImportExportTab } from "./import-export-tab";
import { SearchResults } from "./search-results";

export type Update = (fn: (d: InstructionSnapshot) => InstructionSnapshot) => void;
type Status = "saved" | "saving" | "unsaved" | "error" | "stale";

const SHORT: Record<string, string> = { business: "Business", icp: "ICP", outreach: "Outreach", discovery: "Discovery" };
const TAB_IDS = ["business", "icp", "outreach", "discovery", "custom", "preview", "playground", "versions", "import"];

export function Studio({ initialState, initialTab }: { initialState: InstructionState; initialTab: string }) {
  const [draft, setDraft] = useState(initialState.draft);
  const [versions, setVersions] = useState<InstructionVersion[]>(initialState.versions);
  const [tab, setTab] = useState(TAB_IDS.includes(initialTab) ? initialTab : "business");
  const [advanced, setAdvanced] = useState(TAB_IDS.includes(initialTab));
  const [status, setStatus] = useState<Status>("saved");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [publishOpen, setPublishOpen] = useState(false);
  const [note, setNote] = useState("");
  const [publishErr, setPublishErr] = useState("");
  const [busy, setBusy] = useState(false);

  const draftRef = useRef(draft);
  const revRef = useRef(initialState.revision);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flushing = useRef<Promise<boolean> | null>(null);

  const flushNow = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current);
    if (flushing.current) return flushing.current;
    const run = async (): Promise<boolean> => {
      for (let guard = 0; guard < 20; guard++) {
        const mySeq = seq.current; const snap = draftRef.current;
        setStatus("saving");
        let r;
        try { r = await saveDraftAction(snap, revRef.current); } catch { setStatus("error"); setError("Could not reach the server. Your edits are kept in this tab – retrying on next change."); return false; }
        if (!r.ok) { setStatus(r.reason === "stale" ? "stale" : "error"); setError(r.message); return false; }
        revRef.current = r.revision;
        setDraft((d) => { const n = { ...d, blocks: d.blocks.map((b) => (r.stamps[b.id] ? { ...b, ...r.stamps[b.id] } : b)) }; draftRef.current = n; return n; });
        if (seq.current === mySeq) { setStatus("saved"); setError(""); return true; }
      }
      return false;
    };
    flushing.current = run().finally(() => { flushing.current = null; });
    return flushing.current;
  }, []);

  const update: Update = useCallback((fn) => {
    const next = fn(draftRef.current);
    draftRef.current = next; seq.current++;
    setDraft(next); setStatus("unsaved");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flushNow(), 700);
  }, [flushNow]);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (status === "unsaved" || status === "saving") { e.preventDefault(); } };
    window.addEventListener("beforeunload", h); return () => window.removeEventListener("beforeunload", h);
  }, [status]);
  useEffect(() => () => clearTimeout(timer.current), []);
  // keep the active tab visible in the horizontally scrolling tab strip (mobile)
  useEffect(() => { document.querySelector('[role="tab"][data-state="active"]')?.scrollIntoView({ inline: "center", block: "nearest" }); }, [tab]);

  const stateLike = useMemo(() => ({ ...initialState, draft, versions }), [initialState, draft, versions]);
  const dirty = isDirty(stateLike);
  const latest = latestVersion(stateLike);
  const resolution = useMemo(() => resolveInstructions(draft, { scopes: ["global"] }), [draft]);
  const diff = useMemo(() => diffSnapshots(latest?.snapshot ?? { fields: {}, blocks: [] }, draft), [latest, draft]);

  const doPublish = async () => {
    setBusy(true); setPublishErr("");
    if (!(await flushNow())) { setBusy(false); setPublishErr("Draft could not be saved; fix that first."); return; }
    const r = await publishAction(note);
    setBusy(false);
    if (!r.ok) { setPublishErr(r.message); return; }
    setVersions(r.state.versions); setPublishOpen(false); setNote("");
  };
  const doRestore = async (id: string) => {
    if (!(await flushNow())) return;
    const r = await restoreAction(id);
    if (!r.ok) { setError(r.message); setStatus("error"); return; }
    draftRef.current = r.state.draft; revRef.current = r.state.revision; seq.current++;
    setDraft(r.state.draft); setVersions(r.state.versions); setStatus("saved"); setTab("custom");
  };
  const replaceFromServer = (s: InstructionState) => { draftRef.current = s.draft; revRef.current = s.revision; seq.current++; setDraft(s.draft); setVersions(s.versions); setStatus("saved"); };

  const filledBySection = (id: string) => SECTIONS.find((s) => s.id === id)!.fields.filter((f) => (draft.fields[f.key] ?? "").trim()).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">AI Instructions</h2>
            {latest ? <Badge tone="success">Published v{latest.number}</Badge> : <Badge tone="warning">Never published</Badge>}
            {dirty && <Badge tone="warning">Unpublished changes</Badge>}
          </div>
          <p className="mt-1 max-w-2xl text-[13px] text-muted">Tell the AI about your product and how to write. Changes autosave as a <b>draft</b>; click <b>Publish</b> to make them apply to new messages.</p>
        </div>
        <div className="flex items-center gap-2">
          <SaveIndicator status={status} onRetry={() => void flushNow()} />
          <Button variant="primary" onClick={() => setPublishOpen(true)} disabled={!dirty}><Rocket className="h-3.5 w-3.5" />Publish</Button>
        </div>
      </div>

      {status === "stale" || status === "error" ? (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><div className="flex-1">{error}</div>
          {status === "stale" && <Button size="sm" onClick={() => location.reload()}>Reload</Button>}
        </div>
      ) : null}

      {!advanced ? (
        <div className="space-y-6" data-testid="simple-instructions">
          {([["business.productDescription", "About your product, audience and goals", "What are you building, who is it for, and what do you want to learn? Be honest about the stage – the AI won't claim more.", 6], ["outreach.general", "How should messages be written?", "Tone, length, what to always include, what to never say. Plain language is fine.", 6], ["outreach.email", "Email only (optional)", "Anything specific to emails.", 3], ["outreach.linkedin", "LinkedIn only (optional)", "Anything specific to LinkedIn messages.", 3]] as const).map(([k, label, hint, rows]) => (
            <div key={k} className="space-y-1.5"><Label htmlFor={`si-${k}`} className="text-[13px] font-medium">{label}</Label><Textarea id={`si-${k}`} rows={rows} value={draft.fields[k] ?? ""} onChange={(e) => update((d) => ({ ...d, fields: { ...d.fields, [k]: e.target.value } }))} placeholder={hint} className="text-[14px] leading-relaxed" /></div>
          ))}
          <button type="button" className="cursor-pointer text-[13px] text-muted underline-offset-2 hover:text-foreground hover:underline" onClick={() => setAdvanced(true)}>Advanced: structured rules, priorities, versions</button>
        </div>
      ) : (
        <div className="space-y-4"><button type="button" className="cursor-pointer text-[13px] text-muted underline-offset-2 hover:text-foreground hover:underline" onClick={() => setAdvanced(false)}>← Back to simple view</button>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search all instructions and fields…" aria-label="Search instructions" className="pl-8" />
      </div>

      {query.trim() ? (
        <SearchResults draft={draft} query={query} onOpen={(t) => { setTab(t); setQuery(""); }} />
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList aria-label="Instruction sections">
            {SECTIONS.map((s) => <TabsTrigger key={s.id} value={s.id}>{SHORT[s.id]}<span className="ml-1.5 text-[10px] text-muted">{filledBySection(s.id)}/{s.fields.length}</span></TabsTrigger>)}
            <TabsTrigger value="custom">Custom<span className="ml-1.5 text-[10px] text-muted">{draft.blocks.length}</span></TabsTrigger>
            <TabsTrigger value="preview">Effective preview{resolution.hasBlockingConflicts && <AlertTriangle className="ml-1.5 inline h-3 w-3 text-danger" aria-label="Blocking conflicts" />}</TabsTrigger>
            <TabsTrigger value="playground">Playground</TabsTrigger>
            <TabsTrigger value="versions">Versions<span className="ml-1.5 text-[10px] text-muted">{versions.length}</span></TabsTrigger>
            <TabsTrigger value="import">Import / export</TabsTrigger>
          </TabsList>
          <div className="pt-4">
            {SECTIONS.map((s) => <TabsContent key={s.id} value={s.id}><SectionForm section={s} draft={draft} update={update} /></TabsContent>)}
            <TabsContent value="custom"><BlocksTab draft={draft} update={update} onSamples={replaceFromServer} /></TabsContent>
            <TabsContent value="preview"><PreviewTab draft={draft} /></TabsContent>
            <TabsContent value="playground"><PlaygroundTab hasPublished={!!latest} flush={flushNow} /></TabsContent>
            <TabsContent value="versions"><VersionsTab versions={versions} draft={draft} dirty={dirty} onRestore={doRestore} /></TabsContent>
            <TabsContent value="import"><ImportExportTab draft={draft} update={update} /></TabsContent>
          </div>
        </Tabs>
      )}

        </div>
      )}

      <Dialog open={publishOpen} onOpenChange={setPublishOpen}>
        <DialogContent title={`Publish v${(latest?.number ?? 0) + 1}`} description="Publishing freezes a copy of the current draft. Future messages record this exact version.">
          <div className="space-y-3 text-[13px]">
            <div className="rounded-md bg-subtle p-2.5 text-xs text-muted">
              Since {latest ? `v${latest.number}` : "the start"}: <b className="text-foreground">{diff.fieldsChanged.length}</b> field(s) changed · <b className="text-foreground">{diff.added.length}</b> block(s) added · <b className="text-foreground">{diff.modified.length}</b> modified · <b className="text-foreground">{diff.removed.length}</b> removed
            </div>
            {resolution.hasBlockingConflicts && <div className="flex gap-2 rounded-md bg-danger-soft p-2.5 text-xs text-danger"><AlertTriangle className="h-4 w-4 shrink-0" />Blocking conflicts exist (see Effective preview). You can still publish; unresolved mandatory conflicts will block message approval later.</div>}
            <div><Label htmlFor="note">Version note (optional)</Label><Textarea id="note" rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="What changed and why?" /></div>
            {publishErr && <p role="alert" className="text-xs text-danger">{publishErr}</p>}
            <div className="flex justify-end gap-2"><DialogClose asChild><Button>Cancel</Button></DialogClose><Button variant="primary" disabled={busy} onClick={doPublish}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Publish</Button></div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SaveIndicator({ status, onRetry }: { status: Status; onRetry: () => void }) {
  const base = "flex items-center gap-1 text-xs text-muted";
  if (status === "saving") return <span className={base} role="status"><Loader2 className="h-3 w-3 animate-spin" />Saving…</span>;
  if (status === "unsaved") return <span className={base} role="status">Unsaved changes…</span>;
  if (status === "error" || status === "stale") return <button className={`${base} cursor-pointer text-danger`} onClick={onRetry}><CloudOff className="h-3 w-3" />Not saved · retry</button>;
  return <span className={base} role="status"><Check className="h-3 w-3 text-success" />Draft saved</span>;
}

export { formatDate };
