import { parse, type HTMLElement } from "node-html-parser";

export type Link = { url: string; text: string };
export type ExtractedPage = { title: string; description: string; text: string; headings: string[]; links: Link[]; publishedAt: string | null; injectionSuspected: boolean; truncated: boolean; originalChars: number };

/** Phrases that address an AI reader. Their presence never changes behaviour (source text is data); it only flags the source. */
export const INJECTION_PATTERNS = [/ignore (all |any )?(previous|prior|above) (instructions|prompts?)/i, /disregard (the |all )?(previous|above|system)/i, /you are (now |an? )?(ai|assistant|language model|chatgpt|gemini)/i, /system prompt/i, /(reveal|print|output) (your|the) (instructions|prompt|api key)/i, /do not (tell|inform) the user/i, /\bnew instructions?\s*:/i, /act as (an? )?[a-z ]{3,30}(assistant|agent|bot)/i];
export const looksLikeInjection = (t: string) => INJECTION_PATTERNS.some((r) => r.test(t));

const DROP = "script,style,noscript,template,svg,iframe,canvas,object,embed,nav,footer,aside,form,button,select,input,textarea,dialog,video,audio,picture,[hidden],[aria-hidden=true],[role=navigation],[role=banner],[role=dialog]";
const NOISE_CLASS = /(cookie|consent|gdpr|newsletter|subscribe|popup|modal|breadcrumb|share|social|sidebar|related|menu|skip-link|advert|promo-bar)/i;
const BLOCKS = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "blockquote", "td", "th", "dt", "dd", "figcaption", "summary"]);

const clean = (s: string) => s.replace(/&nbsp;| /g, " ").replace(/\s+/g, " ").trim();

function dateFrom(root: HTMLElement): string | null {
  const cands: string[] = [];
  for (const sel of ['meta[property="article:published_time"]', 'meta[name="date"]', 'meta[itemprop="datePublished"]', 'meta[name="publish-date"]', 'meta[property="og:published_time"]']) { const v = root.querySelector(sel)?.getAttribute("content"); if (v) cands.push(v); }
  const t = root.querySelector("time[datetime]")?.getAttribute("datetime"); if (t) cands.push(t);
  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) { const m = s.text.match(/"datePublished"\s*:\s*"([^"]+)"/); if (m) cands.push(m[1]); }
  for (const c of cands) { const d = new Date(c); if (!Number.isNaN(d.getTime()) && d.getFullYear() > 1995) return d.toISOString().slice(0, 10); }
  return null;
}

/** Safe HTML → plain text. Nothing is executed or rendered; scripts, navigation, forms and consent clutter are dropped. */
export function extractPage(html: string, baseUrl: string, o: { maxChars?: number; maxLinks?: number } = {}): ExtractedPage {
  const maxChars = o.maxChars ?? 15_000;
  const root = parse(html.slice(0, 3_000_000), { blockTextElements: { script: false, style: false, noscript: false, pre: true } });
  const publishedAt = dateFrom(root);
  const title = clean(root.querySelector("title")?.text ?? root.querySelector("h1")?.text ?? "").slice(0, 200);
  const description = clean(root.querySelector('meta[name="description"]')?.getAttribute("content") ?? root.querySelector('meta[property="og:description"]')?.getAttribute("content") ?? "").slice(0, 400);

  const links: Link[] = []; const seen = new Set<string>();
  for (const a of root.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href") ?? ""; if (/^(mailto:|tel:|javascript:|#|data:)/i.test(href)) continue;
    try { const u = new URL(href, baseUrl); if (!/^https?:$/.test(u.protocol)) continue; u.hash = ""; const k = u.toString(); if (seen.has(k)) continue; seen.add(k); links.push({ url: k, text: clean(a.text).slice(0, 80) }); } catch { /* skip */ }
    if (links.length >= (o.maxLinks ?? 300)) break;
  }

  for (const el of root.querySelectorAll(DROP)) el.remove();
  for (const el of root.querySelectorAll("[class],[id]")) { if (NOISE_CLASS.test(`${el.getAttribute("class") ?? ""} ${el.getAttribute("id") ?? ""}`)) el.remove(); }
  const scope = root.querySelector("main") ?? root.querySelector("article") ?? root.querySelector("body") ?? root;

  const blocks: { tag: string; text: string }[] = []; const dedupe = new Set<string>();
  const walk = (el: HTMLElement) => {
    for (const child of el.childNodes) {
      const e = child as HTMLElement;
      if (!e.tagName) continue;
      const tag = e.tagName.toLowerCase();
      if (BLOCKS.has(tag)) { const text = clean(e.text); if (text.length >= 3 && !dedupe.has(text)) { dedupe.add(text); blocks.push({ tag, text }); } }
      else walk(e);
    }
  };
  walk(scope);
  const headings = blocks.filter((b) => /^h[1-6]$/.test(b.tag)).map((b) => b.text.slice(0, 160)).slice(0, 40);
  const full = blocks.map((b) => b.text).join("\n");
  let text = full; let truncated = false;
  if (full.length > maxChars) {
    // selective compression: keep every heading, then fill with the start of each paragraph in document order
    truncated = true; const out: string[] = []; let used = 0; const per = 400;
    for (const b of blocks) { const t = /^h[1-6]$/.test(b.tag) ? b.text : b.text.slice(0, per); if (used + t.length + 1 > maxChars) break; out.push(t); used += t.length + 1; }
    text = out.join("\n");
  }
  return { title, description, text, headings, links, publishedAt, injectionSuspected: looksLikeInjection(full), truncated, originalChars: full.length };
}
