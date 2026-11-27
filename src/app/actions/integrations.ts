"use server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { prospects } from "@/db/schema";
import { guard, wrap, type R } from "./wrap";
import { estimateReveal, revealSelected, searchPeople, testApollo } from "@/server/integrations/apollo";
import { disconnectGmail, draftSendState, gmailStatus, isDryRun, reconcileSends, sendViaGmail, syncReplies } from "@/server/integrations/gmail";
import { getDraft, getVersion, hashContent } from "@/server/outreach/drafts";
import { addContacts, previewSearch, searchContacts, testHunter } from "@/server/integrations/hunter";
import { addCompanies, findCompanies, testSearch } from "@/server/integrations/serper";
import { openTrackingState, setOpenTracking } from "@/server/integrations/tracking";
import { getProviderStatus, testProviderConnection } from "@/server/ai/provider";

export type { R };
const Id = z.string().uuid();

export const integrationStatusAction = async () => wrap(async (c) => ({ apollo: await testApollo().then((r) => ({ configured: r.configured })), gmail: await gmailStatus(c), gemini: await getProviderStatus(c) }));
export const testApolloAction = async () => wrap(async () => testApollo());
export const testGeminiAction = async () => wrap(async (c) => testProviderConnection(c));
export const disconnectGmailAction = async () => wrap(async (c) => { await disconnectGmail(c); return null; });

const Search = z.object({ companyId: Id.optional(), domain: z.string().max(200).optional(), titles: z.array(z.string().max(80)).max(10).optional(), seniorities: z.array(z.string().max(20)).max(11).optional(), department: z.string().max(80).optional(), page: z.number().int().min(1).max(50).optional() });
export const searchPeopleAction = async (input: unknown) => wrap(async (c) => searchPeople(c, guard(Search, input)));
export const estimateRevealAction = async (apolloIds: unknown) => wrap(async (c) => estimateReveal(c, guard(z.array(z.string().max(60)).min(1).max(25), apolloIds)));
export const revealAction = async (input: unknown) => wrap(async (c) => revealSelected(c, guard(z.object({ apolloIds: z.array(z.string().max(60)).min(1).max(25), companyId: Id.nullish(), confirmMaxCredits: z.number().int().min(0).max(25) }), input)));

/** Everything the "Send via Gmail" dialog shows – the exact recipient, text and hash the user is confirming. */
export const gmailSendInfoAction = async (draftId: unknown) => wrap(async (c) => {
  const d = await getDraft(c, guard(Id, draftId)); const v = await getVersion(c, d.currentVersionId!); const [p] = await c.db.select().from(prospects).where(and(eq(prospects.workspaceId, c.ws), eq(prospects.id, d.prospectId)));
  const st = await gmailStatus(c); const last = await draftSendState(c, d.id);
  return { to: p?.emailNormalized ?? null, subject: v.subject, body: v.body, hash: hashContent(v.subject, v.body), dryRun: isDryRun(), connected: st.connected, account: st.account, lastStatus: last?.status ?? null, tracking: (await openTrackingState(c)).active };
});
export const sendGmailAction = async (draftId: unknown, input: unknown) => wrap(async (c) => { const i = guard(z.object({ confirmHash: z.string().length(64), confirmed: z.literal(true) }), input); return sendViaGmail(c, { draftId: guard(Id, draftId), ...i }); });
export const checkSendStatusAction = async (draftId: unknown) => wrap(async (c) => reconcileSends(c, guard(Id, draftId)));
export const syncRepliesAction = async () => wrap(async (c) => syncReplies(c));

export const setOpenTrackingAction = async (enabled: unknown) => wrap(async (c) => { await setOpenTracking(c, guard(z.boolean(), enabled)); return null; });

export const testHunterAction = async () => wrap(async () => testHunter());
const Hs = z.object({ companyId: Id.optional(), domain: z.string().max(200).optional(), department: z.string().max(30).optional(), seniority: z.string().max(20).optional(), refresh: z.boolean().optional() });
export const previewContactSearchAction = async (input: unknown) => wrap(async (c) => previewSearch(c, guard(Hs, input)));
export const searchContactsAction = async (input: unknown) => wrap(async (c) => searchContacts(c, guard(Hs, input)));
export const addContactsAction = async (input: unknown) => wrap(async (c) => addContacts(c, guard(z.object({ domain: z.string().max(200), emails: z.array(z.string().max(320)).min(1).max(25), companyId: Id.nullish(), department: z.string().max(30).optional(), seniority: z.string().max(20).optional() }), input)));
export const findCompaniesAction = async (input: unknown) => wrap(async (c) => findCompanies(c, guard(z.object({ query: z.string().max(200), country: z.string().max(2).optional(), page: z.number().int().min(1).max(5).optional(), refresh: z.boolean().optional() }), input)));
export const addCompaniesAction = async (input: unknown) => wrap(async (c) => addCompanies(c, guard(z.array(z.object({ domain: z.string().max(200), name: z.string().min(1).max(200) })).min(1).max(20), input)));
export const testSearchAction = async () => wrap(async () => testSearch());
