import type { Metadata } from "next";
import { eq, sql } from "drizzle-orm";
import { researchFindings } from "@/db/schema";
import { getContext } from "@/server/db/context";
import { listSources } from "@/server/research/sources";
import { getResearchSettings } from "@/server/research/settings";
import { SourceLibrary } from "@/components/research/studio";
import { ageDays } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Source library" };

export default async function SourcesPage() {
  const c = await getContext(); const [rows, settings] = await Promise.all([listSources(c, { limit: 300 }), getResearchSettings(c)]);
  const counts = await c.db.select({ id: researchFindings.sourceId, n: sql<number>`count(*)::int` }).from(researchFindings).where(eq(researchFindings.workspaceId, c.ws)).groupBy(researchFindings.sourceId);
  const m = new Map(counts.map((x) => [x.id, x.n]));
  return <SourceLibrary sources={rows.map(({ s, companyName }) => ({ id: s.id, url: s.url, title: s.title, category: s.category, companyId: s.companyId, companyName, fetchedAt: s.fetchedAt, contentHash: s.contentHash, textChars: s.textChars, excluded: s.excluded, firstParty: s.firstParty, userSupplied: s.userSupplied, origin: s.origin, injectionSuspected: s.injectionSuspected, stale: ageDays(s.fetchedAt) > settings.freshnessDays.company, findings: m.get(s.id) ?? 0 }))} />;
}
