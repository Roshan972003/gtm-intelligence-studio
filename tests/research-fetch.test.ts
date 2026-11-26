import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_FETCH_LIMITS, Fetcher, Limiter, fixtureDeps, nodeTransport, type FetchDeps, type RawResponse, type Transport } from "@/server/research/safe-fetch";
import { parseRobots, robotsAllows } from "@/lib/research/robots";

const html = (s = "<html><title>t</title><body>hello</body></html>"): RawResponse => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: Buffer.from(s) });
const redirect = (to: string, status = 302): RawResponse => ({ status, headers: { location: to }, body: Buffer.alloc(0) });
type Route = (url: URL, call: number) => RawResponse | Promise<RawResponse>;

function make(route: Route, o: { resolve?: (h: string, n: number) => string[]; limits?: Partial<typeof DEFAULT_FETCH_LIMITS>; robots?: boolean } = {}) {
  const calls: string[] = []; const resolved: string[] = []; let n = 0; let t = 0; const sleeps: number[] = [];
  const transport: Transport = async ({ url, address }) => { calls.push(url.toString() + " @" + address); return route(url, ++n); };
  const deps: FetchDeps = { transport, resolve: async (h) => { resolved.push(h); return (o.resolve ?? (() => ["93.184.216.34"]))(h, resolved.length); }, sleep: async (ms) => { sleeps.push(ms); t += ms; }, now: () => t };
  const f = new Fetcher({ userAgent: "TestBot/1.0", limits: { ...DEFAULT_FETCH_LIMITS, ...o.limits }, respectRobots: o.robots ?? false, deps });
  return { f, calls, resolved, sleeps };
}

describe("SSRF protection", () => {
  it.each(["http://localhost/", "http://127.0.0.1/", "http://169.254.169.254/latest/meta-data", "http://[::1]/", "file:///etc/passwd", "http://user:pw@example.com/", "https://example.com:8443/"])("refuses %s without touching the network", async (u) => {
    const { f, calls, resolved } = make(() => html());
    const r = await f.fetch(u);
    expect(r).toMatchObject({ ok: false, reason: "blocked_url" }); expect(calls).toHaveLength(0); expect(resolved).toHaveLength(0);
  });
  it("refuses hostnames that RESOLVE to private addresses (DNS-based SSRF)", async () => {
    for (const ip of ["127.0.0.1", "10.0.0.7", "169.254.169.254", "::1", "fd00::1"]) {
      const { f, calls } = make(() => html(), { resolve: () => [ip] });
      expect(await f.fetch("https://evil.example.com/")).toMatchObject({ ok: false, reason: "blocked_ip" }); expect(calls).toHaveLength(0);
    }
  });
  it("refuses mixed public/private DNS answers (rebinding signature)", async () => {
    const { f, calls } = make(() => html(), { resolve: () => ["93.184.216.34", "10.0.0.1"] });
    expect(await f.fetch("https://evil.example.com/")).toMatchObject({ ok: false, reason: "blocked_ip" }); expect(calls).toHaveLength(0);
  });
  it("connects to the validated address it pinned, never re-resolving inside the request", async () => {
    const { f, calls, resolved } = make(() => html());
    await f.fetch("https://example.com/"); expect(calls[0]).toMatch(/@93\.184\.216\.34$/); expect(resolved).toEqual(["example.com"]);
  });
  it("DNS rebinding across hops: a later hop whose name now resolves privately is refused", async () => {
    const { f, calls } = make((u) => (u.hostname === "a.example.com" ? redirect("https://b.example.com/x") : html()), { resolve: (h) => (h === "b.example.com" ? ["127.0.0.1"] : ["93.184.216.34"]) });
    const r = await f.fetch("https://a.example.com/"); expect(r).toMatchObject({ ok: false, reason: "blocked_ip" }); expect(calls).toHaveLength(1);
  });
  it("unresolvable hosts fail gracefully", async () => {
    const deps: FetchDeps = { transport: async () => html(), resolve: async () => { throw new Error("ENOTFOUND"); }, sleep: async () => {}, now: () => 0 };
    const f = new Fetcher({ userAgent: "x", limits: DEFAULT_FETCH_LIMITS, respectRobots: false, deps });
    expect(await f.fetch("https://nope.example.com/")).toMatchObject({ ok: false, reason: "dns" });
  });
});

describe("redirects", () => {
  it("follows safe redirects and records the chain", async () => {
    const { f } = make((u) => (u.pathname === "/a" ? redirect("/b") : u.pathname === "/b" ? redirect("https://www.example.com/c", 301) : html()));
    const r = await f.fetch("https://example.com/a"); expect(r).toMatchObject({ ok: true, finalUrl: "https://www.example.com/c" }); if (r.ok) expect(r.redirects).toHaveLength(2);
  });
  it.each(["http://127.0.0.1/admin", "http://169.254.169.254/", "file:///etc/passwd", "http://localhost:8080/", "ftp://example.com/", "gopher://x/"])("blocks a redirect to %s", async (target) => {
    const { f, calls } = make((u) => (u.pathname === "/" ? redirect(target) : html()));
    expect(await f.fetch("https://example.com/")).toMatchObject({ ok: false, reason: "redirect_blocked" }); expect(calls).toHaveLength(1);
  });
  it("enforces the redirect limit and detects loops", async () => {
    const { f } = make((u) => redirect(`https://example.com/${u.pathname.length}`), { limits: { maxRedirects: 3 } });
    expect(await f.fetch("https://example.com/")).toMatchObject({ ok: false, reason: "redirect_limit" });
    const loop = make(() => redirect("https://example.com/"));
    expect(await loop.f.fetch("https://example.com/")).toMatchObject({ ok: false, reason: "redirect_limit" }); expect(loop.calls.length).toBeLessThanOrEqual(DEFAULT_FETCH_LIMITS.maxRedirects + 1);
  });
});

describe("response handling", () => {
  it("rejects non-HTML content types and oversized bodies, maps HTTP errors", async () => {
    expect(await make(() => ({ status: 200, headers: { "content-type": "application/pdf" }, body: Buffer.from("x") })).f.fetch("https://example.com/")).toMatchObject({ ok: false, reason: "bad_content_type" });
    expect(await make(() => ({ status: 200, headers: { "content-type": "application/javascript" }, body: Buffer.from("x") })).f.fetch("https://example.com/a.js")).toMatchObject({ ok: false, reason: "bad_content_type" });
    expect(await make(() => ({ ...html(), truncatedReason: "raw_limit" })).f.fetch("https://example.com/")).toMatchObject({ ok: false, reason: "too_large" });
    expect(await make(() => ({ ...html(), truncatedReason: "decoded_limit" })).f.fetch("https://example.com/")).toMatchObject({ ok: false, reason: "too_large", message: expect.stringMatching(/Decompressed/) });
    expect(await make(() => ({ status: 404, headers: {}, body: Buffer.from("") })).f.fetch("https://example.com/")).toMatchObject({ ok: false, reason: "http_error", status: 404 });
    expect(await make(() => ({ status: 403, headers: {}, body: Buffer.from("captcha") })).f.fetch("https://example.com/")).toMatchObject({ ok: false, reason: "http_error", status: 403 });
  });
  it("maps transport timeouts/network errors; never throws", async () => {
    const t = make(() => { throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }); }); expect(await t.f.fetch("https://example.com/")).toMatchObject({ ok: false, reason: "timeout" });
    const n = make(() => { throw new Error("ECONNRESET"); }); expect(await n.f.fetch("https://example.com/")).toMatchObject({ ok: false, reason: "network" });
  });
  it("returns canonical URL and a stable content hash; identical content hashes equal", async () => {
    const { f } = make(() => html("<p>same</p>"));
    const a = await f.fetch("https://www.Example.com/About/?utm_source=x#frag"); const b = await f.fetch("https://example.com/About");
    if (!a.ok || !b.ok) throw new Error(); expect(a.canonicalUrl).toBe(b.canonicalUrl); expect(a.hash).toBe(b.hash);
  });
  it("honours cancellation", async () => {
    const ac = new AbortController(); ac.abort();
    expect(await make(() => html()).f.fetch("https://example.com/", { signal: ac.signal })).toMatchObject({ ok: false, reason: "cancelled" });
  });
});

describe("robots.txt", () => {
  const robots = (body: string, status = 200) => (u: URL) => (u.pathname === "/robots.txt" ? { status, headers: { "content-type": "text/plain" }, body: Buffer.from(body) } : html());
  it("parses groups, wildcards, longest-match and Allow overrides", () => {
    const r = parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/public\nDisallow: /*.pdf$\nCrawl-delay: 2\n\nUser-agent: GTMStudioResearchBot\nDisallow: /secret", "GTMStudioResearchBot/1.0");
    expect(robotsAllows(r, "/secret/x")).toBe(false); expect(robotsAllows(r, "/private")).toBe(true); // specific group replaces *
    const g = parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/public\nDisallow: /*.pdf$\nCrawl-delay: 2", "OtherBot");
    expect(robotsAllows(g, "/private/x")).toBe(false); expect(robotsAllows(g, "/private/public/x")).toBe(true); expect(robotsAllows(g, "/a.pdf")).toBe(false); expect(robotsAllows(g, "/a.pdf?x")).toBe(true); expect(g.crawlDelay).toBe(2);
  });
  it("blocks disallowed paths without fetching them; allows others", async () => {
    const t = make(robots("User-agent: *\nDisallow: /admin"), { robots: true });
    expect(await t.f.fetch("https://example.com/admin/x")).toMatchObject({ ok: false, reason: "robots" });
    expect(await t.f.fetch("https://example.com/about")).toMatchObject({ ok: true });
    expect(t.calls.filter((c) => c.includes("/admin"))).toHaveLength(0);
    expect(t.calls.filter((c) => c.includes("/robots.txt"))).toHaveLength(1); // cached
  });
  it("missing robots.txt allows; server error or timeout denies; disallow-all denies", async () => {
    expect(await make(robots("", 404), { robots: true }).f.fetch("https://example.com/x")).toMatchObject({ ok: true });
    expect(await make(robots("x", 503), { robots: true }).f.fetch("https://example.com/x")).toMatchObject({ ok: false, reason: "robots" });
    expect(await make(robots("User-agent: *\nDisallow: /"), { robots: true }).f.fetch("https://example.com/x")).toMatchObject({ ok: false, reason: "robots" });
    expect(await make(() => { throw new Error("boom"); }, { robots: true }).f.fetch("https://example.com/x")).toMatchObject({ ok: false });
  });
  it("applies Crawl-delay (capped) via the limiter", async () => {
    const t = make(robots("User-agent: *\nCrawl-delay: 3"), { robots: true, limits: { perDomainMinIntervalMs: 0 } });
    await t.f.fetch("https://example.com/a"); await t.f.fetch("https://example.com/b");
    expect(Math.max(0, ...t.sleeps)).toBeGreaterThanOrEqual(3000);
    const capped = make(robots("User-agent: *\nCrawl-delay: 999"), { robots: true, limits: { perDomainMinIntervalMs: 0, maxCrawlDelayMs: 1000 } });
    await capped.f.fetch("https://example.com/a"); await capped.f.fetch("https://example.com/b"); expect(Math.max(0, ...capped.sleeps)).toBeLessThanOrEqual(1000);
  });
});

describe("rate and concurrency limits", () => {
  it("never exceeds per-domain and global concurrency", async () => {
    let active = 0; let maxActive = 0; const perDomain: Record<string, number> = {}; const maxPer: Record<string, number> = {};
    const deps = { sleep: async () => {}, now: () => 0 };
    const lim = new Limiter({ perDomainConcurrency: 2, perDomainMinIntervalMs: 0, globalConcurrency: 3 }, deps);
    const job = async (d: string) => { const rel = await lim.acquire(d); active++; perDomain[d] = (perDomain[d] ?? 0) + 1; maxActive = Math.max(maxActive, active); maxPer[d] = Math.max(maxPer[d] ?? 0, perDomain[d]); await new Promise((r) => setTimeout(r, 5)); active--; perDomain[d]--; rel(); };
    await Promise.all([...Array(8)].map(() => job("a.com")).concat([...Array(4)].map(() => job("b.com"))));
    expect(maxPer["a.com"]).toBeLessThanOrEqual(2); expect(maxActive).toBeLessThanOrEqual(3);
  });
  it("spaces requests to the same domain by the minimum interval", async () => {
    const t = make(() => html(), { limits: { perDomainMinIntervalMs: 700 } });
    await t.f.fetch("https://example.com/a"); await t.f.fetch("https://example.com/b"); expect(t.sleeps.some((s) => s >= 600)).toBe(true);
  });
});

describe("fixture transport (tests/offline only)", () => {
  let dir: string;
  beforeAll(async () => { dir = await mkdtemp(path.join(tmpdir(), "fx-")); await mkdir(path.join(dir, "site.test")); await writeFile(path.join(dir, "site.test", "index.html"), "<p>home</p>"); await writeFile(path.join(dir, "secret.txt"), "TOPSECRET"); await mkdir(path.join(dir, "down.test")); await writeFile(path.join(dir, "down.test", "__status__"), "503"); });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });
  const mk = () => new Fetcher({ userAgent: "x", limits: DEFAULT_FETCH_LIMITS, respectRobots: true, deps: fixtureDeps(dir) });
  it("serves fixtures through the same policy; blocks traversal; forced statuses", async () => {
    const f = mk();
    expect(await f.fetch("https://site.test/")).toMatchObject({ ok: true, body: "<p>home</p>" });
    expect(await f.fetch("https://site.test/missing")).toMatchObject({ ok: false, status: 404 });
    const t = await f.fetch("https://site.test/..%2f..%2fsecret.txt"); expect(t.ok).toBe(false);
    expect(await f.fetch("http://localhost/")).toMatchObject({ ok: false, reason: "blocked_url" });
    expect(await mk().fetch("https://down.test/")).toMatchObject({ ok: false });
  });
});

describe("node transport (real sockets on loopback – transport layer only)", () => {
  let server: http.Server; let port: number;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/big") { res.writeHead(200, { "content-type": "text/html" }); res.end("a".repeat(300_000)); }
      else if (req.url === "/declared") { res.writeHead(200, { "content-type": "text/html", "content-length": "99999999" }); res.end("x"); }
      else if (req.url === "/bomb") { const z = zlib.gzipSync(Buffer.alloc(8_000_000, 97)); res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }); res.end(z); }
      else if (req.url === "/gz") { res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }); res.end(zlib.gzipSync("<p>zipped ok</p>")); }
      else if (req.url === "/slow") { setTimeout(() => { res.writeHead(200); res.end("late"); }, 1500); }
      else if (req.url === "/redir") { res.writeHead(302, { location: "http://127.0.0.1/" }); res.end(); }
      else { res.writeHead(200, { "content-type": "text/html" }); res.end("<p>ok</p>"); }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  const get = (p: string, o: Partial<{ maxBytes: number; maxDecodedBytes: number; timeoutMs: number }> = {}) => nodeTransport({ url: new URL(`http://example.test:${port}${p}`), address: "127.0.0.1", family: 4, userAgent: "T", timeoutMs: o.timeoutMs ?? 2000, maxBytes: o.maxBytes ?? 100_000, maxDecodedBytes: o.maxDecodedBytes ?? 200_000 });
  it("connects to the pinned address regardless of the URL hostname", async () => { const r = await get("/"); expect(r.status).toBe(200); expect(r.body.toString()).toBe("<p>ok</p>"); });
  it("enforces raw size, declared length and DECOMPRESSED size limits", async () => {
    expect((await get("/big")).truncatedReason).toBe("raw_limit");
    expect((await get("/declared")).truncatedReason).toBe("raw_limit");
    const bomb = await get("/bomb", { maxBytes: 1_000_000, maxDecodedBytes: 200_000 }); expect(bomb.truncatedReason).toBe("decoded_limit"); expect(bomb.body.length).toBeLessThanOrEqual(400_000);
    expect((await get("/gz")).body.toString()).toBe("<p>zipped ok</p>");
  });
  it("times out slow servers and does not follow redirects itself", async () => {
    await expect(get("/slow", { timeoutMs: 200 })).rejects.toMatchObject({ code: "ETIMEDOUT" });
    const r = await get("/redir"); expect(r.status).toBe(302); expect(r.body.length).toBe(0);
  });
});
