import { categorizeLink, type SourceCategory } from "./categories";
import { sameSite, canonicalizeUrl } from "./url";
import type { Link } from "./html";
import type { Area } from "./schemas";

export type ResearchMode = "quick" | "deep" | "custom" | "refresh";
export type Budget = { maxPages: number; maxFetchAttempts: number; maxRedirects: number; maxAiCalls: number; maxCharsPerSource: number };
export type PlanInput = {
  mode: ResearchMode;
  company: { name: string; domain: string | null; website: string | null };
  prospect?: { name: string | null; hasNotes: boolean } | null;
  existingSources: { id: string; canonicalUrl: string; category: string; fetchedAt: Date | null; status: string; excluded: boolean }[];
  existingFreshness: Partial<Record<Area, { count: number; newestAt: Date | null }>>;
  freshnessDays: { company: number; marketing: number; signals: number; prospect: number };
  userUrls: string[]; pastedSources: number; customTopics: string[]; refreshAreas?: Area[];
  budget: Budget; instructions: { published: boolean; researchSpecific: boolean; discoveryObjectives: boolean; campaignObjectives: number };
  now: Date;
};
export type PlanStep = { kind: "fetch" | "reuse" | "discover"; url?: string; category: SourceCategory; sourceId?: string; reason: string };
export type Plan = {
  known: string[]; unknown: string[]; wantedCategories: SourceCategory[]; areasToResearch: Area[]; steps: PlanStep[]; reuseSourceIds: string[];
  justified: boolean; reasons: string[]; estimate: { maxPages: number; maxFetchAttempts: number; aiCalls: number; note: string }; general: boolean;
};

const TOPICS: [RegExp, SourceCategory[]][] = [
  [/stack|martech|technology|tools|crm|automation platform/i, ["product", "docs", "careers", "blog"]], [/campaign/i, ["blog", "press", "case_study"]],
  [/acquisition|growth/i, ["case_study", "blog", "product"]], [/leader|cmo|head of marketing|team/i, ["about", "careers", "press"]], [/\bai\b|artificial|machine learning|llm/i, ["blog", "product", "press", "careers"]],
  [/content/i, ["blog", "press"]], [/demand|lead gen/i, ["blog", "case_study", "product"]], [/operations|ops\b|workflow/i, ["careers", "blog", "docs"]],
];
export function wantedForMode(mode: ResearchMode, topics: string[], areas?: Area[]): SourceCategory[] {
  const set = new Set<SourceCategory>(["about", "product"]);
  if (mode === "deep") ["blog", "case_study", "press", "careers", "docs"].forEach((c) => set.add(c as SourceCategory));
  if (mode === "custom") { const t = topics.join(" "); let any = false; for (const [re, cats] of TOPICS) if (re.test(t)) { any = true; cats.forEach((c) => set.add(c)); } if (!any) ["blog", "press"].forEach((c) => set.add(c as SourceCategory)); }
  if (mode === "refresh") { if (areas?.includes("signal")) ["press", "blog"].forEach((c) => set.add(c as SourceCategory)); if (areas?.includes("marketing")) ["blog", "careers", "case_study"].forEach((c) => set.add(c as SourceCategory)); }
  return [...set];
}
const PRIORITY: SourceCategory[] = ["about", "product", "press", "blog", "case_study", "careers", "docs", "pricing", "homepage", "other"];
const AREA_DAYS = (a: Area, f: PlanInput["freshnessDays"]) => (a === "company" ? f.company : a === "marketing" ? f.marketing : a === "signal" ? f.signals : f.prospect);

export function homepageUrl(company: PlanInput["company"]): string | null { const base = company.website ?? (company.domain ? `https://${company.domain}` : null); return base ? base.replace(/\/+$/, "") + "/" : null; }

/** Deterministic planning – no LLM. Decides what is known, what is missing, which pages are worth fetching and what can be reused. */
export function planResearch(i: PlanInput): Plan {
  const known: string[] = []; const unknown: string[] = []; const reasons: string[] = [];
  const areas: Area[] = i.mode === "refresh" && i.refreshAreas?.length ? i.refreshAreas : i.mode === "quick" ? ["company"] : i.mode === "custom" ? ["company", "marketing", "signal"] : ["company", "marketing", "signal"];
  const stale: Area[] = [];
  for (const a of areas) {
    const f = i.existingFreshness[a];
    if (!f || f.count === 0) { unknown.push(`${a} intelligence: nothing researched yet`); stale.push(a); }
    else if (!f.newestAt || (i.now.getTime() - f.newestAt.getTime()) / 86400000 > AREA_DAYS(a, i.freshnessDays)) { known.push(`${a} intelligence: ${f.count} finding(s), stale`); stale.push(a); }
    else known.push(`${a} intelligence: ${f.count} fresh finding(s)`);
  }
  const home = homepageUrl(i.company);
  const toResearch = i.mode === "refresh" ? areas : i.mode === "custom" ? areas : stale;
  const wanted = wantedForMode(i.mode, i.customTopics, i.mode === "refresh" ? areas : undefined);
  const usable = i.existingSources.filter((s) => !s.excluded && s.status === "ok");
  const fresh = (s: { fetchedAt: Date | null; category: string }) => !!s.fetchedAt && (i.now.getTime() - s.fetchedAt.getTime()) / 86400000 <= (s.category === "press" || s.category === "blog" ? i.freshnessDays.signals : i.freshnessDays.company);
  const steps: PlanStep[] = []; const reuse: string[] = [];
  const have = new Map(usable.map((s) => [s.canonicalUrl, s] as const));

  if (!home && !i.userUrls.length && !i.pastedSources) { reasons.push("No website, URL or pasted evidence is available. Add a company website or paste notes."); }
  const addFetchOrReuse = (url: string, category: SourceCategory, why: string) => {
    let canon = ""; try { canon = canonicalizeUrl(url); } catch { return; }
    const ex = have.get(canon);
    if (ex && fresh(ex) && i.mode !== "refresh") { steps.push({ kind: "reuse", url, category, sourceId: ex.id, reason: `${why} – reusing stored copy` }); reuse.push(ex.id); }
    else steps.push({ kind: "fetch", url, category, reason: ex ? `${why} – stored copy is stale` : why });
  };
  if (home) addFetchOrReuse(home, "homepage", "company homepage (also the source of first-party navigation links)");
  for (const u of i.userUrls) addFetchOrReuse(u, "user_url", "URL you supplied");
  if (home) steps.push({ kind: "discover", category: "about", reason: `follow first-party navigation to: ${wanted.join(", ")}` });

  const needFetch = steps.some((s) => s.kind === "fetch" || s.kind === "discover");
  // page types we have no fresh first-party copy of (a deeper run than the previous one has something new to collect even if areas look fresh)
  const missingCategories = wanted.filter((cat) => !usable.some((u) => u.category === cat && fresh(u)));
  if (missingCategories.length && i.mode !== "refresh") unknown.push(`page types not collected yet: ${missingCategories.join(", ")}`);
  const nothingNew = i.mode !== "refresh" && stale.length === 0 && missingCategories.length === 0 && i.mode !== "custom";
  const justified = (!nothingNew || i.userUrls.length > 0) && (needFetch || i.pastedSources > 0 || toResearch.length > 0) && !!(home || i.userUrls.length || i.pastedSources);
  if (nothingNew && !i.userUrls.length) reasons.push("Existing research is still fresh for every requested area – reusing it. Use Refresh to re-collect.");
  const general = !i.instructions.discoveryObjectives && i.instructions.campaignObjectives === 0;
  if (general) reasons.push("No discovery objectives are configured, so research covers general professional and marketing context only.");
  if (i.prospect && !i.prospect.name) reasons.push("No confirmed prospect name: research stays at company level (no individual claims).");
  const pages = Math.min(i.budget.maxPages, steps.filter((s) => s.kind !== "reuse").length - (home ? 0 : 0) + wanted.length);
  return {
    known, unknown, wantedCategories: wanted, areasToResearch: toResearch, steps, reuseSourceIds: reuse, justified, reasons, general,
    estimate: { maxPages: Math.min(i.budget.maxPages, Math.max(pages, 1)), maxFetchAttempts: i.budget.maxFetchAttempts, aiCalls: justified ? Math.min(i.budget.maxAiCalls, 2) : 0, note: "Upper bounds, not a prediction. Token usage and any cost depend on the provider and page content; a still-valid identical request is served from cache with no external calls." },
  };
}

/** Pick first-party links worth fetching after the homepage, within the remaining page budget. */
export function pickLinks(links: Link[], o: { siteHost: string; wanted: SourceCategory[]; remaining: number; exclude: Set<string> }): { url: string; category: SourceCategory; text: string }[] {
  const out: { url: string; category: SourceCategory; text: string; score: number }[] = []; const seen = new Set<string>(o.exclude);
  for (const l of links) {
    let u: URL; try { u = new URL(l.url); } catch { continue; }
    if (!sameSite(u.hostname, o.siteHost) || /\.(pdf|jpe?g|png|gif|svg|webp|zip|mp4|mp3|css|js|xml|ico|docx?|xlsx?)$/i.test(u.pathname)) continue;
    const category = categorizeLink(l.url, l.text); if (!o.wanted.includes(category)) continue;
    const canon = canonicalizeUrl(u); if (seen.has(canon)) continue; seen.add(canon);
    const depth = u.pathname.split("/").filter(Boolean).length;
    out.push({ url: u.toString(), category, text: l.text, score: (PRIORITY.length - PRIORITY.indexOf(category)) * 10 - depth * 3 - (u.search ? 5 : 0) });
  }
  // best per category first (diversity), then the rest by score
  out.sort((a, b) => b.score - a.score); const picked: typeof out = []; const cats = new Set<string>();
  for (const x of out) { if (!cats.has(x.category) && picked.length < o.remaining) { cats.add(x.category); picked.push(x); } }
  for (const x of out) { if (picked.length >= o.remaining) break; if (!picked.includes(x)) picked.push(x); }
  return picked.slice(0, o.remaining).map(({ url, category, text }) => ({ url, category, text }));
}
