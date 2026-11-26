import { sql } from "drizzle-orm";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";

/** Join an existing transaction or open a new one. */
export function run<T>(c: Ctx, q: Q | undefined, fn: (q: Q) => Promise<T>): Promise<T> {
  return q ? fn(q) : c.db.transaction((tx) => fn(tx));
}
export const nz = (s: string | null | undefined) => { const t = (s ?? "").trim(); return t === "" ? null : t; };
/** zod-cleaned optional strings → null when blank. */
export function blankToNull<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = { ...o };
  for (const [k, v] of Object.entries(out)) if (typeof v === "string" && v.trim() === "") out[k] = null;
  return out as T;
}
export const changedKeys = (before: Record<string, unknown>, after: Record<string, unknown>, keys: string[]) =>
  keys.filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));

/** Parameterised Postgres array literal – never interpolate user text into SQL. */
export const arrayLit = (values: string[], type: "text" | "uuid" = "text") => sql`ARRAY[${sql.join(values.map((v) => sql`${v}`), sql`, `)}]::${sql.raw(type)}[]`;
