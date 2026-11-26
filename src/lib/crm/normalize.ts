/** Pure identity & input normalisation. Nothing here infers identity from ambiguous data. */

const EMAIL_RE = /^[a-z0-9._%+'-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.in", "outlook.com", "hotmail.com", "live.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "mail.com", "zoho.com", "yandex.com", "rediffmail.com"]);
const SHARED_LOCAL = new Set(["info", "contact", "hello", "hi", "sales", "support", "admin", "team", "marketing", "office", "enquiries", "inquiries", "careers", "jobs", "press", "media", "billing", "help", "mail", "service", "accounts", "hr", "partnerships", "founders", "noreply", "no-reply"]);
const LEGAL_SUFFIX = /\b(incorporated|inc|llc|ltd|limited|pvt|private|corp|corporation|gmbh|co|company|plc|sa|ag|llp|pte|bv|oy|ab)\b\.?/g;

export function normalizeEmail(input: string | null | undefined): string | null {
  const e = (input ?? "").trim().toLowerCase();
  return e.length <= 320 && EMAIL_RE.test(e) ? e : null;
}
export const emailDomain = (email: string) => email.slice(email.lastIndexOf("@") + 1);
export const isFreeMail = (domain: string) => FREE_MAIL.has(domain.toLowerCase());
/** role/shared inboxes (info@…, sales@…) are not definitive identities for a person */
export const isSharedInbox = (email: string) => SHARED_LOCAL.has(email.slice(0, email.lastIndexOf("@")).toLowerCase().split("+")[0]);

const DOMAIN_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Hostnames we refuse to store as company websites (also the first SSRF guard for Phase 3 fetching). */
function isPrivateHost(h: string) {
  return h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":");
}

/** Accepts "https://www.Acme.com/about?x=1", "acme.com", "www.acme.com". Returns the registrable-looking host without www, or null. */
export function normalizeDomain(input: string | null | undefined): string | null {
  let s = (input ?? "").trim().toLowerCase();
  if (!s || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!["http:", "https:"].includes(u.protocol)) return null;
    const host = u.hostname.replace(/^www\./, "");
    if (isPrivateHost(host) || !DOMAIN_RE.test(host)) return null;
    return host;
  } catch { return null; }
}

/** Canonical https website URL (origin + path, no tracking query/hash, no trailing slash) and its domain. */
export function canonicalWebsite(input: string | null | undefined): { website: string; domain: string } | null {
  const domain = normalizeDomain(input);
  if (!domain) return null;
  let s = (input ?? "").trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  const u = new URL(s);
  const path = u.pathname.replace(/\/+$/, "");
  return { website: `https://${domain}${path}`, domain };
}

/** Any http(s) URL to a public host. Used for source/post links. */
export function normalizeUrl(input: string | null | undefined): string | null {
  const s = (input ?? "").trim();
  if (!s || s.length > 2000 || /\s/.test(s)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) return null;
    const host = u.hostname.toLowerCase();
    if (isPrivateHost(host) || !DOMAIN_RE.test(host.replace(/^www\./, ""))) return null;
    u.hash = "";
    return u.toString().replace(/\/$/, "");
  } catch { return null; }
}

export function canonicalLinkedIn(input: string | null | undefined, kind: "person" | "company"): string | null {
  const s = (input ?? "").trim();
  if (!s) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    const host = u.hostname.toLowerCase().replace(/^[a-z]{2,3}\./, "").replace(/^www\./, "");
    if (host !== "linkedin.com") return null;
    const m = u.pathname.match(kind === "person" ? /^\/in\/([^/]+)/i : /^\/company\/([^/]+)/i);
    if (!m) return null;
    const slug = decodeURIComponent(m[1]).toLowerCase();
    return /^[\p{L}\p{N}%._-]{2,100}$/u.test(slug) ? `https://www.linkedin.com/${kind === "person" ? "in" : "company"}/${slug}` : null;
  } catch { return null; }
}

export function normalizeName(name: string | null | undefined): string {
  return (name ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}
export function normalizeCompanyName(name: string | null | undefined): string {
  return normalizeName(name).replace(LEGAL_SUFFIX, " ").replace(/\s+/g, " ").trim();
}

/** Only used when the user supplies ONE name string. Never derived from an email address. */
export function splitName(full: string): { firstName: string | null; lastName: string | null; displayName: string } {
  const d = full.trim().replace(/\s+/g, " ");
  const parts = d.split(" ");
  return { firstName: parts[0] || null, lastName: parts.length > 1 ? parts.slice(1).join(" ") : null, displayName: d };
}
export const buildDisplayName = (first?: string | null, last?: string | null) => [first, last].filter(Boolean).join(" ").trim() || null;

export function normalizeTags(input: string[] | string | null | undefined): string[] {
  const list = Array.isArray(input) ? input : (input ?? "").split(/[,;|\n]/);
  const seen = new Set<string>(); const out: string[] = [];
  for (const raw of list) {
    const t = raw.trim().replace(/\s+/g, " ").slice(0, 40);
    if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
    if (out.length >= 50) break;
  }
  return out;
}

/** Dice coefficient on character bigrams – a *similarity signal*, never an identity. */
export function similarity(a: string, b: string): number {
  const x = normalizeName(a), y = normalizeName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const grams = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); } return m; };
  const gx = grams(x), gy = grams(y); let inter = 0;
  for (const [g, n] of gx) inter += Math.min(n, gy.get(g) ?? 0);
  return (2 * inter) / (Math.max(x.length - 1, 0) + Math.max(y.length - 1, 0) || 1);
}
