import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** AES-256-GCM for OAuth tokens at rest. Key: INTEGRATION_ENCRYPTION_KEY (any string, hashed to 32 bytes). Local dev only: a generated key file next to the local DB. Production requires the env var. */
function key(env: NodeJS.ProcessEnv = process.env): Buffer {
  if (env.INTEGRATION_ENCRYPTION_KEY) return createHash("sha256").update(env.INTEGRATION_ENCRYPTION_KEY).digest();
  if (env.GTM_DEPLOYMENT === "production" || env.DATABASE_URL) throw new Error("INTEGRATION_ENCRYPTION_KEY must be set to store integration tokens.");
  const dir = env.GTM_DATA_DIR || ".data"; const f = path.join(dir, "integration.key");
  if (!existsSync(f)) { mkdirSync(dir, { recursive: true }); writeFileSync(f, randomBytes(32).toString("hex"), { mode: 0o600 }); }
  return createHash("sha256").update(readFileSync(f, "utf8")).digest();
}
export function encryptJson(v: unknown, env?: NodeJS.ProcessEnv): string {
  const iv = randomBytes(12); const c = createCipheriv("aes-256-gcm", key(env), iv); const ct = Buffer.concat([c.update(JSON.stringify(v), "utf8"), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString("base64")).join(".");
}
export function decryptJson<T>(s: string, env?: NodeJS.ProcessEnv): T {
  const [iv, tag, ct] = s.split(".").map((x) => Buffer.from(x, "base64")); const d = createDecipheriv("aes-256-gcm", key(env), iv); d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(ct), d.final()]).toString("utf8")) as T;
}
