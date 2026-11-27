"use server";
import { z } from "zod";
import { guard, wrap, type R } from "./wrap";
import { addMessage, analyseConversation, deleteMessage, suggestReply } from "@/server/conversations/service";
import { ask } from "@/server/conversations/chat";

export type { R };
const Id = z.string().uuid();
export const addMessageAction = async (input: unknown) => wrap(async (c) => { const i = guard(z.object({ prospectId: Id, channel: z.enum(["email", "linkedin", "other"]), kind: z.enum(["reply", "sent", "transcript", "note"]), body: z.string().min(1).max(50_000), occurredAt: z.string().min(8).max(40) }), input); const m = await addMessage(c, { ...i, occurredAt: new Date(i.occurredAt) }); return { id: m.id }; });
export const deleteMessageAction = async (id: string) => wrap(async (c) => { await deleteMessage(c, guard(Id, id)); return null; });
export const analyseAction = async (prospectId: string, force?: boolean) => wrap(async (c) => analyseConversation(c, guard(Id, prospectId), { force: !!force }));
export const suggestReplyAction = async (prospectId: string) => wrap(async (c) => suggestReply(c, guard(Id, prospectId)));
export const chatAskAction = async (input: unknown) => wrap(async (c) => { const i = guard(z.object({ sessionId: Id.nullish(), question: z.string().min(3).max(1500) }), input); return ask(c, i); });
export const askProjectAction = async (input: unknown) => wrap(async (c) => { const i = guard(z.object({ question: z.string().trim().min(2).max(800), history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(3000) })).max(12).default([]) }), input); return (await import("@/server/project-chat")).askProject(c, i.question, i.history); });
