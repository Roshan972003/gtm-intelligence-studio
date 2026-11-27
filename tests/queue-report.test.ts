import { describe, expect, it } from "vitest";
import { testDb, resetDb } from "./db";
const testCtx = async () => resetDb(await testDb());
import { followUpsDue, reviewQueue } from "@/server/outreach/queue";
import { researchReport } from "@/server/conversations/report";
import { scorecard } from "@/lib/outreach/scorecard";

describe("queue and report", () => {
  it("empty workspace has nothing to review or follow up", async () => { const c = await testCtx(); expect(await reviewQueue(c)).toEqual([]); expect(await followUpsDue(c)).toEqual([]); });
  it("report is honest when nothing is analysed", async () => { const c = await testCtx(); const r = await researchReport(c); expect(r).toContain("No analysed replies yet"); expect(r).toContain("Outreach funnel"); });
  it("scorecard flags a missing mandatory phrase", () => { const r = scorecard({ kind: "email", subject: "Hi", body: "Hello there", rules: { mandatory: ["we are students"], avoid: [], maxWords: 120 } }); expect(r.some((x) => !x.ok)).toBe(true); });
});
