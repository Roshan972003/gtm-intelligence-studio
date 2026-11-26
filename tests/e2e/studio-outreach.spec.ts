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
const pick = async (page: Page, re: RegExp) => { const o = page.getByRole("listbox", { name: "Variations" }).getByRole("option", { name: re }).first(); await o.click(); await expect(page.getByTestId("message-panel").locator("..")).not.toHaveAttribute("aria-busy", "true"); await expect(o).toHaveAttribute("aria-selected", "true"); };
const generate = async (page: Page, opts: { linkedin?: boolean; force?: boolean } = {}) => {
  const panel = page.getByTestId("context-panel");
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

test("1. generate a personalised email (readiness → evidence → draft, labelled simulated, nothing sent)", async ({ page }) => {
  await studio(page, "Priya Rao");
  await expect(page.getByTestId("readiness-badge")).toHaveText(/Ready/); await expect(page.getByText(/Eligible evidence \(\d+\)/)).toBeVisible(); await expect(page.getByText("DRY_RUN · nothing is sent")).toBeVisible();
  await generate(page); await expect(page.getByRole("listbox", { name: "Variations" }).getByRole("option", { name: /Email 1/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("message-panel").getByText("Simulated").first()).toBeVisible(); await expect(page.getByLabel("Recipient-facing preview")).toContainText("Hi Priya"); await expect(page.getByLabel("Recipient-facing preview")).toContainText("Sam Rivera");
  await expect(page.getByTestId("intel-panel").getByText(/\/100/).first()).toBeVisible(); await expect(page.getByText(/Internal heuristic/).first()).toBeVisible();
  await expect(page.getByRole("listbox", { name: "Variations" }).getByRole("option")).toHaveCount(3);   // three materially different variations by default
});

test("2. generate a LinkedIn message (connection note + first message, character counts, not an email copy)", async ({ page }) => {
  await studio(page, "Priya Rao"); await generate(page, { linkedin: true });
  await page.getByRole("tab", { name: /^LinkedIn/ }).click(); await expect(page.getByRole("listbox", { name: "Variations" }).getByRole("option", { name: /LinkedIn connection note/ })).toBeVisible({ timeout: 30_000 }); await expect(page.getByRole("listbox", { name: "Variations" }).getByRole("option", { name: /LinkedIn message/ })).toBeVisible();
  await page.getByRole("listbox", { name: "Variations" }).getByRole("option", { name: /LinkedIn connection note/ }).click(); await expect(page.getByText(/\/300 chars/)).toBeVisible(); await expect(page.getByLabel("Recipient-facing preview")).not.toContainText("Subject");
});

test("3. compare variations side by side (differences highlighted, selection is a human choice)", async ({ page }) => {
  await studio(page, "Priya Rao"); await page.getByRole("button", { name: "Compare variations" }).click(); const c = page.getByTestId("compare");
  await expect(c.getByRole("columnheader")).toHaveCount(4); await expect(c.getByText("Opening approach")).toBeVisible(); await expect(c.getByText(/score is one input/i)).toBeVisible();
  await c.getByRole("button", { name: "Prefer this" }).first().click(); await expect(c.getByText("Preferred variation saved.")).toBeVisible();
});

test("4. inspect the evidence behind a claim in the email preview", async ({ page }) => {
  await studio(page, "Priya Rao"); await page.getByRole("tab", { name: "Email" }).click(); await pick(page, /Email 1/);
  const claim = page.locator("[data-claim-index]").nth(1); await claim.click(); await expect(page.getByTestId("claim-inspector")).toBeVisible(); await expect(page.getByTestId("claim-inspector")).toContainText(/Claim inspector/);
  await page.getByRole("tab", { name: "Claims & evidence" }).click(); await expect(page.getByText(/Instruction compliance/i).first()).toBeVisible(); await expect(page.getByText(/Research references are internal only|internal only/i).first()).toBeVisible();
});

test("5–6. choose a discovery question and add temporary instructions; regeneration records them", async ({ page }) => {
  await studio(page, "Priya Rao"); const panel = page.getByTestId("context-panel");
  await panel.getByLabel("…or write your own primary question").fill("What does your Monday campaign planning look like?"); await panel.getByLabel("Temporary instructions (this generation only)").fill("Keep it under 90 words."); await panel.getByRole("button", { name: "Re-check" }).click();
  await expect(panel.getByTestId("readiness-badge")).toBeVisible(); await generate(page, { force: true });
  await expect(page.getByLabel("Recipient-facing preview")).toContainText("Monday campaign planning", { timeout: 30_000 });
  await page.getByRole("tab", { name: "Claims & evidence" }).click(); await expect(page.getByText(/temporary instructions used/i)).toBeVisible();
});

test("7–8. manual edit, then an AI-assisted rewrite – each a new version, previous versions kept", async ({ page }) => {
  await studio(page, "Priya Rao"); await pick(page, /Email 2/); await page.getByRole("button", { name: /^Edit$/ }).click();
  const ta = page.getByLabel("Message (plain text)"); await ta.fill((await ta.inputValue()) + "\nP.S. Happy to share what I learn."); await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText(/Saved as a new version/)).toBeVisible();
  await page.getByRole("button", { name: "Shorter" }).click().catch(async () => page.getByRole("button", { name: "Make it shorter" }).click()); await expect(page.getByText(/New version created|Make it shorter: new version created/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("tab", { name: "Versions" }).click(); const ip = page.getByTestId("intel-panel"); await expect(ip.getByText("Your edit", { exact: true })).toBeVisible(); await expect(ip.getByText("AI edit", { exact: true })).toBeVisible(); await expect(page.getByRole("button", { name: "Restore" }).first()).toBeVisible();
});

test("9–10. approve an eligible draft, copy it, record a manual send; any later edit invalidates the approval", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await studio(page, "Priya Rao"); await pick(page, /Email 3/);
  await page.getByRole("button", { name: "Review & approve" }).click(); const d = page.getByRole("dialog"); await expect(d.getByText("Priya Rao")).toBeVisible(); await expect(d.getByText(/does NOT send anything/)).toBeVisible();
  if (await d.getByLabel(/I have read the warnings/).isVisible().catch(() => false)) { await d.getByLabel(/I have read the warnings/).check(); await d.getByLabel(/Reason for accepting/).fill("Checked against the About page"); }
  await d.getByRole("button", { name: /Approve \(nothing is sent\)/ }).click(); await expect(page.getByText("Approval valid for this exact text")).toBeVisible();
  await page.getByRole("button", { name: "Complete message" }).click(); await expect(page.getByText("Copied", { exact: true }).first()).toBeVisible(); expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Hi Priya");
  await page.getByRole("button", { name: /I sent this manually/ }).click(); const s = page.getByRole("dialog"); await s.getByLabel(/I sent this message myself/).check(); await s.getByRole("button", { name: "Record as manually sent" }).click();
  await page.getByRole("tab", { name: "Versions" }).click(); await expect(page.getByText(/Reported sent manually/).first()).toBeVisible(); await expect(page.getByText(/This app has not sent anything|Nothing recorded/)).toHaveCount(0);
  await page.getByRole("button", { name: /^Edit$/ }).click(); const ta = page.getByLabel("Message (plain text)"); await ta.fill((await ta.inputValue()).replace("Hi Priya", "Hello Priya")); await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("Approval valid for this exact text")).toHaveCount(0); await expect(page.getByText(/approval was invalidated/)).toBeVisible();
  await page.getByRole("tab", { name: "Versions" }).click(); await expect(page.getByText(/invalidated/).first()).toBeVisible();
});

test("11. a suppressed prospect is blocked: no draft can be generated", async ({ page }) => {
  await page.goto(`/prospects/${ids["Priya Rao"]}`); await page.getByRole("button", { name: "Mark do not contact…" }).click(); await page.locator("form textarea").last().fill("Asked to stop in writing"); await page.getByRole("button", { name: "Suppress contact" }).click(); await expect(page.getByText("Suppressed – do not contact")).toBeVisible();
  await studio(page, "Priya Rao"); await expect(page.getByTestId("readiness-badge")).toHaveText("Blocked"); await expect(page.getByTestId("context-panel").getByText(/Suppressed – no actionable outreach/)).toBeVisible();
  await expect(page.getByTestId("context-panel").getByRole("button", { name: /^Generate/ })).toBeDisabled();
  await pick(page, /Email 3/); await page.getByRole("button", { name: "Review & approve" }).click(); const dlg = page.getByRole("dialog"); if (await dlg.getByLabel(/I have read the warnings/).isVisible().catch(() => false)) { await dlg.getByLabel(/I have read the warnings/).check(); await dlg.getByLabel(/Reason for accepting/).fill("trying anyway"); }
  await dlg.getByRole("button", { name: /Approve \(nothing is sent\)/ }).click(); await expect(dlg.getByRole("alert")).toContainText(/suppressed/i);
});

test("12. unresolved mandatory instruction conflicts block generation with an actionable explanation", async ({ page }) => {
  await page.goto(`/prospects/${ids["Lee Chan"]}`); await page.getByRole("tab", { name: /Instructions/ }).click();
  for (const [t, d] of [["Short", "Always keep emails under 60 words."], ["Long", "Never keep emails under 60 words."]]) { await page.getByRole("button", { name: "Add", exact: true }).click(); await page.getByLabel("Title").fill(t); await page.getByPlaceholder(/A clear, testable rule/).fill(d); await page.getByLabel("Classification").selectOption("mandatory"); await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByText(t, { exact: true }).first()).toBeVisible(); }
  await studio(page, "Lee Chan"); await expect(page.getByTestId("readiness-badge")).toHaveText("Blocked"); await expect(page.getByText(/Generation blocked/)).toBeVisible(); await expect(page.getByTestId("context-panel").getByRole("button", { name: /^Generate/ })).toBeDisabled();
});

test("13. bulk draft generation for a small batch (preview → confirm → persisted progress; blocked prospects skipped)", async ({ page }) => {
  await page.goto("/outreach/bulk"); for (const n of ["Dana Cole", "Evan Ross", "Lee Chan"]) await page.getByLabel(new RegExp(n)).check();
  await page.getByRole("button", { name: /Preview readiness/ }).click(); const p = page.getByTestId("bulk-preview"); await expect(p).toContainText("Estimated AI requests"); await expect(p).toContainText("Blocked");
  await p.getByLabel(/I confirm: generate drafts for 2/).check(); await p.getByRole("button", { name: "Generate drafts" }).click();
  const prog = page.getByTestId("bulk-progress"); await expect(prog).toContainText(/Completed|Partially completed/, { timeout: 40_000 }); await expect(prog).toContainText("Blocked"); await expect(prog).toContainText(/never approved or sent automatically|never be approved/i);
  await page.goto("/outreach/library"); await expect(page.getByTestId("library-row").filter({ hasText: "Dana Cole" }).first()).toBeVisible(); await expect(page.getByTestId("library-row").filter({ hasText: "Lee Chan" })).toHaveCount(0);
});

test("14. library: filters, copy actions and CSV export; overview shows real counts", async ({ page }) => {
  await page.goto("/outreach/library?channel=linkedin"); await expect(page.getByTestId("library-row").first()).toContainText("Priya Rao"); await page.goto("/outreach/library?q=Evan"); await expect(page.getByTestId("library-row").first()).toContainText("Evan Ross");
  await page.getByLabel(/Select draft for Evan Ross/).first().check(); await expect(page.getByText("Exporting is not sending.")).toBeVisible();
  const res = await page.request.get(`/api/outreach/export?ids=${await page.getByTestId("library-row").first().getByRole("link", { name: "Open" }).getAttribute("href").then((h) => new URL(h!, "http://x").searchParams.get("draft"))}`); expect(res.status()).toBe(200); expect(res.headers()["content-type"]).toContain("text/csv");
  await page.goto("/"); await expect(page.getByText("Reply rate, conversion rate and discovery outcomes are unavailable")).toBeVisible(); await expect(page.getByText(/simulated draft\(s\)/)).toBeVisible();
});

test("15. drafts persist after reload; Prospect 360 and Company 360 show real outreach history", async ({ page }) => {
  await studio(page, "Evan Ross"); await page.reload(); await expect(page.getByRole("listbox", { name: "Variations" }).getByRole("option", { name: /Email 1/ })).toBeVisible();
  await page.goto(`/prospects/${ids["Evan Ross"]}`); await page.getByRole("tab", { name: "Outreach" }).click(); await expect(page.getByTestId("prospect-outreach")).toContainText("Draft history"); await expect(page.getByTestId("prospect-outreach").getByRole("link", { name: "Generate outreach package" })).toBeVisible();
  await page.goto("/companies?q=acme%20fixture"); await page.getByRole("link", { name: /Acme Fixture/ }).first().click(); await page.getByRole("tab", { name: "Outreach" }).click(); await expect(page.getByTestId("company-outreach")).toContainText("Prospects with drafts");
});

test("16. writing copilot: proposals are never applied silently; mobile layout has no horizontal overflow; no console errors", async ({ page }) => {
  await studio(page, "Evan Ross"); await page.getByRole("tab", { name: "Copilot" }).click(); const co = page.getByTestId("copilot-panel");
  await co.getByRole("button", { name: "What can we remove to make it shorter?" }).click(); await expect(co.getByText("Proposed change – not applied")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("tab", { name: "Intelligence" }).click(); await page.getByRole("tab", { name: "Versions" }).click(); const before = await page.getByRole("button", { name: "Restore" }).count();
  await page.getByRole("tab", { name: "Copilot" }).click(); await co.getByRole("button", { name: "Apply revision" }).first().click(); await expect(co.getByText("Applied as a new version")).toBeVisible();
  await page.getByRole("tab", { name: "Intelligence" }).click(); await page.getByRole("tab", { name: "Versions" }).click(); expect(await page.getByRole("button", { name: "Restore" }).count()).toBeGreaterThan(before);
  await page.setViewportSize({ width: 375, height: 812 }); for (const u of [`/outreach?prospect=${ids["Evan Ross"]}`, "/outreach/library", "/outreach/bulk", "/outreach"]) { await page.goto(u); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), u).toBe(true); }
  expect(errors, errors.join("\n")).toEqual([]);
});
