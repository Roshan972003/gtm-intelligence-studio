/** Deterministic opt-out detection on the NEW part of a reply (quoted history removed). Conservative phrases only; a match suppresses the contact. */
const OPT_OUT = /\b(unsubscribe|remove me|take me off|stop (emailing|contacting|sending|messaging|writing)( to)? me|please stop|do not (contact|email|write)|don'?t (contact|email|write)( to)? me|opt[- ]?out|no (further|more) (emails?|messages?|contact))\b/i;
export function newReplyText(body: string): string {
  const out: string[] = [];
  for (const line of body.replace(/\r/g, "").split("\n")) { if (/^>/.test(line) || /^On .{5,200} wrote:\s*$/i.test(line.trim()) || /^-{2,}\s*(Original Message|Forwarded)/i.test(line.trim()) || /^From:\s.+@/i.test(line.trim())) break; out.push(line); }
  return out.join("\n").trim();
}
export const detectOptOut = (body: string) => OPT_OUT.test(newReplyText(body).slice(0, 800));
