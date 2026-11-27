import { alignment, normalizeForMatch } from "@/lib/research/verify";
import type { AllowedEvidence } from "./eligibility";
import type { ClaimType, DraftClaim } from "./schemas";

/**
 * Deterministic draft analysis. AI output is UNTRUSTED: everything here runs on the final text and can only make a draft stricter.
 * Output: claim/sentence-level evidence mapping, hard failures (block approval), soft warnings, the company-name substitution test and stats.
 */
export type Issue = { id: string; severity: "hard" | "soft" | "info"; message: string; fix?: string; sentence?: string };
export type MappingStatus = "supported" | "needs_review" | "unsupported" | "not_applicable";
export type ClaimMapping = { sentence: string; type: ClaimType | "question" | "greeting" | "closing"; evidenceRefs: string[]; evidenceIds: string[]; status: MappingStatus; reviewer: "not_required" | "pending"; alignment: number | null; tiers: string[]; limitations: string[]; confidence: string | null };

export type SenderView = { name: string; designation: string | null; organisation: string | null; affiliation: string | null; intro: string | null; approvedClaims: string[]; complete: boolean } | null;
export type CheckInput = {
  channel: "email" | "linkedin"; kind: string; conditional: boolean; subject: string | null; body: string; claims: DraftClaim[]; allow: AllowedEvidence[];
  recipient: { firstName: string | null; displayName: string | null; companyName: string | null }; otherCompanyNames: string[]; sender: SenderView; businessText: string;
  rules: { avoid: string[]; mandatoryQuotes: string[]; genericPhrases: string[]; maxEmailWords: number; minEmailWords: number };
  limits: { linkedinConnectionChars: number; linkedinMessageChars: number }; history: { priorOutreachRecorded: boolean }; suppressed: boolean; primaryQuestion: string | null;
};
export type Analysis = { issues: Issue[]; mappings: ClaimMapping[]; substitution: { specificTerms: string[]; genericOnly: boolean; limitedEvidence: boolean }; wordCount: number; charCount: number; questionCount: number; genericHits: string[]; salesHits: string[]; usedEvidenceIds: string[]; sections: Sections };

export const DEFAULT_GENERIC_PHRASES = ["hope this email finds you well", "hope this message finds you well", "incredibly impressed by your journey", "i have been following your company closely", "i've been following your company closely", "in today's fast-paced", "pick your brain", "revolutionary ai-powered", "unlock unprecedented growth", "game-changing", "touch base", "circle back", "synergy", "i came across your profile and was impressed", "i wanted to reach out", "reaching out because", "quick question", "i'd love to connect", "are you the right person", "we help companies like yours", "just checking in", "i hope you are doing well", "i hope you're doing well", "leverage", "streamline", "stakeholders", "ecosystem", "best-in-class", "cutting-edge"];
const SALES = /\b(revolutionary|game-?changing|unlock|supercharge|skyrocket|10x|best-in-class|cutting-edge|seamless(ly)?|turnkey|limited time|act now|don'?t miss|guaranteed|risk-free|exclusive offer|boost your)\b/i;
const PRAISE = /\b(great|amazing|impressive|impressed|innovative|leading|world-class|love what|fantastic|incredible|inspiring|admire)\b/i;
const FACTUAL = /\b(recently|noticed|saw that|saw your|read (your|about)|came across|launched|announced|raised|hiring|hired|expanded|rolled out|partnered|published|released|acquired|your (new|latest|recent|team|company|site|website|blog|product|platform|campaign)|you (recently|just|have|are|run|lead|built|founded|manage|use)|congrat)/i;
const PRODUCT = /\b(our|my) (platform|product|tool|solution|software|app|service|system|technology)\b|\bwe('ve| have)? (built|launched|developed|created|released|shipped)\b|\bwe (are|'re) (building|developing|working on|launching)\b|\b(currently|already) (live|available|in use|in production)\b|\b(our|the) (beta|pilot|customers|users|clients)\b/i;
const SENDER_ID = /\b(i('m| am) (a|an|the|currently)|i (lead|run|founded|co-?founded|work (at|for|with)|manage|study|am studying)|my (role|name|company|startup|team)|as (a|the) (founder|ceo|student|researcher))\b/i;
const PRIOR = /\b(as (we )?discussed|following up on (my|our)|follow(ing)? up (on|to) (my|our|the)|as per my (last|previous)|per our (conversation|call|chat)|great (speaking|chatting|talking) (with|to) you|thanks for (your reply|getting back|responding)|when we (spoke|met|talked)|my (previous|last|earlier) (email|message|note)|our (last|previous) (conversation|call|chat)|just (checking|circling) back|bumping this)\b/i;
const META = /\[(E\d+|evidence|source)[^\]]*\]|\((E\d{1,2})\)|\bE\d{1,2}\b(?=[\].,;)])|\b(allow-?list|confidence (score|level)|quality score|research metadata|source id|finding id|evidence id|simulated|intelligence item)\b|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const RESEARCH_REVEAL = /\b(our (internal )?(research|analysis|data|records) (shows?|indicates?|suggests?|found|tells us)|according to our (research|analysis|data))\b/i;
const MEETING = /\b(15|20|30)[- ]?(min|minute)|\b(quick|short) (call|chat|meeting)|\b(hop on|jump on|book|schedule) (a|some) (call|time|chat)|\bdemo\b|\b(calendar|calendly)\b/i;
const URL_RE = /https?:\/\/\S+|\bwww\.\S+/i;
const GREETING = /^(hi|hello|dear|hey|good (morning|afternoon|evening))\b/i;
const SELF_CLAUSE = /\b(i('m| am)|we('re| are)|my|our)\b/i; const IDENTITY_MARK = /\b(part of|member of|founder|co-?founder|ceo|cto|coo|director|head of|manager|lead|professor|student|researcher|engineer|at|of|with|from|team|company|startup|organi[sz]ation|project|studio|agency|firm|lab|school|university)\b/i;
/** A sender statement is supported when EVERY self-describing clause that carries an identity marker is covered by the sender profile (so a made-up affiliation cannot hide inside a long, otherwise-honest sentence). */
const senderClausesOk = (s: string, profile: string) => { const cl = s.split(/\s*(?:,|;|—|–|\band\b|\bbut\b)\s*/i).map((x) => x.trim()).filter(Boolean).filter((x) => SELF_CLAUSE.test(x) && IDENTITY_MARK.test(x)); return cl.every((x) => overlap(x, profile) >= 0.6); };
/** Honest disclosures that deny a product exist are not product claims. */
const NO_PRODUCT = /\b(haven'?t|have not|hasn'?t|nothing (is |has been )?(built|for sale|live)|not (selling|building a|pitching)|no (product|pitch)|(research|discovery|exploration|early|idea) (phase|stage)|still (figuring|working out|exploring|learning)|just (exploring|learning|listening))\b/i;
/** "We're curious how you manage campaigns" is a question about them, not a claim about them. A sentence that also leads with a noticed/read fact is still checked as a factual claim. */
const EMBEDDED_Q = /\b(curious|wonder(ing)?|want to (know|hear|learn|understand)|trying to (learn|understand|figure out)|interested in (learning|hearing|knowing)|would (love|like) to (know|hear|learn|understand)|hoping to (learn|hear|understand)|looking to (learn|understand))\b[^.!?]*\b(how|what|whether|if|which|who|where|when)\b/i; const FACT_LEAD = /\b(noticed|saw|read|came across|heard|learned|found that|see that)\b/i;
const CLOSING = /^(best( regards| wishes)?|regards|kind regards|warm regards|thanks|thank you|many thanks|cheers|warmly|sincerely|take care|appreciate (it|your time))[,.! ]*$/i;
const HEDGE = /\b(may|might|could|wonder(ing)?|curious|imagine|suspect|guess|perhaps|possibly|if (that|this|it))\b/i;
const ASSUMES_PROBLEM = /\b(you('re| are) (struggling|losing|wasting|behind|frustrated)|your (pain|struggle|problem|bottleneck) (is|with)|must be (frustrat|difficult|hard|painful)|i know (you|how)|you (need|can'?t|don'?t have))\b/i;
const GENERIC_VOCAB = new Set("marketing market markets team teams tool tools content campaign campaigns workflow workflows process processes brand brands customer customers growth digital strategy platform software business company companies work working across channel channels plan planning manage managing small large modern help helps support solution solutions data report reporting performance lead leads sales product products service services industry approach effort time people using based building built tell wondering curious learn learning today currently usually often really different various several multiple handle handling coordinate coordination day-to-day".split(" "));

export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, "");
const tokens = (s: string) => (normalizeForMatch(s).match(/[a-z][a-z-]{3,}/g) ?? []).map(stem);
const sentencesOf = (t: string) => t.split(/\n+/).flatMap((p) => p.split(/(?<=[.!?])\s+/)).map((s) => s.trim()).filter(Boolean);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const overlap = (a: string, b: string) => { const x = new Set(tokens(a)); const y = new Set(tokens(b)); if (!x.size || !y.size) return 0; let n = 0; for (const t of x) if (y.has(t)) n++; return n / Math.min(x.size, y.size); };

export type Sections = { greeting: string | null; main: string[]; closing: string | null; signature: string[] };
/** Splits a message into greeting / main paragraphs / closing / signature. The signature is configuration, never analysed as a factual claim. */
export function splitSections(body: string): Sections {
  const lines = body.replace(/\r/g, "").split("\n"); const out: Sections = { greeting: null, main: [], closing: null, signature: [] };
  let i = 0; while (i < lines.length && !lines[i].trim()) i++;
  if (i < lines.length && GREETING.test(lines[i].trim()) && lines[i].trim().length <= 60) { out.greeting = lines[i].trim(); i++; }
  let closingAt = -1; for (let k = lines.length - 1; k >= i; k--) if (CLOSING.test(lines[k].trim())) { closingAt = k; break; }
  if (closingAt >= 0) { out.closing = lines[closingAt].trim(); out.signature = lines.slice(closingAt + 1).map((l) => l.trim()).filter(Boolean); out.main = lines.slice(i, closingAt).map((l) => l.trim()).filter(Boolean); }
  else out.main = lines.slice(i).map((l) => l.trim()).filter(Boolean);
  return out;
}

/** Keeps everything up to and including the closing line, then appends the configured signature (anything the model wrote after it is discarded). */
export function withSignature(body: string, signature: string): string {
  let text = body.replace(/\r/g, "").trimEnd().replace(/[ \t]+(thanks|thank you|best|cheers|regards|warmly),?$/i, ""); const sig = signature.trim();   // a sign-off written inline at the end of the last sentence

  while (sig && text.endsWith(sig)) text = text.slice(0, text.length - sig.length).trimEnd();   // never duplicate an existing signature
  const lines = text.split("\n"); let at = -1;
  for (let k = lines.length - 1; k >= 0; k--) if (CLOSING.test(lines[k].trim())) { at = k; break; }
  const sigOpensWithClosing = CLOSING.test(sig.split("\n")[0]?.trim() ?? "");   // the configured signature already carries its own sign-off
  const head = at >= 0 ? lines.slice(0, sigOpensWithClosing ? at : at + 1) : sigOpensWithClosing ? lines : [...lines, "", "Thanks,"];
  return [...head, "", signature].join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
const refMap = (allow: AllowedEvidence[]) => new Map(allow.map((a) => [a.ref, a]));
const senderText = (s: NonNullable<SenderView>) => [s.name, s.designation, s.organisation, s.affiliation, s.intro, ...s.approvedClaims].filter(Boolean).join(" . ");

export function analyseDraft(i: CheckInput): Analysis {
  const issues: Issue[] = []; const add = (id: string, severity: Issue["severity"], message: string, fix?: string, sentence?: string) => issues.push({ id, severity, message, fix, sentence });
  const full = `${i.subject ?? ""}\n${i.body}`; const sections = splitSections(i.body); const refs = refMap(i.allow);
  const wc = wordCount([sections.greeting ?? "", ...sections.main, sections.closing ?? ""].join(" ")); const cc = i.body.length;

  if (i.suppressed) add("suppressed", "hard", "The recipient is suppressed – no actionable outreach may be produced.", "Lift the suppression with a recorded note, or do not contact this person.");
  if (!i.body.trim() || !sections.main.length) add("incomplete", "hard", "The message has no body.");
  if (i.channel === "email") { if (!(i.subject ?? "").trim()) add("missing_subject", "hard", "An email needs a subject line."); else { const s = i.subject!; if (/^\s*(re|fwd?):/i.test(s) && !i.history.priorOutreachRecorded) add("fake_reply_subject", "hard", "The subject starts with Re:/Fwd: but no prior conversation exists.", "Remove the Re:/Fwd: prefix."); if (s.length > 70) add("subject_long", "soft", "Subject is long (over 70 characters).", "Shorten it so it is readable on mobile."); if (/[A-Z]{5,}/.test(s) || /!/.test(s)) add("subject_spammy", "soft", "Subject uses capitals or exclamation marks.", "Use plain sentence case."); } }
  if (i.channel === "linkedin") { const lim = i.kind === "linkedin_connection" ? i.limits.linkedinConnectionChars : i.limits.linkedinMessageChars; if (i.body.length > lim) add("over_length", "hard", `Too long for this LinkedIn message type: ${i.body.length}/${lim} characters.`, "Shorten it or raise the limit in outreach settings if your account allows more."); }

  // identity
  const g = sections.greeting; const first = i.recipient.firstName?.trim() || null;
  if (g) { const nm = g!.replace(/^(hi|hello|dear|hey|good (morning|afternoon|evening))\b[\s,]*/i, "").replace(/[,!.\s]+$/, "").trim(); if (nm) { const okNames = [first, i.recipient.displayName, ...(i.recipient.displayName?.split(/\s+/) ?? [])].filter(Boolean).map((x) => normalizeForMatch(x!)); if (!okNames.includes(normalizeForMatch(nm)) && !/^(there|team)$/i.test(nm)) add("wrong_recipient", "hard", `The greeting addresses “${nm}”, which does not match the recipient.`, "Use the recipient's confirmed first name, or a neutral greeting."); } }
  const bodyForNames = [...sections.main, sections.closing ?? ""].join("\n");
  for (const other of i.otherCompanyNames) { if (other.length >= 4 && normalizeForMatch(other) !== normalizeForMatch(i.recipient.companyName ?? "") && new RegExp(`\\b${escapeRe(other)}\\b`).test(bodyForNames + " " + (i.subject ?? ""))) add("wrong_company", "hard", `The message mentions “${other}”, which is not the recipient's company.`, "Remove references to other companies."); }

  // prohibited / mandatory / hygiene
  const low = normalizeForMatch(full);
  for (const a of i.rules.avoid) if (a.trim().length >= 2 && low.includes(normalizeForMatch(a))) add("prohibited_content", "hard", `Contains a phrase you configured as prohibited: “${a.trim()}”.`, "Remove or rephrase it.");
  for (const m of i.rules.mandatoryQuotes) if (m.trim() && !low.includes(normalizeForMatch(m))) add("mandatory_missing", "hard", `Mandatory content is missing: “${m.trim()}”.`, "Include it, or change the mandatory instruction.");
  if (META.test(full)) add("metadata_leak", "hard", "The message exposes internal research metadata (evidence ids, scores or similar).", "Remove it – research references are internal only.");
  if (RESEARCH_REVEAL.test(full)) add("research_reveal", "hard", "The message presents internal research as a source (“our research shows…”).", "State only what you can say naturally, without citing internal analysis.");
  if (PRIOR.test(full)) { if (i.conditional) add("conditional_followup", "info", "Conditional follow-up: only usable if a first message was actually sent and recorded."); else if (!i.history.priorOutreachRecorded) add("fake_prior_communication", "hard", "The message refers to earlier communication that was never recorded.", "Remove the reference or generate a conditional follow-up."); }
  else if (i.conditional) add("conditional_followup", "info", "Conditional follow-up: only usable if a first message was actually sent and recorded.");

  // sender
  const sender = i.sender;
  if (i.channel === "email") { if (!sender || !sender.name.trim()) add("incomplete_signature", "soft", "Sender signature is not configured – a visible placeholder is used.", "Add a sender profile with at least a name."); else if (sections.signature.length && !normalizeForMatch(sections.signature.join(" ")).includes(normalizeForMatch(sender.name))) add("signature_mismatch", "hard", "The signature does not match the configured sender.", "Use the configured sender signature."); }
  if (sender && /\b(founder|co-?founder|ceo)\b/i.test(full) && SENDER_ID.test(full) && !/\b(founder|co-?founder|ceo)\b/i.test(senderText(sender))) add("sender_misrepresentation", "hard", "The message claims a founder/CEO identity the sender profile does not state.");

  // quality hygiene
  const genericHits = i.rules.genericPhrases.filter((p) => p.trim() && low.includes(normalizeForMatch(p)));
  for (const h of genericHits) add("generic_phrase", "soft", `Generic phrase: “${h}”.`, "Replace it with something specific, or remove it.");
  const salesHits = [...(full.match(new RegExp(SALES.source, "gi")) ?? [])];
  for (const h of new Set(salesHits.map((s) => s.toLowerCase()))) add("sales_language", "soft", `Sales-style wording: “${h}”.`, "Use plain, conversational language.");
  const questions = (i.body.match(/\?/g) ?? []).length;
  if (questions > 1) add("multiple_questions", "soft", `The message asks ${questions} questions; prefer one clear question.`, "Keep the primary question and remove the rest.");
  if (questions === 0 && i.kind !== "linkedin_connection") add("no_clear_ask", "soft", "There is no question or clear, easy action for the recipient.");
  if (MEETING.test(i.body) && !i.conditional && i.kind === "email") add("meeting_request", "soft", "A first-touch email asking for a call/meeting raises recipient effort.", "Ask a question they can answer in a sentence.");
  if (URL_RE.test(i.body)) add("link_in_first_touch", "soft", "Contains a link; first-touch discovery messages usually read better without one.");
  if ((i.body.match(/!/g) ?? []).length > 1) add("exclamation", "soft", "Multiple exclamation marks.");
  if (i.channel === "email" && wc > i.rules.maxEmailWords) add("too_long", "soft", `${wc} words – longer than the preferred maximum of ${i.rules.maxEmailWords}.`, "Cut context the recipient already knows.");
  if (i.channel === "email" && wc < i.rules.minEmailWords) add("too_short", "soft", `Only ${wc} words – may lack the context for a reply.`);
  const firstMain = sections.main[0] ?? ""; if (PRAISE.test(sentencesOf(firstMain)[0] ?? "")) add("generic_compliment", "soft", "The opening leans on praise rather than a specific observation.", "Open with the observation or the question instead.");
  if (ASSUMES_PROBLEM.test(i.body)) add("assumes_problem", "soft", "The message implies the recipient has a problem; a hypothesis is not an established pain point.", "Ask how they handle it instead of asserting a difficulty.");

  // ---- claim mapping ----
  const mappings: ClaimMapping[] = []; const used = new Set<string>(); const product = i.businessText.trim(); const allowedEntities = new Set([i.recipient.companyName, i.recipient.displayName, ...(i.recipient.displayName?.split(/\s+/) ?? []), sender?.name, sender?.organisation, ...(sender?.name.split(/\s+/) ?? [])].filter(Boolean).flatMap((x) => normalizeForMatch(x!).split(/\s+/)));
  for (const raw of sections.main.flatMap(sentencesOf)) {
    const s = raw; const isQ = s.endsWith("?") || (EMBEDDED_Q.test(s) && !FACT_LEAD.test(s));
    const claim = i.claims.find((c) => { const e = normalizeForMatch(c.excerpt); const n = normalizeForMatch(s); return n.includes(e) || e.includes(n) || overlap(c.excerpt, s) >= 0.7; });
    let type: ClaimType | "question" = isQ ? "question" : claim?.type ?? "general";
    const factualish = !isQ && (FACTUAL.test(s) || /\d/.test(s) || mentionsEntity(s, allowedEntities));
    const hedged = HEDGE.test(s);
    if (!isQ && factualish && !SENDER_ID.test(s) && !PRODUCT.test(s) && (type === "general" || type === "opinion" || (type === "hypothesis" && !hedged))) type = /\b(you|your)\b/i.test(s) || i.recipient.displayName && s.includes(i.recipient.displayName) ? "recipient_fact" : "company_fact";
    const m: ClaimMapping = { sentence: s, type, evidenceRefs: claim?.evidenceRefs ?? [], evidenceIds: [], status: "not_applicable", reviewer: "not_required", alignment: null, tiers: [], limitations: [], confidence: null };
    if (type === "recipient_fact" || type === "company_fact") {
      const ev = m.evidenceRefs.map((r) => refs.get(r)).filter(Boolean) as AllowedEvidence[]; const missingRefs = m.evidenceRefs.filter((r) => !refs.has(r));
      if (missingRefs.length) { m.status = "unsupported"; add("ineligible_evidence", "hard", `A claim cites evidence that is not eligible for this message (${missingRefs.join(", ")}).`, "Remove the claim.", s); }
      else if (!ev.length) { m.status = "unsupported"; add("unsupported_factual_claim", "hard", "States a fact about the recipient or their company with no supporting evidence.", "Remove it, or turn it into a question.", s); }
      else {
        const a = Math.max(...ev.map((e) => Math.max(alignment(s, `${e.claim} ${e.excerpt}`, i.recipient.companyName ?? undefined), overlap(s, `${e.claim} ${e.excerpt}`)))); m.alignment = Math.round(a * 100) / 100; m.evidenceIds = ev.map((e) => e.id); m.tiers = [...new Set(ev.map((e) => e.tier))]; m.confidence = ev[0].confidence; ev.forEach((e) => used.add(e.id));
        if (a < 0.34) { m.status = "unsupported"; add("unsupported_factual_claim", "hard", "The sentence says more than the cited evidence supports.", "Rewrite it to match the evidence, or remove it.", s); }
        else if (a < 0.5) { m.status = "needs_review"; m.reviewer = "pending"; m.limitations.push("Weak wording alignment with the evidence"); add("weak_alignment", "soft", "Wording only loosely matches the cited evidence – confirm before approving.", undefined, s); }
        else if (ev.every((e) => e.tier === "source_backed")) { m.status = "needs_review"; m.reviewer = "pending"; m.limitations.push("Source-backed by automated matching only – confirm the evidence yourself"); }
        else m.status = "supported";
        if (ev.some((e) => e.tier === "user_supplied")) m.limitations.push("Based on text you supplied (unverified)");
        if (ev.some((e) => e.simulated)) m.limitations.push("SIMULATED evidence");
      }
    } else if (type === "sender_fact" || (!isQ && SENDER_ID.test(s))) {
      type = "sender_fact"; m.type = "sender_fact"; const ok = sender && (normalizeForMatch(senderText(sender)).includes(normalizeForMatch(s)) || overlap(s, senderText(sender)) >= 0.6 || sender.approvedClaims.some((c) => overlap(c, s) >= 0.7) || senderClausesOk(s, senderText(sender)));
      m.status = ok ? "supported" : "unsupported"; if (!ok) add("sender_misrepresentation", "hard", "Describes the sender in a way the sender profile does not support.", "Use only configured sender details.", s);
    } else if (type === "product_statement" || (!isQ && PRODUCT.test(s))) {
      m.type = "product_statement"; const ok = (NO_PRODUCT.test(s) && !PRODUCT.test(s)) || (product.length > 0 && Math.max(alignment(s, product), overlap(s, product)) >= 0.5); m.status = ok ? "supported" : "unsupported";
      if (!ok) add("unsupported_product_claim", "hard", product ? "Describes the product beyond what your Master Instructions state." : "Describes a product/capability but no product context is configured.", "Remove it, or add the statement to your Master Instructions.", s);
    } else if (type === "hypothesis") { m.status = "not_applicable"; const ev = m.evidenceRefs.map((r) => refs.get(r)).filter(Boolean) as AllowedEvidence[]; m.evidenceIds = ev.map((e) => e.id); ev.forEach((e) => used.add(e.id)); if (!hedged) add("unhedged_hypothesis", "soft", "A hypothesis is stated without hedging.", "Use “may/might/curious whether…”.", s); if (m.evidenceRefs.some((r) => !refs.has(r))) add("ineligible_evidence", "hard", "A hypothesis cites evidence that is not eligible.", undefined, s); }
    m.type = type; mappings.push(m);
  }
  if (sections.greeting) mappings.unshift({ sentence: sections.greeting, type: "greeting", evidenceRefs: [], evidenceIds: [], status: "not_applicable", reviewer: "not_required", alignment: null, tiers: [], limitations: [], confidence: null });
  if (sections.closing) mappings.push({ sentence: sections.closing, type: "closing", evidenceRefs: [], evidenceIds: [], status: "not_applicable", reviewer: "not_required", alignment: null, tiers: [], limitations: [], confidence: null });

  // ---- anti-generic personalisation: company-name substitution test ----
  const stripNames = (t: string) => { let x = t; for (const n of [i.recipient.companyName, i.recipient.displayName, first, ...(i.recipient.displayName?.split(/\s+/) ?? [])]) if (n && n.length >= 2) x = x.replace(new RegExp(escapeRe(n), "gi"), " "); return x; };
  const evText = i.allow.map((a) => `${a.claim} ${a.excerpt}`).join(" "); const evTerms = new Set(tokens(stripNames(evText)).filter((t) => !GENERIC_VOCAB.has(t)));
  const mainText = stripNames(sections.main.join(" ")); const specific = [...new Set(tokens(mainText).filter((t) => evTerms.has(t)))];
  const limited = i.allow.length === 0; const genericOnly = !limited && specific.length === 0;
  if (limited) add("limited_evidence", "info", "No eligible evidence is available, so personalisation is limited to configured context. This is stated honestly rather than faked.");
  else if (genericOnly) add("weak_personalisation", "soft", "Substitution test: with the names swapped out, this message could be sent to almost any company.", "Anchor the opening in a specific, eligible observation – or keep it a simple, relevant question.");
  if (mappings.some((m) => m.reviewer === "pending")) add("needs_evidence_review", "soft", "Some claims rest on automated source matching only. Confirm them (or verify the findings) before approving.");

  return { issues, mappings, substitution: { specificTerms: specific.slice(0, 8), genericOnly, limitedEvidence: limited }, wordCount: wc, charCount: cc, questionCount: questions, genericHits, salesHits, usedEvidenceIds: [...used], sections };
}

function mentionsEntity(s: string, allowed: Set<string>) {
  const words = s.split(/\s+/).slice(1).map((w) => w.replace(/[^\p{L}\p{N}&-]/gu, ""));
  return words.some((w) => /^[A-Z][a-zA-Z0-9&-]{3,}$/.test(w) && !allowed.has(w.toLowerCase()) && !GENERIC_VOCAB.has(w.toLowerCase()) && !/^(Thanks|Thank|Best|Regards|However|Because|While|Also|This|That|These|Those|There|They|When|What|Which|Where|Would|Could|Should|Really)$/.test(w));
}
