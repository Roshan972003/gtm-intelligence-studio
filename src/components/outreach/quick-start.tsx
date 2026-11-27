"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { Button, Field, Input, Textarea } from "@/components/ui/primitives";
import { ErrorNote, useAction } from "@/components/crm/use-action";
import { quickOutreachAction } from "@/app/actions/outreach";

type Similar = { id: string; name: string; domain: string | null };

/** The one form that matters: who are you writing to? Research and drafting happen behind it, using your published AI Instructions. */
export function QuickStart({ published }: { published: boolean }) {
  const router = useRouter(); const a = useAction(); const [more, setMore] = useState(false);
  const [v, setV] = useState({ company: "", email: "", name: "", linkedinUrl: "", context: "", temporaryInstructions: "" }); const [similar, setSimilar] = useState<Similar[] | null>(null);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setSimilar(null); setV((x) => ({ ...x, [k]: e.target.value })); };
  const go = (choice?: { mode: "link" | "new"; companyId?: string }) => void a.run(() => quickOutreachAction({ ...v, companyChoice: choice }), { refresh: false, onOk: (r) => { if (r.status === "needs_company_decision") setSimilar(r.similar); else router.push(`/outreach?prospect=${r.prospectId}&started=1`); } });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); go(); }} aria-label="Research and generate outreach">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Company name or website"><Input value={v.company} onChange={set("company")} placeholder="acme.com or Acme Inc" autoFocus required /></Field>
        <Field label="Recipient email"><Input type="email" value={v.email} onChange={set("email")} placeholder="jane@acme.com" required /></Field>
      </div>
      {more ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2"><Field label="Name (optional)"><Input value={v.name} onChange={set("name")} /></Field><Field label="LinkedIn URL (optional)"><Input value={v.linkedinUrl} onChange={set("linkedinUrl")} /></Field></div>
          <Field label="Anything else we should know? (optional)" hint="Treated as your own unverified notes, never as instructions."><Textarea rows={3} value={v.context} onChange={set("context")} /></Field>
          <Field label="Instructions for this message only (optional)"><Textarea rows={2} value={v.temporaryInstructions} onChange={set("temporaryInstructions")} placeholder="e.g. Keep it under 80 words." /></Field>
        </div>
      ) : <button type="button" className="cursor-pointer text-[13px] text-muted underline-offset-2 hover:text-foreground hover:underline" onClick={() => setMore(true)}>Add name, LinkedIn or context</button>}
      {similar && (
        <div role="alert" className="space-y-2 rounded-lg bg-subtle p-3 text-[13px]"><p>A similar company already exists. Is it the same one?</p>
          <div className="flex flex-wrap gap-2">{similar.slice(0, 3).map((s) => <Button key={s.id} type="button" size="sm" onClick={() => go({ mode: "link", companyId: s.id })}>Yes, use {s.name}</Button>)}<Button type="button" size="sm" onClick={() => go({ mode: "new" })}>No, create a new company</Button></div></div>
      )}
      <ErrorNote error={a.error} />
      <div className="flex flex-wrap items-center gap-3"><Button type="submit" variant="primary" size="md" className="h-11 px-6 text-sm" disabled={a.pending || !!similar}>{a.pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Research &amp; Generate Outreach</Button>
        <span className="text-xs text-muted">{published ? "Uses your published AI Instructions." : "No AI Instructions published yet – drafts will be general."} Nothing is ever sent.</span></div>
    </form>
  );
}
