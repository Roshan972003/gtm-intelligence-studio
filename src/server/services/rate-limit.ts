import { DomainError } from "./errors";

/** In-process sliding window. Good enough for the single-process Phase 2 server; replace with a shared store (Upstash/Redis) in Phase 9. */
const hits = new Map<string, number[]>();
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()) {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) throw new DomainError("rate_limited", `Too many requests. Try again in ${Math.ceil((windowMs - (now - recent[0])) / 1000)}s.`);
  recent.push(now); hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
}
export const resetRateLimits = () => hits.clear();
