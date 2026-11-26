/**
 * Pure SSRF primitives (no I/O). Everything that decides "may we connect here?" lives here so it can be exhaustively unit-tested.
 * Policy: http/https only, default ports only, no credentials, public unicast destinations only.
 */
import { isIP } from "node:net";

export type UrlVerdict = { ok: true; url: URL; canonical: string; host: string } | { ok: false; reason: "invalid_url" | "scheme" | "credentials" | "port" | "blocked_host"; message: string };

const BLOCKED_HOSTNAMES = new Set(["localhost", "metadata", "metadata.google.internal", "instance-data", "kubernetes.default", "host.docker.internal"]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".intranet", ".lan", ".home", ".corp", ".private", ".arpa"];
const TRACKING = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|ref_src$|igshid$|_hs)/i;

function v4ToInt(ip: string): number | null {
  const p = ip.split(".");
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null;
  return ((Number(p[0]) << 24) >>> 0) + (Number(p[1]) << 16) + (Number(p[2]) << 8) + Number(p[3]);
}
const inV4 = (n: number, base: string, bits: number) => { const b = v4ToInt(base)!; const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0; return ((n & mask) >>> 0) === ((b & mask) >>> 0); };
const V4_BLOCKS: [string, number][] = [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]];

/** Expand any IPv6 text form to 8 16-bit groups (supports ::, embedded IPv4, zone ids). */
export function parseV6(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0];
  if (isIP(s) !== 6) return null;
  const m = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (m) { const n = v4ToInt(m[1]); if (n === null) return null; s = s.slice(0, -m[1].length) + ((n >>> 16) & 0xffff).toString(16) + ":" + (n & 0xffff).toString(16); }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : []; const t = tail !== undefined ? (tail ? tail.split(":") : []) : [];
  const fill = tail !== undefined ? 8 - h.length - t.length : 0;
  const groups = [...h, ...Array(Math.max(fill, 0)).fill("0"), ...t].map((g) => parseInt(g || "0", 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}
const embeddedV4 = (g: number[]) => `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;

/** true = NOT a public unicast address (must never be connected to). Unparseable input is blocked. */
export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip.split("%")[0]);
  if (v === 4) { const n = v4ToInt(ip); return n === null || V4_BLOCKS.some(([b, bits]) => inV4(n, b, bits)); }
  if (v === 6) {
    const g = parseV6(ip); if (!g) return true;
    if (g.every((x) => x === 0) || (g.slice(0, 7).every((x) => x === 0) && g[7] === 1)) return true;                 // :: and ::1
    if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00) return true;       // ULA, link-local, multicast
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return isBlockedIp(embeddedV4(g));                  // ::ffff:a.b.c.d
    if (g.slice(0, 6).every((x) => x === 0)) return true;                                                           // IPv4-compatible ::a.b.c.d
    if (g[0] === 0x64 && g[1] === 0xff9b) return isBlockedIp(embeddedV4(g));                                        // NAT64
    if (g[0] === 0x2002) return isBlockedIp(`${g[1] >> 8}.${g[1] & 255}.${g[2] >> 8}.${g[2] & 255}`);               // 6to4
    if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) return true;                                            // documentation, Teredo
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;                                     // discard-only
    return false;
  }
  return true;
}

/** Decimal/octal/hex IPv4 forms ("2130706433", "0x7f.1") are normalised by WHATWG URL; we additionally reject numeric-only hosts. */
export function validateUrl(input: string, opts: { allowedPorts?: number[] } = {}): UrlVerdict {
  const raw = (input ?? "").trim();
  if (!raw || raw.length > 2048 || /[\s\u0000-\u001f]/.test(raw)) return { ok: false, reason: "invalid_url", message: "Not a valid URL" };
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return { ok: false, reason: "invalid_url", message: "Not a valid URL" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, reason: "scheme", message: "Only http and https are allowed" };
  if (u.username || u.password) return { ok: false, reason: "credentials", message: "URLs with embedded credentials are not allowed" };
  const port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
  if (!(opts.allowedPorts ?? [80, 443]).includes(port)) return { ok: false, reason: "port", message: `Port ${port} is not allowed` };
  const host = u.hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  const ipv = isIP(host);
  if (ipv) { if (isBlockedIp(host)) return { ok: false, reason: "blocked_host", message: "Private or reserved IP addresses are not allowed" }; }
  else {
    if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) return { ok: false, reason: "blocked_host", message: "Internal hostnames are not allowed" };
    if (!host.includes(".") || /^[0-9.]+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return { ok: false, reason: "blocked_host", message: "Hostname is not a public domain name" };
  }
  return { ok: true, url: u, canonical: canonicalizeUrl(u), host };
}

/** Canonical form for de-duplication: lowercase host (no www), default port dropped, no fragment, tracking params removed, sorted query, no trailing slash. */
export function canonicalizeUrl(u: URL | string): string {
  const x = new URL(typeof u === "string" ? u : u.toString());
  x.hash = ""; x.username = ""; x.password = "";
  const host = x.hostname.toLowerCase().replace(/^www\./, "");
  const params = [...x.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  const qs = new URLSearchParams(params).toString();
  const path = x.pathname.replace(/\/{2,}/g, "/").replace(/\/$/, "") || "";
  return `${x.protocol === "http:" ? "https:" : x.protocol}//${host}${path}${qs ? `?${qs}` : ""}`;
}
export const registrableLike = (host: string) => host.replace(/^www\./, "").split(".").slice(-2).join(".");
/** same site = same host (ignoring www) – deliberately strict; subdomains need to be added explicitly by the user */
export const sameSite = (a: string, b: string) => a.replace(/^www\./, "").toLowerCase() === b.replace(/^www\./, "").toLowerCase();
