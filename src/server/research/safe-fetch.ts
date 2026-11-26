import dns from "node:dns/promises";
import https from "node:https";
import http from "node:http";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { isBlockedIp, validateUrl, canonicalizeUrl } from "@/lib/research/url";
import { parseRobots, robotsAllows, type RobotsRules } from "@/lib/research/robots";

export type FetchLimits = {
  maxRedirects: number; maxBytes: number; maxDecodedBytes: number; timeoutMs: number;
  perDomainConcurrency: number; perDomainMinIntervalMs: number; globalConcurrency: number; maxCrawlDelayMs: number;
};
export const DEFAULT_FETCH_LIMITS: FetchLimits = { maxRedirects: 5, maxBytes: 2_000_000, maxDecodedBytes: 5_000_000, timeoutMs: 10_000, perDomainConcurrency: 2, perDomainMinIntervalMs: 500, globalConcurrency: 4, maxCrawlDelayMs: 5_000 };
export const ALLOWED_CONTENT_TYPES = ["text/html", "application/xhtml+xml", "text/plain"];

export type RawResponse = { status: number; headers: Record<string, string>; body: Buffer; truncatedReason?: "raw_limit" | "decoded_limit" };
/** One HTTP request to an ALREADY-VALIDATED, pinned address. No redirects, no policy – that all lives in `safeFetch`. */
export type Transport = (req: { url: URL; address: string; family: 4 | 6; userAgent: string; timeoutMs: number; maxBytes: number; maxDecodedBytes: number; signal?: AbortSignal }) => Promise<RawResponse>;
export type Resolver = (host: string) => Promise<string[]>;
export type Sleep = (ms: number) => Promise<void>;
export type FetchDeps = { resolve: Resolver; transport: Transport; sleep: Sleep; now: () => number };

export type FetchFailure = "blocked_url" | "blocked_ip" | "dns" | "robots" | "redirect_limit" | "redirect_blocked" | "too_large" | "bad_content_type" | "timeout" | "http_error" | "network" | "cancelled";
export type FetchResult =
  | { ok: true; finalUrl: string; canonicalUrl: string; status: number; contentType: string; body: string; bytes: number; hash: string; redirects: string[]; fetchedAt: Date }
  | { ok: false; reason: FetchFailure; message: string; status?: number; redirects: string[] };

/* ---------------- real transport: connects to the pinned IP only (defeats DNS rebinding) ---------------- */
export const nodeTransport: Transport = (r) => new Promise((resolve, reject) => {
  const mod = r.url.protocol === "https:" ? https : http;
  const req = mod.request({
    protocol: r.url.protocol, hostname: r.url.hostname, port: r.url.port || undefined, path: r.url.pathname + r.url.search, method: "GET", servername: r.url.hostname,
    headers: { "user-agent": r.userAgent, accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1", "accept-encoding": "gzip, deflate, br", "accept-language": "en", connection: "close" },
    // pin: ignore any further DNS and connect to the address we validated
    lookup: ((_h: string, o: { all?: boolean }, cb: (e: Error | null, a: unknown, f?: number) => void) => (o?.all ? cb(null, [{ address: r.address, family: r.family }]) : cb(null, r.address, r.family))) as never,
    timeout: r.timeoutMs, signal: r.signal,
  }, (res) => {
    const headers = Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(", ") : String(v ?? "")]));
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400) { res.resume(); resolve({ status, headers, body: Buffer.alloc(0) }); return; }
    const declared = Number(headers["content-length"]); if (Number.isFinite(declared) && declared > r.maxBytes) { res.destroy(); resolve({ status, headers, body: Buffer.alloc(0), truncatedReason: "raw_limit" }); return; }
    const enc = (headers["content-encoding"] ?? "").toLowerCase();
    const decoder = enc.includes("br") ? zlib.createBrotliDecompress({ maxOutputLength: r.maxDecodedBytes } as never) : enc.includes("gzip") ? zlib.createGunzip({ maxOutputLength: r.maxDecodedBytes } as never) : enc.includes("deflate") ? zlib.createInflate({ maxOutputLength: r.maxDecodedBytes } as never) : null;
    const chunks: Buffer[] = []; let raw = 0; let decoded = 0; let done = false;
    const finish = (reason?: RawResponse["truncatedReason"]) => { if (done) return; done = true; res.destroy(); decoder?.destroy(); resolve({ status, headers, body: Buffer.concat(chunks), truncatedReason: reason }); };
    res.on("data", (c: Buffer) => { raw += c.length; if (raw > r.maxBytes) finish("raw_limit"); else if (decoder) decoder.write(c); else { decoded += c.length; chunks.push(c); if (decoded > r.maxDecodedBytes) finish("decoded_limit"); } });
    if (decoder) { decoder.on("data", (c: Buffer) => { decoded += c.length; if (decoded > r.maxDecodedBytes) finish("decoded_limit"); else chunks.push(c); }); decoder.on("end", () => finish()); decoder.on("error", () => finish("decoded_limit")); res.on("end", () => decoder.end()); }
    else res.on("end", () => finish());
    res.on("error", (e) => { if (!done) { done = true; reject(e); } });
  });
  req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
  req.on("error", reject);
  req.end();
});

export const dnsResolver: Resolver = async (host) => (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address);
export const realDeps = (): FetchDeps => ({ resolve: dnsResolver, transport: nodeTransport, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now() });

/* ---------------- fixture mode (tests / offline demos only; never in production) ---------------- */
/** GTM_RESEARCH_FIXTURES=<dir>: `<dir>/<host>/<path or index>.html`; `<dir>/<host>/__status__` forces a status for the host. All URL/robots/size policy still runs. */
export function fixtureDeps(dir: string): FetchDeps {
  return {
    resolve: async () => ["93.184.216.34"],
    sleep: async () => {},
    now: () => Date.now(),
    transport: async ({ url }) => {
      const host = url.hostname.replace(/^www\./, ""); const p = url.pathname.replace(/\/$/, "") || "/index";
      const base = path.resolve(dir, host);
      try { const forced = await readFile(path.join(base, "__status__"), "utf8"); const s = Number(forced.trim()); if (s >= 400) return { status: s, headers: { "content-type": "text/plain" }, body: Buffer.from("error") }; } catch { /* none */ }
      const candidates = p === "/robots.txt" ? ["robots.txt"] : [`${p.replace(/^\//, "")}.html`, `${p.replace(/^\//, "")}/index.html`];
      for (const c of candidates) {
        const file = path.resolve(base, c); if (!file.startsWith(base + path.sep)) continue;
        try { const body = await readFile(file); return { status: 200, headers: { "content-type": c.endsWith(".txt") ? "text/plain" : "text/html; charset=utf-8" }, body }; } catch { /* next */ }
      }
      return { status: 404, headers: { "content-type": "text/plain" }, body: Buffer.from("not found") };
    },
  };
}
export function defaultDeps(env = process.env): FetchDeps {
  if (env.GTM_RESEARCH_FIXTURES && env.GTM_DEPLOYMENT !== "production") return fixtureDeps(env.GTM_RESEARCH_FIXTURES);
  return realDeps();
}

/* ---------------- limiter ---------------- */
export class Limiter {
  private globalActive = 0; private perDomain = new Map<string, { active: number; last: number }>(); private waiters: (() => void)[] = [];
  constructor(private lim: Pick<FetchLimits, "perDomainConcurrency" | "perDomainMinIntervalMs" | "globalConcurrency">, private deps: Pick<FetchDeps, "sleep" | "now">) {}
  async acquire(domain: string, extraDelayMs = 0): Promise<() => void> {
    for (;;) {
      const d = this.perDomain.get(domain) ?? { active: 0, last: 0 };
      if (this.globalActive < this.lim.globalConcurrency && d.active < this.lim.perDomainConcurrency) {
        const wait = Math.max(0, d.last + Math.max(this.lim.perDomainMinIntervalMs, extraDelayMs) - this.deps.now());
        d.active++; d.last = this.deps.now() + wait; this.globalActive++; this.perDomain.set(domain, d);
        if (wait) await this.deps.sleep(wait);
        let released = false;
        return () => { if (released) return; released = true; d.active--; this.globalActive--; const w = this.waiters.shift(); w?.(); };
      }
      await new Promise<void>((r) => this.waiters.push(r));
    }
  }
  stats() { return { global: this.globalActive, domains: Object.fromEntries([...this.perDomain].map(([k, v]) => [k, v.active])) }; }
}

/* ---------------- safe fetcher ---------------- */
export type FetcherOptions = { userAgent: string; limits: FetchLimits; respectRobots: boolean; deps: FetchDeps };
export class Fetcher {
  private robots = new Map<string, { rules: RobotsRules | "deny"; at: number }>();
  private limiter: Limiter;
  constructor(public opts: FetcherOptions) { this.limiter = new Limiter(opts.limits, opts.deps); }
  limiterStats() { return this.limiter.stats(); }

  /** Resolve + validate every address; returns one validated public address to pin. */
  private async pin(host: string): Promise<{ address: string; family: 4 | 6 } | { err: FetchResult & { ok: false } }> {
    let addrs: string[];
    try { addrs = await this.opts.deps.resolve(host); } catch { return { err: { ok: false, reason: "dns", message: "Could not resolve host", redirects: [] } }; }
    if (!addrs.length) return { err: { ok: false, reason: "dns", message: "No addresses for host", redirects: [] } };
    // ALL answers must be public: a mixed public/private answer is a rebinding signature
    if (addrs.some(isBlockedIp)) return { err: { ok: false, reason: "blocked_ip", message: "Host resolves to a private or reserved address", redirects: [] } };
    return { address: addrs[0], family: addrs[0].includes(":") ? 6 : 4 };
  }

  private async rawGet(url: URL, signal?: AbortSignal): Promise<{ raw: RawResponse } | { err: FetchResult & { ok: false } }> {
    const p = await this.pin(url.hostname); if ("err" in p) return p;
    try { return { raw: await this.opts.deps.transport({ url, address: p.address, family: p.family, userAgent: this.opts.userAgent, timeoutMs: this.opts.limits.timeoutMs, maxBytes: this.opts.limits.maxBytes, maxDecodedBytes: this.opts.limits.maxDecodedBytes, signal }) }; }
    catch (e) {
      if (signal?.aborted) return { err: { ok: false, reason: "cancelled", message: "Cancelled", redirects: [] } };
      const code = (e as { code?: string })?.code;
      return { err: { ok: false, reason: code === "ETIMEDOUT" || /timeout/i.test(String((e as Error)?.message)) ? "timeout" : "network", message: code === "ETIMEDOUT" ? "Request timed out" : "Network error", redirects: [] } };
    }
  }

  private async robotsFor(url: URL, signal?: AbortSignal): Promise<RobotsRules | "deny"> {
    const key = url.origin; const hit = this.robots.get(key);
    if (hit && this.opts.deps.now() - hit.at < 3_600_000) return hit.rules;
    const ru = new URL("/robots.txt", url.origin);
    let rules: RobotsRules | "deny" = { allow: [], disallow: [], crawlDelay: null };
    const release = await this.limiter.acquire(ru.hostname);
    try {
      const r = await this.rawGet(ru, signal);
      if ("raw" in r) {
        if (r.raw.status >= 500) rules = "deny";                       // server error ⇒ be conservative (RFC 9309)
        else if (r.raw.status === 200 && !r.raw.truncatedReason) rules = parseRobots(r.raw.body.toString("utf8", 0, 500_000), this.opts.userAgent);
      } else if (r.err.reason === "timeout" || r.err.reason === "network") rules = "deny";
    } finally { release(); }
    this.robots.set(key, { rules, at: this.opts.deps.now() });
    return rules;
  }

  async fetch(input: string, o: { signal?: AbortSignal; respectRobots?: boolean } = {}): Promise<FetchResult> {
    const redirects: string[] = []; const L = this.opts.limits;
    const fail = (reason: FetchFailure, message: string, status?: number): FetchResult => ({ ok: false, reason, message, status, redirects });
    let current = input;
    for (let hop = 0; hop <= L.maxRedirects; hop++) {
      if (o.signal?.aborted) return fail("cancelled", "Cancelled");
      const v = validateUrl(current);
      if (!v.ok) return fail(hop === 0 ? "blocked_url" : "redirect_blocked", v.message);   // every hop is re-validated
      const url = v.url;
      let extra = 0;
      if (o.respectRobots ?? this.opts.respectRobots) {
        const rules = await this.robotsFor(url, o.signal);
        if (rules === "deny" || !robotsAllows(rules, url.pathname + url.search)) return fail("robots", "Disallowed by robots.txt");
        if (rules.crawlDelay) extra = Math.min(rules.crawlDelay * 1000, L.maxCrawlDelayMs);
      }
      const release = await this.limiter.acquire(url.hostname.replace(/^www\./, ""), extra);
      let res: Awaited<ReturnType<Fetcher["rawGet"]>>;
      try { res = await this.rawGet(url, o.signal); } finally { release(); }
      if ("err" in res) return { ...res.err, redirects };
      const { status, headers, body, truncatedReason } = res.raw;
      if (status >= 300 && status < 400 && headers.location) {
        let next: URL; try { next = new URL(headers.location, url); } catch { return fail("redirect_blocked", "Invalid redirect target"); }
        redirects.push(next.toString()); current = next.toString();
        if (hop === L.maxRedirects) return fail("redirect_limit", `More than ${L.maxRedirects} redirects`);
        continue;
      }
      if (truncatedReason) return fail("too_large", truncatedReason === "decoded_limit" ? "Decompressed response exceeds the size limit" : "Response exceeds the size limit", status);
      if (status >= 400) return fail("http_error", `HTTP ${status}`, status);
      if (status < 200) return fail("http_error", `HTTP ${status}`, status);
      const ct = (headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
      if (!ALLOWED_CONTENT_TYPES.includes(ct)) return fail("bad_content_type", `Unsupported content type "${ct || "unknown"}"`, status);
      const text = body.toString("utf8");
      return { ok: true, finalUrl: url.toString(), canonicalUrl: canonicalizeUrl(url), status, contentType: ct, body: text, bytes: body.length, hash: createHash("sha256").update(text).digest("hex"), redirects, fetchedAt: new Date() };
    }
    return fail("redirect_limit", `More than ${L.maxRedirects} redirects`);
  }
}

let shared: Fetcher | undefined;
export function getFetcher(overrides: Partial<FetchLimits> = {}, userAgent = process.env.RESEARCH_USER_AGENT ?? "GTMStudioResearchBot/1.0 (+customer-discovery; respects robots.txt)"): Fetcher {
  if (!shared) shared = new Fetcher({ userAgent, limits: { ...DEFAULT_FETCH_LIMITS, ...overrides }, respectRobots: true, deps: defaultDeps() });
  return shared;
}
export const setFetcherForTests = (f: Fetcher | undefined) => { shared = f; };
