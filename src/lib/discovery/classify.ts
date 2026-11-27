/** Response classes. Bounce / automatic reply / opt-out are detected by deterministic rules; the rest come from the (verified-quote) AI analysis. */
export const AI_CLASSES = ["answered_discovery", "partial_answer", "positive_interest", "requested_info", "objection", "referral", "not_interested", "pilot_interest"] as const;
export const RULE_CLASSES = ["automatic_reply", "bounce", "opt_out"] as const;
export type ResponseClass = (typeof AI_CLASSES)[number] | (typeof RULE_CLASSES)[number];
export const CLASS_LABELS: Record<ResponseClass, string> = { answered_discovery: "Answered discovery question", partial_answer: "Partial answer", positive_interest: "Positive interest", requested_info: "Requested information", objection: "Objection", referral: "Referral", not_interested: "Not interested", pilot_interest: "Pilot interest", automatic_reply: "Automatic reply", bounce: "Bounce", opt_out: "Opt-out" };
/** Human replies that tell us something we can act on (used for the "actionable response rate"). */
export const ACTIONABLE: readonly string[] = ["answered_discovery", "partial_answer", "positive_interest", "requested_info", "referral", "pilot_interest"];
export const ANSWERED: readonly string[] = ["answered_discovery", "partial_answer"];

type H = (name: string) => string;
/** Mailer-daemon style delivery failure. `hard` = a permanent failure (5.x.x / unknown user), which suppresses the address. */
export function detectBounce(from: string, subject: string, body: string): { bounce: boolean; hard: boolean } {
  const isDaemon = /mailer-daemon|postmaster/i.test(from) || /^(undeliverable|delivery status notification|mail delivery (failed|subsystem)|returned mail)/i.test(subject.trim());
  if (!isDaemon) return { bounce: false, hard: false };
  const hard = /\b5\.\d\.\d\b|\b550\b|user unknown|no such user|address not found|does not exist|couldn'?t be found|mailbox (unavailable|not found)|recipient rejected/i.test(body) && !/\b4\.\d\.\d\b|mailbox full|try again later|temporar/i.test(body);
  return { bounce: true, hard };
}
export function detectAutoReply(h: H, subject: string): boolean {
  const as = h("auto-submitted").toLowerCase(); if (as && as !== "no") return true;
  return /auto_reply|auto-reply|bulk|junk/i.test(h("precedence")) || !!h("x-autoreply") || !!h("x-autorespond") || /^(automatic reply|auto(matic)?[- ]?reply|out of office|autoreply)\b/i.test(subject.trim());
}

/** Inbox tabs group the 11 response classes into five intents a person can act on. */
export const INTENT_TABS = [
  { key: "all", label: "All", classes: [] as string[] },
  { key: "interested", label: "Interested", classes: ["positive_interest", "pilot_interest", "requested_info"] },
  { key: "answered", label: "Answered", classes: ["answered_discovery", "partial_answer"] },
  { key: "referral", label: "Referral", classes: ["referral"] },
  { key: "objection", label: "Objection", classes: ["objection", "not_interested", "opt_out"] },
  { key: "auto", label: "Auto / bounce", classes: ["automatic_reply", "bounce"] },
] as const;
