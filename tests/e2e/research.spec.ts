import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 3 journeys. The server runs with GTM_RESEARCH_FIXTURES (offline fixture websites, same SSRF/robots policy) and the MOCK AI provider,
 * so everything produced here is labelled SIMULATED. No network and no AI credentials are used.
 */
test.describe.configure({ mode: "serial" });

async function newCompany(page: Page, name: string, website: string) {
  await page.goto("/companies"); await page.getByRole("button", { name: "New company" }).click();
  const d = page.getByRole("dialog"); await d.getByLabel("Company name").fill(name); await d.getByLabel("Website").fill(website); await d.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}
async function runResearch(page: Page, mode: "Quick research" | "Deep research" | "Refresh" = "Quick research") {
  await page.getByRole("tab", { name: "Research & evidence" }).click();
  await page.getByRole("button", { name: mode }).click();
  const d = page.getByRole("dialog"); await d.getByRole("button", { name: "Preview scope" }).click();
  await expect(d.getByLabel("Research scope preview")).toBeVisible();
  await d.getByRole("button", { name: /^Start \w+ research$/ }).click();
  await expect(page).toHaveURL(/\/research\/[0-9a-f-]{36}$/);
}
const settled = (page: Page, re = /^(Completed|Partially completed|Failed|Cache hit)$/) => expect(page.locator("span").filter({ hasText: re }).first()).toBeVisible({ timeout: 40_000 });

test("1. start company research: scope preview is honest, then a run executes with persisted stages", async ({ page }) => {
  await newCompany(page, "Acme Fixture", "https://acme-fixture.test");
  await page.getByRole("tab", { name: "Research & evidence" }).click(); await page.getByRole("button", { name: "Quick research" }).click();
  const d = page.getByRole("dialog"); await d.getByRole("button", { name: "Preview scope" }).click();
  const prev = d.getByLabel("Research scope preview"); await expect(prev.getByText("Simulated", { exact: true })).toBeVisible(); await expect(prev.getByText(/company homepage/)).toBeVisible(); await expect(prev.getByText(/No discovery objectives are configured/)).toBeVisible(); await expect(prev.getByText(/Up to 3 pages/)).toBeVisible();
  await d.getByRole("button", { name: "Start quick research" }).click();
  await expect(page).toHaveURL(/\/research\/[0-9a-f-]{36}$/); await expect(page.getByLabel("Research stages")).toBeVisible();
  await settled(page); await expect(page.getByText("Sources attempted").first()).toBeVisible(); await expect(page.getByText(/Accepted findings:/)).toBeVisible(); await expect(page.getByText("Research quality (internal heuristic)")).toBeVisible();
  await expect(page.getByText("Simulated").first()).toBeVisible();
});

test("2–3. view completed research and inspect an evidence source (sanitised text, excerpt, no HTML rendering)", async ({ page }) => {
  await page.goto("/companies?q=acme%20fixture"); await page.getByRole("link", { name: /Acme Fixture/ }).first().click();
  await page.getByRole("tab", { name: "Research & evidence" }).click(); await expect(page.getByText(/accepted finding\(s\)/)).toBeVisible();
  await page.getByRole("tab", { name: /^Findings/ }).click(); await expect(page.getByText("Simulated").first()).toBeVisible();
  await expect(page.locator("blockquote").first()).toBeVisible();
  const src = page.getByRole("link", { name: /Acme Fixture|About/ }).filter({ has: page.locator("svg") }).first(); await src.click();
  await expect(page).toHaveURL(/\/research\/sources\/[0-9a-f-]{36}$/); await expect(page.getByText("Sanitised plain text")).toBeVisible(); await expect(page.locator("pre")).toContainText("Acme Fixture");
  await expect(page.locator("pre")).not.toContainText("<nav>"); expect(await page.locator("script").evaluateAll((els) => els.filter((e) => e.textContent?.includes("window.secret")).length)).toBe(0);
});

test("4. verify one finding and reject another (who/when recorded; rejected disappears)", async ({ page }) => {
  await page.goto("/companies?q=acme%20fixture"); await page.getByRole("link", { name: /Acme Fixture/ }).first().click();
  await page.getByRole("tab", { name: "Research & evidence" }).click(); await page.getByRole("tab", { name: /^Findings/ }).click();
  const cards = page.locator("li[id^=finding-]"); const before = await cards.count(); expect(before).toBeGreaterThan(1);
  await cards.first().getByRole("button", { name: "Verify" }).click(); await expect(cards.first().getByText("Verified by you")).toBeVisible(); await expect(cards.first()).toContainText(/verified by local-user/i);
  const second = cards.nth(1); await second.getByRole("button", { name: "Reject" }).click(); await second.getByRole("button", { name: "Confirm reject" }).click();
  await expect(cards).toHaveCount(before - 1);
});

test("5. review conflicting evidence from two pasted sources and choose a preferred value without deleting either", async ({ page }) => {
  await page.goto("/companies?q=acme%20fixture"); await page.getByRole("link", { name: /Acme Fixture/ }).first().click();
  await page.getByRole("tab", { name: "Research & evidence" }).click(); await page.getByRole("tab", { name: "Paste evidence" }).click();
  for (const text of ["Acme Fixture operates in the retail industry across many regions and channels.", "Acme Fixture is a business that operates in the logistics industry across many regions."]) {
    await page.getByLabel("Pasted text").fill(text); await page.getByRole("button", { name: "Extract for review" }).click();
    await expect(page.getByText(/SIMULATED: the mock provider/)).toBeVisible(); await page.getByRole("button", { name: /^Apply \d+ selected/ }).click(); await expect(page.getByText(/Stored \d+ finding/)).toBeVisible();
  }
  await page.getByRole("tab", { name: /^Conflicts \(1\)/ }).click(); await expect(page.getByText(/Conflicting industry claims/)).toBeVisible();
  await page.getByRole("button", { name: "Prefer this value" }).first().click(); await expect(page.getByText("Preferred", { exact: true })).toBeVisible(); await expect(page.locator("li[id^=finding-]")).toHaveCount(2);
});

test("6–7. prospect personalisation view is honest about simulated evidence; Smart Paste review → apply", async ({ page }) => {
  await page.goto("/prospects"); await page.getByRole("button", { name: "Quick add prospect" }).click();
  const d = page.getByRole("dialog"); await d.getByLabel(/Company name/).fill("Acme Fixture"); await d.getByLabel("Website or domain").fill("acme-fixture.test"); await d.getByLabel(/^Email/).fill("priya@acme-fixture.test"); await d.getByLabel("Name (if known)").fill("Priya Rao"); await d.getByRole("button", { name: "Save & open profile" }).click();
  await expect(page.getByRole("heading", { name: "Priya Rao" })).toBeVisible(); await page.getByRole("tab", { name: "Intelligence" }).click();
  await expect(page.getByText("Outreach readiness (Phase 4)")).toBeVisible(); await expect(page.getByText(/All evidence is SIMULATED/)).toBeVisible(); await expect(page.getByText(/NOT blocked|No usable personalisation evidence/).first()).toBeVisible();
  await page.getByLabel("Pasted text").fill("Priya Rao leads demand generation at Acme Fixture and oversees the content team. She said that automation helps her team plan campaigns.");
  await page.getByRole("button", { name: "Extract for review" }).click(); await expect(page.getByText(/SIMULATED: the mock provider/)).toBeVisible(); await expect(page.getByRole("checkbox").first()).toBeChecked();
  await page.getByRole("button", { name: /^Apply \d+ selected/ }).click(); await expect(page.getByText(/user-supplied and unverified/)).toBeVisible(); await expect(page.getByText("Individual-specific evidence (", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Quick research" }).click(); const dd = page.getByRole("dialog"); await dd.getByRole("button", { name: "Preview scope" }).click(); await expect(dd.getByText(/Existing research is still fresh|Up to/)).toBeVisible(); await dd.getByRole("button", { name: /^Start \w+ research$/ }).click();
  await expect(page).toHaveURL(/\/research\/[0-9a-f-]{36}$/); await settled(page);
  await page.goBack(); await page.goBack().catch(() => undefined); await page.goto("/prospects"); await page.getByRole("link", { name: /Priya Rao/ }).first().click(); await page.getByRole("tab", { name: "Intelligence" }).click();
  await expect(page.getByText(/Company-level|Individual-specific/).first()).toBeVisible();
});

test("8. refresh a selected research category", async ({ page }) => {
  await page.goto("/companies?q=acme%20fixture"); await page.getByRole("link", { name: /Acme Fixture/ }).first().click();
  await page.getByRole("tab", { name: "Research & evidence" }).click(); await page.getByRole("button", { name: "Refresh" }).click();
  const d = page.getByRole("dialog"); await d.getByLabel(/Optional focus/).fill("recent business signals"); await d.getByRole("button", { name: "Preview scope" }).click(); await expect(d.getByLabel("Research scope preview")).toBeVisible();
  await d.getByRole("button", { name: "Start refresh research" }).click(); await expect(page).toHaveURL(/\/research\/[0-9a-f-]{36}$/); await settled(page, /^(Completed|Partially completed|Cache hit)$/);
  await expect(page.getByText("refresh", { exact: true }).first()).toBeVisible();
});

test("9. a failed run can be retried (new linked run; failed sources are reported)", async ({ page }) => {
  await newCompany(page, "Down Fixture", "https://down-fixture.test"); await runResearch(page);
  await settled(page, /^Failed$/); await expect(page.getByText(/No source could be retrieved/).first()).toBeVisible();
  const url = page.url(); await page.getByRole("button", { name: /Retry/ }).click(); await expect(page).not.toHaveURL(url); await settled(page, /^(Failed|Partially completed)$/);
  await page.goto("/research"); await expect(page.getByRole("link", { name: "Down Fixture" })).toHaveCount(2);
});

test("10. configure the AI provider without exposing secrets", async ({ page }) => {
  await page.goto("/settings"); await expect(page.getByText("AI provider").first()).toBeVisible(); await expect(page.getByText("Not set", { exact: true })).toBeVisible();
  await page.getByLabel("Provider").selectOption("gemini"); await page.getByLabel("Gemini model").fill("some-model"); await page.getByRole("button", { name: "Save provider" }).click(); await expect(page.getByText("Saved.")).toBeVisible();
  await page.getByRole("button", { name: "Test connection" }).click(); await expect(page.getByText("GEMINI_API_KEY is not set on the server.")).toBeVisible();
  const html = await page.content(); expect(html).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/); expect(html).not.toMatch(/GEMINI_API_KEY=[A-Za-z0-9_.-]{12,}/);   // the setup help shows a placeholder, never a value
  await page.goto("/companies?q=acme%20fixture"); await page.getByRole("link", { name: /Acme Fixture/ }).first().click(); await page.getByRole("tab", { name: "Research & evidence" }).click(); await page.getByRole("button", { name: "Quick research" }).click();
  const d = page.getByRole("dialog"); await d.getByRole("button", { name: "Preview scope" }).click(); await expect(d.getByText(/GEMINI_API_KEY is not set/)).toBeVisible(); await expect(d.getByRole("button", { name: /^Start \w+ research$/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.goto("/settings"); await page.getByLabel("Provider").selectOption("mock"); await page.getByRole("button", { name: "Save provider" }).click(); await expect(page.getByText("Saved.")).toBeVisible();
  await page.getByLabel("Quick research: max pages").fill("3"); await page.getByRole("button", { name: "Save research settings" }).click(); await expect(page.getByText("Research settings saved.")).toBeVisible();
});
