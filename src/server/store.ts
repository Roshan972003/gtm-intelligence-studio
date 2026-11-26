import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { InstructionStateSchema, type InstructionState } from "@/lib/instructions/types";
import { emptyState } from "@/lib/instructions/state";

/**
 * Phase-1 persistence: a single JSON file (ADR-0004). Writes are atomic (tmp + rename) and
 * serialised through an in-process mutex. The same shape maps onto the Drizzle schema in src/db.
 */
const dir = () => process.env.GTM_DATA_DIR ?? path.join(process.cwd(), ".data");
const file = () => path.join(dir(), "instructions.json");

let chain: Promise<unknown> = Promise.resolve();
export function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

export async function readState(): Promise<InstructionState> {
  try {
    const raw = await fs.readFile(file(), "utf8");
    let json: unknown;
    try { json = JSON.parse(raw); } catch { json = undefined; }
    const parsed = InstructionStateSchema.safeParse(json);
    if (parsed.success) return parsed.data;
    // never destroy user data: keep the unreadable file aside
    await fs.rename(file(), `${file()}.corrupt-${Date.now()}`).catch(() => undefined);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  return emptyState();
}

export async function writeState(state: InstructionState): Promise<void> {
  await fs.mkdir(dir(), { recursive: true });
  const tmp = `${file()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(state, null, 2), "utf8");
  await fs.rename(tmp, file());
}

/** read-modify-write under the lock */
export function mutate<T>(fn: (s: InstructionState) => Promise<{ state: InstructionState; result: T }> | { state: InstructionState; result: T }): Promise<T> {
  return withLock(async () => {
    const { state, result } = await fn(await readState());
    await writeState(state);
    return result;
  });
}
