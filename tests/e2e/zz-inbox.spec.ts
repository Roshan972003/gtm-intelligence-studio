import { expect, test } from "@playwright/test";

/** Inbox → analysis → insights → chat → exports, all with the MOCK provider (everything labelled simulated). */
test.describe.configure({ mode: "serial" });
let prospect = "";

test("record a reply, analyse it, draft the next reply", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/"); const f = page.getByRole("form", { name: "Research and generate outreach" }); await f.getByLabel("Company name or website").fill("globex-inbox.test"); await f.getByLabel("Recipient email").fill("gina.park@globex-inbox.test"); await f.getByRole("button", { name: "Add name, LinkedIn or context" }).click(); await f.getByLabel("Name (optional)").fill("Gina Park");
  await f.getByRole("button", { name: "Research & Generate Outreach" }).click(); await expect(page).toHaveURL(/prospect=/); prospect = new URL(page.url()).searchParams.get("prospect")!;
  await page.goto(`/conversations?prospect=${prospect}`); const form = page.getByRole("form", { name: "Record a response" });
  await form.getByLabel("Paste the text").fill("We use HubSpot and a lot of spreadsheets for campaigns. Scheduling posts across channels is very time-consuming for us.\nI would not trust AI to write in our brand voice."); await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("list", { name: "Conversation history" })).toContainText("We use HubSpot and a lot of spreadsheets");
  await form.getByLabel("What are you adding?").selectOption("note"); await form.getByLabel("Channel").selectOption("other"); await form.getByLabel("Paste the text").fill("Interview notes: wants fewer manual steps."); await form.getByRole("button", { name: "Save" }).click(); await expect(page.getByText("Interview notes: wants fewer")).toBeVisible();
  await page.getByRole("button", { name: "Analyse conversation" }).click(); const a = page.getByTestId("analysis"); await expect(a).toContainText("Simulated", { timeout: 20_000 }); await expect(a).toContainText("Customer said:"); await expect(a).toContainText(/Existing tools/);
  await page.getByRole("button", { name: "Suggest next reply" }).click(); const r = page.getByTestId("suggested-reply"); await expect(r).toContainText("Hi Gina"); await r.getByRole("button", { name: "Copy reply" }).click(); expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Hi Gina");
});

test("insights show real stored counts with sample sizes and drill down to the customer's words", async ({ page }) => {
  await page.goto("/discovery"); await expect(page.getByText(/simulated finding\(s\) from the mock AI are hidden/)).toBeVisible(); await expect(page.getByText("Unique respondents")).toBeVisible();
  await page.getByLabel("Include simulated (demo) findings").click(); await expect(page).toHaveURL(/sim=1/); await expect(page.getByText(/n = \d+ respondents/).first()).toBeVisible(); await page.getByRole("link", { name: "See the customer quotes" }).nth(1).click();
  await expect(page.getByTestId("drill")).toContainText("Gina Park"); await expect(page.getByTestId("drill").locator("blockquote").first()).toContainText("HubSpot");
  const res = await page.request.get("/api/export/discovery?type=responses"); expect(res.status()).toBe(200); expect(await res.text()).toContain("We use HubSpot"); expect((await page.request.get("/api/export/discovery?type=findings")).status()).toBe(200); expect((await page.request.get("/api/export/discovery?type=nope")).status()).toBe(400);
});

test("AI chat answers from stored evidence with sources and keeps history", async ({ page }) => {
  await page.goto("/chat"); await page.getByRole("button", { name: "What are customers currently using?" }).click(); const ans = page.getByTestId("chat-answer"); await expect(ans).toContainText("Simulated", { timeout: 20_000 });
  await expect(page.getByText(/^Sources \(/)).toBeVisible(); await page.reload(); await expect(page.getByTestId("chat-answer")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 }); for (const u of ["/conversations", `/conversations?prospect=${prospect}`, "/discovery", "/chat"]) { await page.goto(u); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), u).toBe(true); }
});
