/** Minimal robots.txt parser (RFC 9309 semantics: longest matching rule wins, Allow beats Disallow on ties). */
export type RobotsRules = { allow: string[]; disallow: string[]; crawlDelay: number | null };
export function parseRobots(text: string, userAgent: string): RobotsRules {
  const token = userAgent.toLowerCase().split(/[\s/]/)[0];
  const groups: { agents: string[]; allow: string[]; disallow: string[]; delay: number | null }[] = [];
  let cur: (typeof groups)[number] | null = null; let lastWasAgent = false;
  for (const line0 of text.split(/\r?\n/)) {
    const line = line0.replace(/#.*$/, "").trim(); const i = line.indexOf(":");
    if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase(); const v = line.slice(i + 1).trim();
    if (k === "user-agent") { if (!cur || !lastWasAgent) { cur = { agents: [], allow: [], disallow: [], delay: null }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (!cur) continue;
    if (k === "allow" && v) cur.allow.push(v); else if (k === "disallow") { if (v) cur.disallow.push(v); } else if (k === "crawl-delay") { const n = Number(v); if (Number.isFinite(n) && n >= 0) cur.delay = n; }
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && token.includes(a)));
  const use = specific.length ? specific : groups.filter((g) => g.agents.includes("*"));
  return { allow: use.flatMap((g) => g.allow), disallow: use.flatMap((g) => g.disallow), crawlDelay: use.find((g) => g.delay !== null)?.delay ?? null };
}
function matchLen(rule: string, path: string): number {
  const re = new RegExp("^" + rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
  return re.test(path) ? rule.replace(/\*/g, "").length : -1;
}
export function robotsAllows(r: RobotsRules, pathAndQuery: string): boolean {
  let best = -1; let allowed = true;
  for (const d of r.disallow) { const l = matchLen(d, pathAndQuery); if (l > best) { best = l; allowed = false; } }
  for (const a of r.allow) { const l = matchLen(a, pathAndQuery); if (l >= best && l >= 0) { best = l; allowed = true; } }
  return allowed;
}
