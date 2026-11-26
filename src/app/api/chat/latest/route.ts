import { desc, eq, and } from "drizzle-orm";
import { aiChatMessages } from "@/db/schema";
import { getContext } from "@/server/db/context";

export const dynamic = "force-dynamic";
/** Latest assistant answer (used to show the generated summary). Workspace-scoped. */
export async function GET() {
  const c = await getContext(); const [m] = await c.db.select().from(aiChatMessages).where(and(eq(aiChatMessages.workspaceId, c.ws), eq(aiChatMessages.role, "assistant"))).orderBy(desc(aiChatMessages.createdAt)).limit(1);
  return Response.json({ answer: m?.content ?? "" });
}
