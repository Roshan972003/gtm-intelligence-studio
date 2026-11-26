import { expect, test, type Page } from "@playwright/test";

/** Opt-in: `SCREENSHOTS=1 npx playwright test studio-outreach zz-screenshots-outreach` (needs the data created by studio-outreach.spec). All drafts are SIMULATED (mock provider). */
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1");
test.describe.configure({ mode: "serial" }); test.setTimeout(120_000);
const out = (n: string) => `docs/screenshots/${n}.png`;
async function evan(page: Page) { await page.goto("/outreach?q=Evan"); await page.getByTestId("prospect-row").first().click(); await expect(page).toHaveURL(/prospect=/); await expect(page.getByLabel("Message workspace")).toBeVisible(); }

test("desktop views", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await evan(page); await expect(page.getByRole("listbox", { name: "Variations" })).toBeVisible(); await page.screenshot({ path: out("p4-01-outreach-studio") });
  await page.locator("[data-claim-index]").nth(1).click(); await page.screenshot({ path: out("p4-02-claim-inspector") });
  await page.getByRole("tab", { name: "Claims & evidence" }).click(); await page.screenshot({ path: out("p4-03-claims-evidence") });
  await page.getByRole("tab", { name: "Copilot" }).click(); await page.getByRole("button", { name: "What can we remove to make it shorter?" }).click(); await expect(page.getByText("Proposed change – not applied")).toBeVisible({ timeout: 20_000 }); await page.screenshot({ path: out("p4-04-copilot-proposal") });
  await page.goto("/outreach?q=Priya"); await page.getByTestId("prospect-row").first().click(); await expect(page).toHaveURL(/prospect=/); await page.getByRole("button", { name: "Compare variations" }).click(); await expect(page.getByTestId("compare")).toBeVisible(); await page.screenshot({ path: out("p4-05-compare") });
  await page.goto("/outreach/library"); await page.screenshot({ path: out("p4-06-library") });
  await page.goto("/outreach/bulk"); await page.getByLabel(/Dana Cole/).check(); await page.getByLabel(/Evan Ross/).check(); await page.getByRole("button", { name: /Preview readiness/ }).click(); await expect(page.getByTestId("bulk-preview")).toBeVisible(); await page.screenshot({ path: out("p4-07-bulk-preview") });
  await page.goto("/settings#outreach"); await page.getByLabel("Outreach settings").scrollIntoViewIfNeeded(); await page.screenshot({ path: out("p4-08-outreach-settings") });
  await page.goto("/"); await page.locator("#outreach-stats").scrollIntoViewIfNeeded(); await page.screenshot({ path: out("p4-09-overview-outreach") });
  await page.goto("/prospects?q=Priya"); await page.getByRole("link", { name: /Priya Rao/ }).first().click(); await page.getByRole("tab", { name: "Outreach" }).click(); await page.screenshot({ path: out("p4-10-prospect-outreach-suppressed") });
});
test("mobile and dark mode", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 }); await evan(page); await page.screenshot({ path: out("p4m-01-studio-message"), fullPage: false });
  await page.getByRole("tab", { name: "Context" }).click(); await page.screenshot({ path: out("p4m-02-studio-context") });
  await page.getByRole("tab", { name: "Intelligence" }).first().click(); await page.screenshot({ path: out("p4m-03-studio-intelligence") });
  await page.goto("/outreach/library"); await page.screenshot({ path: out("p4m-04-library") });
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.goto("/"); await page.evaluate(() => { document.documentElement.classList.remove("light"); document.documentElement.classList.add("dark"); localStorage.setItem("theme", "dark"); });
  await evan(page); await page.screenshot({ path: out("p4-11-studio-dark") });
});
