export const SOURCE_CATEGORIES = ["homepage", "about", "product", "blog", "case_study", "press", "careers", "docs", "pricing", "contact", "user_url", "pasted_company", "pasted_prospect", "other"] as const;
export type SourceCategory = (typeof SOURCE_CATEGORIES)[number];

const RULES: [SourceCategory, RegExp][] = [
  ["careers", /\/(careers?|jobs?|join(-us)?|work-with-us|hiring|open-positions?)(\/|$)/i],
  ["press", /\/(press|newsroom|news|media|announcements?|press-releases?|in-the-news)(\/|$)/i],
  ["case_study", /\/(case-stud(y|ies)|customers?|success-stor(y|ies)|stories|testimonials?)(\/|$)/i],
  ["blog", /\/(blog|insights?|articles?|resources?|stories|journal|updates)(\/|$)/i],
  ["docs", /\/(docs?|documentation|help|support|developers?|api|guides?|knowledge-base)(\/|$)/i],
  ["pricing", /\/(pricing|plans)(\/|$)/i],
  ["about", /\/(about(-us)?|company|who-we-are|our-story|team|leadership|mission)(\/|$)/i],
  ["product", /\/(products?|solutions?|platform|features?|services?|offerings?|what-we-do|use-cases?|industries)(\/|$)/i],
  ["contact", /\/(contact|get-in-touch)(\/|$)/i],
];
export function categorizeUrl(url: string): SourceCategory {
  let p = "/"; try { p = new URL(url).pathname; } catch { /* keep */ }
  if (p === "/" || p === "") return "homepage";
  for (const [c, re] of RULES) if (re.test(p.endsWith("/") ? p : `${p}/`)) return c;
  return "other";
}
/** Link text can hint at the category when the path is opaque (e.g. /p/123). */
export function categorizeLink(url: string, text: string): SourceCategory {
  const byPath = categorizeUrl(url); if (byPath !== "other" && byPath !== "homepage") return byPath;
  const t = text.toLowerCase();
  if (/^(about|about us|company|our story|team|leadership)\b/.test(t)) return "about";
  if (/^(products?|solutions?|platform|features?|services|what we do)\b/.test(t)) return "product";
  if (/^(blog|insights|articles|resources|news)\b/.test(t)) return t.startsWith("news") ? "press" : "blog";
  if (/^(press|newsroom|media)\b/.test(t)) return "press";
  if (/^(customers?|case stud|success stor)/.test(t)) return "case_study";
  if (/^(careers?|jobs|join us|we'?re hiring)\b/.test(t)) return "careers";
  if (/^(docs|documentation|developers|help|support)\b/.test(t)) return "docs";
  return byPath;
}
export const CATEGORY_LABELS: Record<SourceCategory, string> = { homepage: "Homepage", about: "About", product: "Product", blog: "Blog", case_study: "Case study", press: "Press", careers: "Careers", docs: "Docs", pricing: "Pricing", contact: "Contact", user_url: "User URL", pasted_company: "Pasted (company)", pasted_prospect: "Pasted (prospect)", other: "Other" };

/** Rough credibility prior per category (heuristic, shown to the user as such). First-party pages describe what the company says about itself. */
export const CATEGORY_CREDIBILITY: Record<SourceCategory, number> = { about: 0.8, product: 0.75, press: 0.8, case_study: 0.65, docs: 0.8, careers: 0.7, blog: 0.6, pricing: 0.75, homepage: 0.7, contact: 0.6, user_url: 0.5, pasted_company: 0.4, pasted_prospect: 0.4, other: 0.5 };
