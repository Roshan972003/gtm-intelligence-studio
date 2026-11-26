import { createHash } from "node:crypto";
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { companies, researchSources } from "@/db/schema";
import type { Ctx } from "../db/context";
import type { Q } from "../db/client";
import { DomainError } from "../services/errors";
import { logEvent } from "../services/activity";
import { extractPage, looksLikeInjection } from "@/lib/research/html";
import { categorizeUrl, type SourceCategory } from "@/lib/research/categories";
import { sameSite, validateUrl } from "@/lib/research/url";
import type { FetchResult } from "./safe-fetch";

export type SourceRow = typeof researchSources.$inferSelect;
const own = (c: Ctx, id: string) => and(eq(researchSources.workspaceId, c.ws), eq(researchSources.id, id));

export async function companyRow(c: Ctx, companyId: string, q: Q = c.db) {
  const [co] = await q.select().from(companies).where(and(eq(companies.workspaceId, c.ws), eq(companies.id, companyId)));
  if (!co) throw new DomainError("not_found", "Company not found");
  return co;
}

/**
 * Store a retrieved page. Identical content (same canonical URL + hash) is de-duplicated and only its retrieval time is refreshed; changed content
 * becomes a NEW version (older versions stay, marked not current) so historical evidence keeps pointing at the text it was extracted from.
 */
export async function storeFetched(c: Ctx, companyId: string, r: Extract<FetchResult, { ok: true }>, o: { category?: SourceCategory; maxChars: number; origin?: "fetched" | "user_url" }): Promise<{ source: SourceRow; page: ReturnType<typeof extractPage>; reused: boolean }> {
  const co = await companyRow(c, companyId);
  const page = extractPage(r.body, r.finalUrl, { maxChars: o.maxChars });
  const host = new URL(r.finalUrl).hostname.toLowerCase();
  const firstParty = !!co.domain && sameSite(host, co.domain);
  const textHash = createHash("sha256").update(page.text).digest("hex");
  return c.db.transaction(async (tx) => {
    const prior = await tx.select().from(researchSources).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.companyId, companyId), eq(researchSources.canonicalUrl, r.canonicalUrl))).orderBy(desc(researchSources.fetchedAt));
    const same = prior.find((p) => p.contentHash === textHash);
    if (same) { const [u] = await tx.update(researchSources).set({ fetchedAt: new Date(), isCurrent: true, links: same.links && (same.links as unknown[]).length ? same.links : page.links.filter((l) => { try { return sameSite(new URL(l.url).hostname, host); } catch { return false; } }).slice(0, 150), updatedAt: new Date() }).where(eq(researchSources.id, same.id)).returning(); return { source: u, page, reused: true }; }
    const latest = prior[0];
    if (prior.length) await tx.update(researchSources).set({ isCurrent: false }).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.companyId, companyId), eq(researchSources.canonicalUrl, r.canonicalUrl)));
    const [row] = await tx.insert(researchSources).values({
      workspaceId: c.ws, companyId, url: r.finalUrl, canonicalUrl: r.canonicalUrl, domain: host.replace(/^www\./, ""), title: page.title || null, category: o.category ?? categorizeUrl(r.finalUrl), status: "ok", httpStatus: r.status, contentType: r.contentType,
      contentHash: textHash, links: page.links.filter((l) => { try { return sameSite(new URL(l.url).hostname, host); } catch { return false; } }).slice(0, 150), text: page.text, textChars: page.text.length, truncated: page.truncated, publishedAt: page.publishedAt, origin: o.origin ?? "fetched", firstParty, userSupplied: o.origin === "user_url" && !firstParty ? true : false, injectionSuspected: page.injectionSuspected,
      isCurrent: true, excluded: latest?.excluded ?? false, excludedAt: latest?.excludedAt ?? null, excludedBy: latest?.excludedBy ?? null, excludeReason: latest?.excludeReason ?? null, supersedesId: latest?.id ?? null,
    }).returning();
    return { source: row, page, reused: false };
  });
}

/** Text the user pasted (bio, company copy, LinkedIn text they copied themselves). Stored verbatim as a user-supplied source – never auto-verified. */
export async function addPastedSource(c: Ctx, companyId: string, o: { text: string; kind: "company" | "prospect"; title?: string }, q?: Q): Promise<SourceRow> {
  const text = o.text.trim().slice(0, 60_000);
  if (text.length < 20) throw new DomainError("validation", "Paste at least a sentence or two.");
  const hash = createHash("sha256").update(text).digest("hex");
  const run = async (tx: Q) => {
    await companyRow(c, companyId, tx);
    const canonical = `paste:${o.kind}:${hash.slice(0, 24)}`;
    const [ex] = await tx.select().from(researchSources).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.companyId, companyId), eq(researchSources.canonicalUrl, canonical)));
    if (ex) return ex;
    const [row] = await tx.insert(researchSources).values({ workspaceId: c.ws, companyId, url: canonical, canonicalUrl: canonical, domain: "pasted", title: (o.title ?? (o.kind === "prospect" ? "Pasted professional information" : "Pasted company information")).slice(0, 200), category: o.kind === "prospect" ? "pasted_prospect" : "pasted_company", status: "ok", contentHash: hash, text, textChars: text.length, origin: "pasted", firstParty: false, userSupplied: true, injectionSuspected: looksLikeInjection(text) }).returning();
    await logEvent(tx, c, { entityType: "company", entityId: companyId, companyId, type: "source.added", summary: "Pasted evidence added as a user-supplied source", origin: "smart_paste", meta: { kind: o.kind, chars: text.length } });
    return row;
  };
  return q ? run(q) : c.db.transaction((tx) => run(tx));
}

export async function addUrlSource(c: Ctx, companyId: string, url: string, fetcher: { fetch: (u: string) => Promise<FetchResult> }, maxChars: number) {
  const v = validateUrl(url); if (!v.ok) throw new DomainError("validation", v.message);
  const r = await fetcher.fetch(v.url.toString());
  if (!r.ok) throw new DomainError("validation", `Could not retrieve that page (${r.reason}: ${r.message}).`);
  const s = await storeFetched(c, companyId, r, { origin: "user_url", category: "user_url", maxChars });
  await logEvent(c.db, c, { entityType: "company", entityId: companyId, companyId, type: "source.added", summary: "Source URL added manually", meta: { category: s.source.category } });
  return s.source;
}

export async function getSource(c: Ctx, id: string): Promise<SourceRow> {
  const [r] = await c.db.select().from(researchSources).where(own(c, id)); if (!r) throw new DomainError("not_found", "Source not found"); return r;
}
export async function sourceVersions(c: Ctx, id: string) {
  const s = await getSource(c, id);
  return c.db.select({ id: researchSources.id, contentHash: researchSources.contentHash, fetchedAt: researchSources.fetchedAt, isCurrent: researchSources.isCurrent, textChars: researchSources.textChars }).from(researchSources).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.companyId, s.companyId), eq(researchSources.canonicalUrl, s.canonicalUrl))).orderBy(desc(researchSources.fetchedAt));
}

export async function listSources(c: Ctx, o: { companyId?: string; q?: string; excluded?: boolean; currentOnly?: boolean; limit?: number } = {}) {
  const like = o.q ? `%${o.q.replace(/[%_\\]/g, "\\$&")}%` : null;
  return c.db.select({ s: researchSources, companyName: companies.name }).from(researchSources).innerJoin(companies, eq(companies.id, researchSources.companyId))
    .where(and(eq(researchSources.workspaceId, c.ws), o.companyId ? eq(researchSources.companyId, o.companyId) : undefined, o.currentOnly === false ? undefined : eq(researchSources.isCurrent, true), o.excluded === undefined ? undefined : eq(researchSources.excluded, o.excluded), like ? or(ilike(researchSources.url, like), ilike(researchSources.title, like), ilike(companies.name, like)) : undefined))
    .orderBy(desc(researchSources.fetchedAt)).limit(o.limit ?? 200);
}

/** Exclusion applies to the whole URL (all versions); history is kept in activity events and on the row. */
export async function setSourceExcluded(c: Ctx, id: string, excluded: boolean, reason?: string) {
  const s = await getSource(c, id);
  if (excluded && (reason ?? "").trim().length < 3) throw new DomainError("validation", "Say why this source should be excluded (at least 3 characters).");
  await c.db.transaction(async (tx) => {
    await tx.update(researchSources).set({ excluded, excludedAt: excluded ? new Date() : null, excludedBy: excluded ? c.actor : null, excludeReason: excluded ? reason!.trim().slice(0, 300) : null, updatedAt: new Date() }).where(and(eq(researchSources.workspaceId, c.ws), eq(researchSources.companyId, s.companyId), eq(researchSources.canonicalUrl, s.canonicalUrl)));
    await logEvent(tx, c, { entityType: "company", entityId: s.companyId, companyId: s.companyId, type: excluded ? "source.excluded" : "source.included", summary: excluded ? "Source excluded from future personalisation" : "Source included again", meta: { sourceId: id, reasonLength: reason?.length ?? 0 } });
  });
}
