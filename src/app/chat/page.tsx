import type { Metadata } from "next";
import { getContext } from "@/server/db/context";
import { getMessages, listSessions } from "@/server/conversations/chat";
import { ChatView } from "@/components/discovery/chat-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "AI Chat" };

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const sp = await searchParams; const c = await getContext(); const sessions = await listSessions(c); const sid = sp.session && sessions.some((s) => s.id === sp.session) ? sp.session : null;
  const msgs = sid ? await getMessages(c, sid) : [];
  return <div className="space-y-5"><div><h2 className="text-3xl font-light tracking-tight sm:text-4xl">AI Chat</h2><p className="text-[13px] text-muted">Grounded in your stored customer evidence. Not a general chatbot.</p></div><ChatView sessions={sessions.map((s) => ({ id: s.id, title: s.title }))} sessionId={sid} messages={msgs.map((m) => ({ id: m.id, role: m.role, content: m.content, citations: m.citations as never }))} /></div>;
}
