import { expect, test, type Page } from "@playwright/test";

/** Opt-in: `SCREENSHOTS=1 npx playwright test screenshots-research`. Synthetic fixture sites + MOCK provider (everything simulated). Also asserts no horizontal overflow at phone width. */
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1");
test.describe.configure({ mode: "serial" });
const out = (n: string) => `docs/screenshots/${n}.png`;
const settled = (page: Page) => expect(page.locator("span").filter({ hasText: /^(Completed|Partially completed|Failed|Cache hit)$/ }).first()).toBeVisible({ timeout: 40_000 });
let jobUrl = ""; let sourceUrl = ""; let companyUrl = ""; let prospectUrl = "";

test("seed and capture desktop views", async ({ page }) => {
  await page.goto("/companies"); await page.getByRole("button", { name: "New company" }).click();
  const d = page.getByRole("dialog"); await d.getByLabel("Company name").fill("Acme Fixture (synthetic)"); await d.getByLabel("Website").fill("https://acme-fixture.test"); await d.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: /Acme Fixture/ })).toBeVisible(); companyUrl = page.url();
  await page.getByRole("tab", { name: "Research & evidence" }).click(); await page.screenshot({ path: out("p3-01-company-research-empty") });
  await page.getByRole("button", { name: "Deep research" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Preview scope" }).click(); await expect(page.getByLabel("Research scope preview")).toBeVisible(); await page.screenshot({ path: out("p3-02-scope-preview") });
  await page.getByRole("dialog").getByRole("button", { name: /^Start \w+ research$/ }).click(); await expect(page).toHaveURL(/\/research\/[0-9a-f-]{36}$/); jobUrl = page.url(); await settled(page); await page.screenshot({ path: out("p3-03-run-detail"), fullPage: true });
  await page.goto("/research"); await page.screenshot({ path: out("p3-04-research-studio"), fullPage: true });
  await page.goto(companyUrl); await page.getByRole("tab", { name: "Research & evidence" }).click(); await page.screenshot({ path: out("p3-05-company-summary"), fullPage: true });
  await page.getByRole("tab", { name: /^Findings/ }).click(); await page.screenshot({ path: out("p3-06-findings"), fullPage: true });
  const link = page.locator("li[id^=finding-] a[href^='/research/sources/']").first(); sourceUrl = new URL(await link.getAttribute("href") ?? "/", page.url()).toString();
  await page.getByRole("tab", { name: "Hypotheses & opportunities" }).click(); await page.screenshot({ path: out("p3-07-intelligence"), fullPage: true });
  await page.goto(sourceUrl); await page.screenshot({ path: out("p3-08-source-detail"), fullPage: true });
  await page.goto("/research/sources"); await page.screenshot({ path: out("p3-09-source-library") });
  await page.goto("/prospects"); await page.getByRole("button", { name: "Quick add prospect" }).click(); const q = page.getByRole("dialog");
  await q.getByLabel(/Company name/).fill("Acme Fixture (synthetic)"); await q.getByLabel("Website or domain").fill("acme-fixture.test"); await q.getByLabel(/^Email/).fill("priya@acme-fixture.test"); await q.getByLabel("Name (if known)").fill("Priya Rao"); await page.screenshot({ path: out("p3-10-quick-add-research") });
  await q.getByRole("button", { name: "Save & open profile" }).click(); await expect(page.getByRole("heading", { name: "Priya Rao" })).toBeVisible(); prospectUrl = page.url();
  await page.getByRole("tab", { name: "Intelligence" }).click(); await page.getByLabel("Pasted text").fill("Priya Rao leads demand generation at Acme Fixture and oversees the content team. She said that automation helps her team plan campaigns.");
  await page.getByRole("button", { name: "Extract for review" }).click(); await expect(page.getByText(/SIMULATED: the mock provider/)).toBeVisible(); await page.screenshot({ path: out("p3-11-smart-paste-review"), fullPage: true });
  await page.getByRole("button", { name: /^Apply \d+ selected/ }).click(); await expect(page.getByText(/user-supplied and unverified/)).toBeVisible(); await page.screenshot({ path: out("p3-12-prospect-intelligence"), fullPage: true });
  await page.goto("/settings"); await page.screenshot({ path: out("p3-13-settings-ai"), fullPage: true });
});

test("mobile layout: new pages have no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const pages: [string, string][] = [["p3m-research", "/research"], ["p3m-run", jobUrl], ["p3m-sources", "/research/sources"], ["p3m-source", sourceUrl], ["p3m-settings", "/settings"]];
  for (const [n, u] of pages) { await page.goto(u); await page.waitForLoadState("networkidle"); await page.screenshot({ path: out(n) }); expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${u} overflow`).toBeLessThanOrEqual(1); }
  await page.goto(companyUrl); await page.getByRole("tab", { name: "Research & evidence" }).click(); await page.getByRole("tab", { name: /^Findings/ }).click(); await page.screenshot({ path: out("p3m-company-findings") });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "company research overflow").toBeLessThanOrEqual(1);
  await page.goto(prospectUrl); await page.getByRole("tab", { name: "Intelligence" }).click(); await page.screenshot({ path: out("p3m-prospect-intelligence") });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "prospect intelligence overflow").toBeLessThanOrEqual(1);
});

test("dark and light themes render the research tab", async ({ page }) => {
  await page.goto(companyUrl); await page.getByRole("tab", { name: "Research & evidence" }).click();
  await page.emulateMedia({ colorScheme: "light" }); await page.evaluate(() => document.documentElement.classList.remove("dark")); await page.screenshot({ path: out("p3-14-company-research-light") });
});
