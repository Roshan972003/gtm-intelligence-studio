import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 4 journeys. The server runs with the MOCK AI provider, so every draft is labelled SIMULATED (templated text – NOT evidence of real writing quality).
 * Fixture websites provide evidence; nothing is sent and nothing leaves the machine.
 */
test.describe.configure({ mode: "serial" });
const errors: string[] = [];
test.beforeEach(({ page }) => { page.on("console", (m) => { if (m.type() === "error" && !/caret-color|WebSocket|HMR|Failed to load resource|favicon/i.test(m.text())) errors.push(m.text()); }); page.on("pageerror", (e) => errors.push(e.message)); });

const ids: Record<string, string> = {};
async function quickAdd(page: Page, f: { name: string; email: string; linkedin?: string; title?: string }) {
  await page.goto("/prospects"); await page.getByRole("button", { name: "Quick add prospect" }).click(); const d = page.getByRole("dialog");
  await d.getByLabel(/Company name/).fill("Acme Fixture"); await d.getByLabel("Website or domain").fill("acme-fixture.test"); await d.getByLabel(/^Email/).fill(f.email); if (f.linkedin) await d.getByLabel(/LinkedIn URL/).fill(f.linkedin);
  await d.getByLabel("Name (if known)").fill(f.name); await d.getByLabel("Designation (if known)").fill(f.title ?? "Head of Marketing");
  const use = d.getByRole("button", { name: "Use existing" }); if (await use.isVisible({ timeout: 1500 }).catch(() => false)) await use.click();
  await d.getByRole("button", { name: "Save & open profile" }).click(); await expect(page).toHaveURL(/\/prospects\/[0-9a-f-]{36}/, { timeout: 15_000 }); ids[f.name] = page.url().split("/").pop()!.split("?")[0];
}
const studio = (page: Page, who: string, q = "") => page.goto(`/outreach?prospect=${ids[who]}${q}`);
const options = async (page: Page) => { await page.getByRole("button", { name: "Options" }).click(); return page.getByRole("dialog", { name: "Options & context" }); };
const details = async (page: Page, tab?: string) => { await page.getByRole("button", { name: "Details" }).click(); const d = page.getByRole("dialog", { name: /Details/ }); if (tab) await d.getByRole("tab", { name: tab }).click(); return d; };
const alts = async (page: Page) => { const b = page.getByRole("button", { name: /^(Show) \d+ other version/ }); if (await b.isVisible().catch(() => false)) await b.click(); };
const pick = async (page: Page, re: RegExp) => { await alts(page); const o = page.getByRole("listbox", { name: "Variations" }).getByRole("option", { name: re }).first(); await o.click(); await expect(page.getByLabel("Message workspace")).not.toHaveAttribute("aria-busy", "true"); await expect(o).toHaveAttribute("aria-selected", "true"); };
const generateFromOptions = async (page: Page, opts: { linkedin?: boolean; force?: boolean } = {}) => {
  const panel = await options(page);
  if (opts.linkedin) { await panel.getByLabel("LinkedIn connection note").check(); await panel.getByLabel("LinkedIn first message").check(); await panel.getByLabel("Email", { exact: true }).uncheck(); }
  if (opts.force) await panel.getByLabel("Regenerate (bypass cache)").check();
  await panel.getByRole("button", { name: /^Generate/ }).click();
};

test("0. setup: company research (simulated, offline fixtures), prospects and a sender profile", async ({ page }) => {
  await page.goto("/companies?q=acme%20fixture");
  if (!(await page.getByRole("link", { name: /Acme Fixture/ }).first().isVisible().catch(() => false))) {
    await page.goto("/companies"); await page.getByRole("button", { name: "New company" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Company name").fill("Acme Fixture"); await d.getByLabel("Website").fill("https://acme-fixture.test"); await d.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("tab", { name: "Research & evidence" }).click(); await page.getByRole("button", { name: "Quick research" }).click(); const r = page.getByRole("dialog"); await r.getByRole("button", { name: "Preview scope" }).click(); await r.getByRole("button", { name: /^Start \w+ research$/ }).click();
    await expect(page.locator("span").filter({ hasText: /^(Completed|Partially completed)$/ }).first()).toBeVisible({ timeout: 40_000 });
  }
  await quickAdd(page, { name: "Priya Rao", email: "priya.rao@acme-fixture.test", linkedin: "https://www.linkedin.com/in/priya-rao-fixture" });
  await quickAdd(page, { name: "Lee Chan", email: "lee.chan@acme-fixture.test", title: "Demand Generation Lead" });
  await quickAdd(page, { name: "Dana Cole", email: "dana.cole@acme-fixture.test", title: "Content Lead" });
  await quickAdd(page, { name: "Evan Ross", email: "evan.ross@acme-fixture.test", title: "Marketing Operations" });
  await page.goto("/settings"); await page.getByRole("button", { name: "Add sender" }).click(); const f = page.getByRole("form", { name: "Sender profile form" });
  await f.getByLabel("Profile label").fill("Main"); await f.getByLabel("Sender name").fill("Sam Rivera"); await f.getByLabel("Designation").fill("Founder"); await f.getByLabel("Organisation").fill("Signal Lab"); await f.getByRole("button", { name: "Save sender profile" }).click();
  await expect(page.getByText("Sam Rivera · Founder · Signal Lab")).toBeVisible();
});

test("H. Home: one form researches and generates (reuses the contact and cached research), with honest progress and demo labelling", async ({ page }) => {
  await page.goto("/"); await expect(page.getByRole("heading", { name: "Who do you want to reach?" })).toBeVisible(); await expect(page.getByText(/Demo mode/)).toBeVisible();
  const f = page.getByRole("form", { name: "Research and generate outreach" }); await f.getByLabel("Company name or website").fill("acme-fixture.test"); await f.getByLabel("Recipient email").fill("fiona.kim@acme-fixture.test"); await f.getByRole("button", { name: "Add name, LinkedIn or context" }).click(); await f.getByLabel("Name (optional)").fill("Fiona Kim");
  await f.getByRole("button", { name: "Research & Generate Outreach" }).click(); await expect(page).toHaveURL(/\/outreach\?prospect=[0-9a-f-]{36}/); ids["Fiona Kim"] = new URL(page.url()).searchParams.get("prospect")!;
  await expect(page.getByTestId("verdict")).toBeVisible({ timeout: 45_000 }); await expect(page.getByLabel("Recipient-facing preview")).toContainText("Hi Fiona"); await expect(page.getByText(/simulated/i).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toBeVisible(); await expect(page.getByRole("button", { name: "Copy email" })).toBeVisible();
});

test("1. generate a personalised email from the Studio empty state (message first; evidence and scores are tucked away)", async ({ page }) => {
  await studio(page, "Priya Rao"); await expect(page.getByText("No drafts yet")).toBeVisible(); await expect(page.getByText("DRY_RUN", { exact: false }).first()).toBeVisible();
  await page.getByRole("button", { name: "Generate outreach" }).click(); await expect(page.getByTestId("verdict")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Recipient-facing preview")).toContainText("Hi Priya"); await expect(page.getByLabel("Recipient-facing preview")).toContainText("Sam Rivera"); await expect(page.getByText(/simulated/i).first()).toBeVisible();
  await expect(page.getByText(/\/100/)).toHaveCount(0);   // scoring lives in Details, not on the page
  await page.getByRole("button", { name: /Show 2 other versions/ }).click(); await expect(page.getByRole("listbox", { name: "Variations" }).getByRole("option")).toHaveCount(3);
  const d = await details(page); await expect(d.getByText(/\/100/).first()).toBeVisible(); await expect(d.getByText(/Internal heuristic/).first()).toBeVisible();
});

test("2. generate LinkedIn messages via Options (own tab, character counts)", async ({ page }) => {
  await studio(page, "Priya Rao"); await generateFromOptions(page, { linkedin: true });
  await page.getByRole("tab", { name: /^LinkedIn/ }).click(); await expect(page.getByLabel("Recipient-facing preview")).toBeVisible({ timeout: 30_000 });
  await alts(page); await page.getByRole("listbox", { name: "Variations" }).getByRole("option", { name: /LinkedIn connection note/ }).click(); await expect(page.getByText(/\/300 characters/)).toBeVisible(); await expect(page.getByLabel("Recipient-facing preview")).not.toContainText("Subject");
});

test("3. compare versions side by side", async ({ page }) => {
  await studio(page, "Priya Rao"); await page.getByRole("tab", { name: /^Email/ }).click(); await page.getByText("More ▾").click(); await page.getByRole("button", { name: "Compare versions" }).click(); const c = page.getByTestId("compare");
  await expect(c.getByRole("columnheader")).toHaveCount(4); await expect(c.getByText("Opening approach")).toBeVisible(); await expect(c.getByText(/score is one input/i)).toBeVisible();
  await c.getByRole("button", { name: "Prefer this" }).first().click(); await expect(c.getByText("Preferred variation saved.")).toBeVisible();
});

test("4. clicking a sentence opens the evidence behind it", async ({ page }) => {
  await studio(page, "Priya Rao"); await page.getByRole("tab", { name: /^Email/ }).click(); await page.locator("[data-claim-index]").nth(1).click();
  const d = page.getByRole("dialog", { name: /Details/ }); await expect(d.getByTestId("claim-inspector")).toBeVisible(); await d.getByRole("tab", { name: "Claims & evidence" }).click(); await expect(d.getByText(/Instruction compliance/i).first()).toBeVisible();
});

test("5–6. choose a discovery question and add one-off instructions; regeneration records them", async ({ page }) => {
  await studio(page, "Priya Rao"); const panel = await options(page);
  await panel.getByLabel("…or write your own primary question").fill("What does your Monday campaign planning look like?"); await panel.getByLabel("Temporary instructions (this generation only)").fill("Keep it under 90 words."); await panel.getByRole("button", { name: "Re-check" }).click();
  await expect(panel.getByTestId("readiness-badge")).toBeVisible(); await panel.getByLabel("Regenerate (bypass cache)").check(); await panel.getByRole("button", { name: /^Generate/ }).click();
  await expect(page.getByLabel("Recipient-facing preview")).toContainText("Monday campaign planning", { timeout: 30_000 });
  const d = await details(page, "Claims & evidence"); await expect(d.getByText(/temporary instructions used/i)).toBeVisible();
});

test("7–8. manual edit, then a plain-language AI edit – each a new version, previous versions kept", async ({ page }) => {
  await studio(page, "Priya Rao"); await pick(page, /Email 2/); await page.getByRole("button", { name: "Edit", exact: true }).click();
  const ta = page.getByLabel("Message", { exact: true }); await ta.fill((await ta.inputValue()) + "\nP.S. Happy to share what I learn."); await page.getByRole("button", { name: "Save changes" }).click(); await expect(page.getByText(/^Saved/)).toBeVisible();
  await page.getByLabel("Tell the AI what to change").fill("make it shorter please"); await page.getByRole("button", { name: "Apply" }).click(); await expect(page.getByText(/^Updated/)).toBeVisible({ timeout: 20_000 });
  const d = await details(page, "Versions"); await expect(d.getByText("Your edit", { exact: true })).toBeVisible(); await expect(d.getByText("AI edit", { exact: true })).toBeVisible(); await expect(d.getByRole("button", { name: "Restore" }).first()).toBeVisible();
});

test("9–10. approve, copy, record a manual send; a later edit cancels the approval", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await studio(page, "Priya Rao"); await pick(page, /Email 3/);
  await page.getByRole("button", { name: "Approve", exact: true }).click(); const d = page.getByRole("dialog"); await expect(d.getByText("Priya Rao")).toBeVisible(); await expect(d.getByText(/does NOT send anything/)).toBeVisible();
  if (await d.getByLabel(/I have read the warnings/).isVisible().catch(() => false)) { await d.getByLabel(/I have read the warnings/).check(); await d.getByLabel(/Reason for accepting/).fill("Checked against the About page"); }
  await d.getByRole("button", { name: /Approve \(nothing is sent\)/ }).click(); await expect(page.getByTestId("verdict")).toContainText("Approved");
  await page.getByRole("button", { name: "Copy email" }).click(); await expect(page.getByText("Copied", { exact: true }).first()).toBeVisible(); expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Hi Priya");
  await page.getByText("More ▾").click(); await page.getByRole("button", { name: /I sent this myself/ }).click(); const s = page.getByRole("dialog"); await s.getByLabel(/I sent this message myself/).check(); await s.getByRole("button", { name: "Record as manually sent" }).click();
  await expect(page.getByText("Reported sent manually")).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click(); const ta = page.getByLabel("Message", { exact: true }); await ta.fill((await ta.inputValue()).replace("Hi Priya", "Hello Priya")); await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(/earlier approval was cancelled/)).toBeVisible(); await expect(page.getByTestId("verdict")).not.toContainText("Approved");
  const dd = await details(page, "Versions"); await expect(dd.getByText(/invalidated/).first()).toBeVisible();
});

test("11. a suppressed contact is blocked: no draft can be generated or approved", async ({ page }) => {
  await page.goto(`/prospects/${ids["Priya Rao"]}`); await page.getByRole("button", { name: "Mark do not contact…" }).click(); await page.locator("form textarea").last().fill("Asked to stop in writing"); await page.getByRole("button", { name: "Suppress contact" }).click(); await expect(page.getByText("Suppressed – do not contact")).toBeVisible();
  await studio(page, "Priya Rao"); await expect(page.getByTestId("blocked-note")).toContainText(/Suppressed/); const o = await options(page); await expect(o.getByTestId("readiness-badge")).toHaveText("Blocked"); await expect(o.getByRole("button", { name: /^Generate/ })).toBeDisabled(); await page.getByRole("button", { name: "Close" }).click();
  await pick(page, /Email 3/); await page.getByRole("button", { name: "Approve", exact: true }).click(); const dlg = page.getByRole("dialog"); if (await dlg.getByLabel(/I have read the warnings/).isVisible().catch(() => false)) { await dlg.getByLabel(/I have read the warnings/).check(); await dlg.getByLabel(/Reason for accepting/).fill("trying anyway"); }
  await dlg.getByRole("button", { name: /Approve \(nothing is sent\)/ }).click(); await expect(dlg.getByRole("alert")).toContainText(/suppressed/i);
});

test("12. unresolved mandatory instruction conflicts block generation with an explanation", async ({ page }) => {
  await page.goto(`/prospects/${ids["Lee Chan"]}`); await page.getByRole("tab", { name: /Instructions/ }).click();
  for (const [t, d] of [["Short", "Always keep emails under 60 words."], ["Long", "Never keep emails under 60 words."]]) { await page.getByRole("button", { name: "Add", exact: true }).click(); await page.getByLabel("Title").fill(t); await page.getByPlaceholder(/A clear, testable rule/).fill(d); await page.getByLabel("Classification").selectOption("mandatory"); await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByText(t, { exact: true }).first()).toBeVisible(); }
  await studio(page, "Lee Chan"); await expect(page.getByTestId("blocked-note")).toBeVisible(); await expect(page.getByRole("button", { name: "Generate outreach" })).toBeDisabled(); const o = await options(page); await expect(o.getByText(/Generation blocked/)).toBeVisible();
});

test("13. bulk draft generation for a small batch (preview, confirm, progress; blocked contacts skipped)", async ({ page }) => {
  await page.goto("/outreach/bulk"); for (const n of ["Dana Cole", "Evan Ross", "Lee Chan"]) await page.getByLabel(new RegExp(n)).check();
  await page.getByRole("button", { name: /Preview readiness/ }).click(); const p = page.getByTestId("bulk-preview"); await expect(p).toContainText("Estimated AI requests"); await expect(p).toContainText("Blocked");
  await p.getByLabel(/I confirm: generate drafts for 2/).check(); await p.getByRole("button", { name: "Generate drafts" }).click();
  const prog = page.getByTestId("bulk-progress"); await expect(prog).toContainText(/Completed|Partially completed/, { timeout: 40_000 }); await expect(prog).toContainText("Blocked");
  await page.goto("/outreach/library"); await expect(page.getByTestId("library-row").filter({ hasText: "Dana Cole" }).first()).toBeVisible(); await expect(page.getByTestId("library-row").filter({ hasText: "Lee Chan" })).toHaveCount(0);
});

test("14. library filters, CSV export, and the simplified navigation", async ({ page }) => {
  await page.goto("/outreach/library?channel=linkedin"); await expect(page.getByTestId("library-row").first()).toContainText("Priya Rao"); await page.goto("/outreach/library?q=Evan"); await expect(page.getByTestId("library-row").first()).toContainText("Evan Ross");
  const href = await page.getByTestId("library-row").first().getByRole("link", { name: "Open" }).getAttribute("href"); const res = await page.request.get(`/api/outreach/export?ids=${new URL(href!, "http://x").searchParams.get("draft")}`); expect(res.status()).toBe(200); expect(res.headers()["content-type"]).toContain("text/csv");
  const nav = page.getByRole("navigation", { name: "Primary" }); for (const n of ["Home", "Contacts", "Outreach", "Inbox", "Insights", "AI Chat", "AI Instructions", "Settings"]) await expect(nav.getByRole("link", { name: new RegExp(`^${n}`) })).toBeVisible(); await expect(nav.getByRole("link")).toHaveCount(8);
  await page.goto("/experiments"); await expect(page.getByText(/Not implemented/).first()).toBeVisible();   // unbuilt modules stay honest
});

test("15. drafts persist after reload; Prospect 360 and Company 360 show outreach history", async ({ page }) => {
  await studio(page, "Evan Ross"); await page.reload(); await expect(page.getByTestId("verdict")).toBeVisible();
  await page.goto(`/prospects/${ids["Evan Ross"]}`); await page.getByRole("tab", { name: "Outreach" }).click(); await expect(page.getByTestId("prospect-outreach")).toContainText("Draft history");
  await page.goto("/companies?q=acme%20fixture"); await page.getByRole("link", { name: /Acme Fixture/ }).first().click(); await page.getByRole("tab", { name: "Outreach" }).click(); await expect(page.getByTestId("company-outreach")).toContainText("Prospects with drafts");
});

test("16. AI Instructions simple view; copilot proposals never applied silently; mobile has no horizontal overflow; no console errors", async ({ page }) => {
  await page.goto("/instructions"); await expect(page.getByTestId("simple-instructions")).toBeVisible(); await page.getByLabel("How should messages be written?").fill("Plain, warm and brief."); await expect(page.getByText(/Draft saved/)).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: /Advanced: structured rules/ }).click(); await expect(page.getByRole("tab", { name: /Versions/ })).toBeVisible();
  await studio(page, "Evan Ross"); const d = await details(page, "Ask AI"); await d.getByRole("button", { name: "What can we remove to make it shorter?" }).click(); await expect(d.getByText("Proposed change – not applied")).toBeVisible({ timeout: 20_000 });
  await d.getByRole("button", { name: "Apply revision" }).first().click(); await expect(d.getByText("Applied as a new version")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 }); for (const u of ["/", `/outreach?prospect=${ids["Evan Ross"]}`, "/outreach/library", "/outreach/bulk", "/outreach", "/instructions", "/prospects"]) { await page.goto(u); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), u).toBe(true); }
  expect(errors, errors.join("\n")).toEqual([]);
});
