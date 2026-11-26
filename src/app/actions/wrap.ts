import { z } from "zod";
import { getContext, type Ctx } from "@/server/db/context";
import { DomainError, isDomainError } from "@/server/services/errors";

export type R<T = null> = { ok: true; data: T } | { ok: false; error: string; code: string; fieldErrors?: Record<string, string>; existingId?: string };

/** Shared by all server-action modules: converts DomainErrors to results and never logs payloads (PII). */
export async function wrap<T>(fn: (c: Ctx) => Promise<T>): Promise<R<T>> {
  try { return { ok: true, data: await fn(await getContext()) }; }
  catch (e) {
    if (isDomainError(e)) return { ok: false, error: e.message, code: e.code, fieldErrors: e.extra.fieldErrors, existingId: e.extra.existingId };
    if (e instanceof z.ZodError) return { ok: false, error: e.issues[0]?.message ?? "Invalid request", code: "validation" };
    console.error("[action]", e instanceof Error ? e.message.slice(0, 200) : "unknown error");
    return { ok: false, error: "Something went wrong. Nothing was changed.", code: "internal" };
  }
}
export const guard = <T>(schema: z.ZodType<T>, v: unknown): T => { const r = schema.safeParse(v); if (!r.success) throw new DomainError("validation", "Invalid request"); return r.data; };
