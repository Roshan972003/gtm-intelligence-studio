import { validateUrl } from "./url";

/** Optional discovery of public sources. Architecture only in Phase 3: no adapter is wired into research runs yet. */
export type SearchResult = { url: string; title: string; snippet: string };
export interface SearchProvider { readonly id: string; search(query: string, o?: { count?: number; signal?: AbortSignal }): Promise<SearchResult[]> }
export const nullSearchProvider: SearchProvider = { id: "none", search: async () => [] };

/** Brave Search API adapter (a legitimate search API with a documented terms of use). Needs BRAVE_SEARCH_API_KEY. Results are untrusted: URLs pass the same validation as any other. */
export function braveSearchProvider(apiKey: string, fetchImpl: typeof fetch = fetch): SearchProvider {
  return {
    id: "brave",
    async search(query, o = {}) {
      const u = new URL("https://api.search.brave.com/res/v1/web/search"); u.searchParams.set("q", query.slice(0, 300)); u.searchParams.set("count", String(Math.min(o.count ?? 5, 10)));
      const res = await fetchImpl(u, { headers: { "x-subscription-token": apiKey, accept: "application/json" }, signal: o.signal });
      if (!res.ok) throw new Error(`Search provider error (${res.status})`);
      const j = (await res.json()) as { web?: { results?: { url?: string; title?: string; description?: string }[] } };
      return (j.web?.results ?? []).flatMap((r) => { const v = r.url ? validateUrl(r.url) : null; return v?.ok ? [{ url: v.url.toString(), title: String(r.title ?? "").slice(0, 200), snippet: String(r.description ?? "").slice(0, 400) }] : []; }).slice(0, 10);
    },
  };
}
