import { normalizeForMatch } from "@/lib/research/verify";

/** Speaker attribution for pasted conversations. Only text we can tie to the CUSTOMER may become a "customer said" quote. */
export type Turn = { speaker: string | null; text: string; who: "customer" | "us" | "unknown" };
const LABEL = /^\s*(?:\[[^\]]{1,30}\]\s*|\(\d{1,2}:\d{2}[^)]*\)\s*)?([^:\n]{1,40}):\s*(.*)$/;
const US = new Set(["me", "you", "us", "i", "our team", "sender"]);

export function splitTurns(body: string, o: { customerNames: string[]; ourNames: string[] }): Turn[] {
  const cust = o.customerNames.map(normalizeForMatch).filter((n) => n.length >= 3); const ours = new Set([...o.ourNames.map(normalizeForMatch).filter((n) => n.length >= 2), ...US]);
  const turns: Turn[] = [];
  for (const line of body.replace(/\r/g, "").split("\n")) {
    const m = LABEL.exec(line);
    if (m && !/https?$/i.test(m[1]) && m[1].trim().split(/\s+/).length <= 4) {
      const label = normalizeForMatch(m[1]); const who: Turn["who"] = ours.has(label) || [...ours].some((n) => n.length > 2 && label.includes(n)) ? "us" : cust.some((n) => label.includes(n) || n.includes(label)) ? "customer" : "unknown";
      turns.push({ speaker: m[1].trim(), text: m[2], who });
    } else if (turns.length) turns[turns.length - 1].text += `\n${line}`; else turns.push({ speaker: null, text: line, who: "unknown" });
  }
  return turns;
}
/** The text a quote may be attributed to the customer from: their labelled turns, or null when the paste has no usable speaker labels. */
export function customerText(turns: Turn[]): string | null {
  const labelled = turns.filter((t) => t.speaker !== null); if (!labelled.length || !labelled.some((t) => t.who === "customer")) return null;
  return labelled.filter((t) => t.who === "customer").map((t) => t.text).join("\n");
}
