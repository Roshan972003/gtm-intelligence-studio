import type { Ctx } from "../db/context";
import { outreachMetrics } from "./metrics";

/** Deterministic research report. Every number comes from outreachMetrics; quotes are the verified verbatim quotes. No AI call, nothing invented. */
export async function researchReport(c: Ctx): Promise<string> {
  const m = await outreachMetrics(c); const crm = m.crm;
  const L: string[] = ["# Customer discovery report", "", `*Generated ${new Date().toISOString().slice(0, 10)}. Small samples: read counts, not percentages.*`, ""];
  L.push("## Outreach funnel", "", ...m.funnel.map((f) => `- ${f.label}: ${f.n}`), "");
  const cls = m.classes.filter((x) => x.n > 0); if (cls.length) L.push("## How people responded", "", ...cls.map((x) => `- ${x.label}: ${x.n}`), "");
  L.push("## Marketing CRM landscape", "");
  if (!crm.analysed) L.push("No analysed replies yet, so nothing to report.", "");
  else {
    L.push(`Based on ${crm.analysed} analysed conversation${crm.analysed === 1 ? "" : "s"}: ${crm.yes} use something, ${crm.no} use nothing, ${crm.unclear} unclear.`, "");
    if (crm.tools.length) L.push("Tools named: " + crm.tools.map((t) => `${t.label} (${t.count})`).join(", "), "");
    if (crm.loves.length) L.push("### What they love", "", ...crm.loves.map((x) => `- ${x.point}${x.quote ? ` — "${x.quote}"` : ""}`), "");
    if (crm.frictions.length) L.push("### Friction", "", ...crm.frictions.map((x) => `- ${x.point}${x.quote ? ` — "${x.quote}"` : ""}`), "");
  }
  return L.join("\n");
}
