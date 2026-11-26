import { expect, test, type Page } from "@playwright/test";

/**
 * Opt-in: `SCREENSHOTS=1 npx playwright test screenshots` – seeds SYNTHETIC sample records through the real UI, writes docs/screenshots/*.png
 * and asserts there is no horizontal overflow at phone width.
 */
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1");
test.describe.configure({ mode: "serial" });
const out = (n: string) => `docs/screenshots/${n}.png`;

async function seed(page: Page) {
  const csv = "Company Name,Website,Industry,First Name,Last Name,Email,Job Title,Tags,Notes\nNorthwind Demo (sample),northwind-demo.test,Software,Ava,Stone,ava@northwind-demo.test,Head of Marketing,sample,SYNTHETIC sample row\nNorthwind Demo (sample),northwind-demo.test,Software,Ben,Ortiz,ben@northwind-demo.test,Founder,sample,SYNTHETIC sample row\nContoso Sample Retail,contoso-sample.test,Retail,Cara,Lin,cara@contoso-sample.test,CMO,sample,SYNTHETIC sample row\nFabrikam Sample Agency,fabrikam-sample.test,Agency,,,,,sample,SYNTHETIC company-only row\n";
  await page.goto("/import");
  await page.setInputFiles("#csv", { name: "sample.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: /Validate & preview/ }).click();
  await page.screenshot({ path: out("07-import-preview") });
  await page.getByRole("button", { name: "Review & confirm import…" }).click();
  await page.getByRole("button", { name: "Import now" }).click();
  await expect(page.getByText("Committed").first()).toBeVisible();
  await page.screenshot({ path: out("08-import-results") });
  await page.goto("/campaigns");
  await page.getByRole("button", { name: "New campaign" }).first().click();
  await page.getByRole("dialog").getByLabel("Campaign name").fill("Sample campaign (synthetic)");
  await page.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Sample campaign (synthetic)" })).toBeVisible();
}

test("desktop screenshots", async ({ page }) => {
  await seed(page);
  await page.goto("/"); await page.screenshot({ path: out("01-overview"), fullPage: true });
  await page.goto("/prospects"); await page.screenshot({ path: out("02-prospects") });
  await page.getByRole("button", { name: "Quick add prospect" }).click(); await page.getByRole("dialog").getByLabel(/Company name/).fill("Example Co"); await page.screenshot({ path: out("03-quick-add") });
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: /Ava Stone/ }).click();
  await expect(page.getByRole("heading", { name: "Ava Stone" })).toBeVisible();
  await page.screenshot({ path: out("04-prospect-360"), fullPage: true });
  await page.getByRole("tab", { name: /Instructions/ }).click(); await page.waitForTimeout(600); await page.screenshot({ path: out("05-prospect-instructions") });
  await page.goto("/companies"); await page.screenshot({ path: out("06-companies") });
  await page.getByRole("link", { name: /Northwind Demo/ }).click(); await expect(page.getByRole("heading", { name: /Northwind Demo/ })).toBeVisible(); await page.screenshot({ path: out("09-company-360"), fullPage: true });
  await page.goto("/settings"); await page.screenshot({ path: out("10-settings") });
  await page.goto("/instructions?tab=preview"); await page.screenshot({ path: out("11-master-instructions-preview") });
  await page.emulateMedia({ colorScheme: "light" }); await page.goto("/"); await page.evaluate(() => { document.documentElement.classList.remove("dark"); });
  await page.goto("/prospects"); await page.getByRole("link", { name: /Ava Stone/ }).click(); await page.evaluate(() => document.documentElement.classList.remove("dark")); await page.screenshot({ path: out("12-prospect-360-light"), fullPage: true });
});

test("mobile screenshots + no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const [name, url] of [["m1-overview", "/"], ["m2-prospects", "/prospects"], ["m3-companies", "/companies"], ["m5-import", "/import"], ["m6-settings", "/settings"], ["m7-instructions", "/instructions"]] as const) {
    await page.goto(url); await page.waitForLoadState("networkidle");
    await page.screenshot({ path: out(name) });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect.soft(over, `${url} horizontal overflow`).toBeLessThanOrEqual(1);
  }
  await page.goto("/prospects"); await page.getByRole("link", { name: /Ava Stone/ }).click(); await expect(page.getByRole("heading", { name: "Ava Stone" })).toBeVisible();
  await page.screenshot({ path: out("m4-prospect-360") });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "prospect 360 overflow").toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Quick add prospect" }).click(); await page.screenshot({ path: out("m8-quick-add") });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "quick add overflow").toBeLessThanOrEqual(1);
});
