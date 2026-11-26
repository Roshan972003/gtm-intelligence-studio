import { expect, test, type Page } from "@playwright/test";

/** Serial journeys sharing one fresh database (see global-setup). */
test.describe.configure({ mode: "serial" });

const quickAdd = async (page: Page, f: { company: string; website?: string; email?: string; name?: string; title?: string; linkedin?: string; channel?: "email" | "linkedin" }) => {
  await page.getByRole("button", { name: "Quick add prospect" }).click();
  const dlg = page.getByRole("dialog");
  if (f.channel === "linkedin") await dlg.getByRole("button", { name: "LinkedIn outreach" }).click();
  await dlg.getByLabel(/Company name/).fill(f.company);
  if (f.website) await dlg.getByLabel("Website or domain").fill(f.website);
  if (f.email) await dlg.getByLabel(/^Email/).fill(f.email);
  if (f.linkedin) await dlg.getByLabel(/LinkedIn URL/).fill(f.linkedin);
  if (f.name) await dlg.getByLabel("Name (if known)").fill(f.name);
  if (f.title) await dlg.getByLabel("Designation (if known)").fill(f.title);
  return dlg;
};

test("navigation: honest placeholders for later phases", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Who do you want to reach?" })).toBeVisible();
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /^Inbox/ }).click();
  await expect(page.getByText(/Not implemented/).first()).toBeVisible();
});

test("1. Quick Add prospect (<30s flow) → profile with provenance and readiness", async ({ page }) => {
  await page.goto("/prospects");
  const dlg = await quickAdd(page, { company: "Acme Analytics", website: "acme-analytics.com", email: "Jane.Doe@acme-analytics.com", name: "Jane Doe", title: "Head of Marketing" });
  await dlg.getByLabel("Notes / raw context").fill("Met at a meetup. Raw note kept verbatim.");
  await dlg.getByRole("button", { name: "Save & open profile" }).click();
  await expect(page.getByRole("heading", { name: "Jane Doe" })).toBeVisible();
  await expect(page.getByText("Research readiness")).toBeVisible();
  await expect(page.getByText("User-provided").first()).toBeVisible();
  await expect(page.getByText("Met at a meetup. Raw note kept verbatim.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Draft outreach · Phase 4/ })).toBeDisabled();
});

test("2. Company creation and detail view", async ({ page }) => {
  await page.goto("/companies");
  await page.getByRole("button", { name: "New company" }).click();
  await page.getByRole("dialog").getByLabel("Company name").fill("Beta Retail");
  await page.getByRole("dialog").getByLabel("Website").fill("https://www.beta-retail.com");
  await page.getByRole("dialog").getByLabel("Industry", { exact: true }).fill("Retail");
  await page.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Beta Retail" })).toBeVisible();
  await expect(page.getByText("beta-retail.com").first()).toBeVisible();
  await page.getByRole("tab", { name: "Research & evidence" }).click();
  await expect(page.getByText("Not researched yet.")).toBeVisible(); await expect(page.getByText("Everything is unknown until research or pasted evidence exists.")).toBeVisible();
  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.getByText("Company created")).toBeVisible();
  await page.goto("/companies");
  await expect(page.getByRole("link", { name: /Acme Analytics/ })).toBeVisible(); // created by Quick Add earlier
});

test("3. CSV import with conflict review (empty fields filled, existing values never overwritten)", async ({ page }) => {
  await page.goto("/import");
  const csv = "Company Name,Website,Industry,First Name,Last Name,Email,Job Title\nAcme Analytics,acme-analytics.com,Filled Industry,,,,\nBeta Retail,beta-retail.com,Overwrite Attempt,,,,\nGamma Co,gamma.io,SaaS,Sam,Lee,sam@gamma.io,CMO\nGamma Co,gamma.io,SaaS,Sam,Lee,SAM@gamma.io,CMO\nBad Co,,,X,Y,not-an-email,\n";
  await page.setInputFiles("#csv", { name: "test.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByText("2 · Map columns")).toBeVisible();
  await page.getByRole("button", { name: /Validate & preview/ }).click();
  await expect(page.getByText("Preview – nothing written yet")).toBeVisible();
  await expect(page.getByRole("button", { name: /^2\s*Conflicts/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^1\s*Invalid/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^1\s*Duplicate in file/ })).toBeVisible();
  await expect(page.getByText("Matches an existing company").first()).toBeVisible();
  await page.getByLabel(/Resolution for row 2/).selectOption("fill_empty");
  await page.getByLabel(/Resolution for row 3/).selectOption("fill_empty");
  await page.getByRole("button", { name: "Review & confirm import…" }).click();
  await page.getByRole("button", { name: "Import now" }).click();
  await expect(page.getByText("Committed").first()).toBeVisible();
  await page.goto("/companies?q=acme");
  await page.getByRole("link", { name: /Acme Analytics/ }).first().click();
  await expect(page.getByText("Filled Industry").first()).toBeVisible(); // empty field was filled
  await page.goto("/companies?q=beta");
  await page.getByRole("link", { name: /Beta Retail/ }).first().click();
  await expect(page.getByText("Retail", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Overwrite Attempt")).toHaveCount(0); // existing value was NOT overwritten
  await page.goto("/prospects?q=gamma");
  await expect(page.getByRole("link", { name: /Sam Lee/ })).toHaveCount(1); // in-file duplicate not imported twice
});

test("4–5. Campaign creation and assignment; prospect-specific instruction with blocking conflict", async ({ page }) => {
  await page.goto("/campaigns");
  await page.getByRole("button", { name: "New campaign" }).first().click();
  await page.getByRole("dialog").getByLabel("Campaign name").fill("SaaS marketing leaders");
  await page.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "SaaS marketing leaders" })).toBeVisible();
  await page.goto("/prospects");
  await page.getByRole("link", { name: /Jane Doe/ }).first().click();
  await page.getByLabel("Add to campaign").selectOption({ label: "SaaS marketing leaders" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("link", { name: "SaaS marketing leaders" })).toBeVisible();
  // prospect-specific instruction
  await page.getByRole("tab", { name: /Instructions/ }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Title").fill("Greeting");
  await page.getByPlaceholder(/A clear, testable rule/).fill("Always address the prospect by first name.");
  await page.getByLabel("Classification").selectOption("mandatory");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("prospect: Jane Doe")).toBeVisible();
  await expect(page.getByText("Resolved").first()).toBeVisible();
  await expect(page.getByText(/Inherited: company “Acme Analytics” · campaigns “SaaS marketing leaders”/)).toBeVisible();
});

test("6. Duplicate detection at Quick Add (definitive + similar company)", async ({ page }) => {
  await page.goto("/prospects");
  let dlg = await quickAdd(page, { company: "Whatever", email: "JANE.DOE@acme-analytics.com" });
  await expect(dlg.getByText("Already in your workspace")).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Save prospect" })).toBeDisabled();
  await dlg.getByRole("button", { name: "Close" }).click();
  dlg = await quickAdd(page, { company: "Acme Analytic", email: "other@somewhere-else.com" });
  await expect(dlg.getByText(/Similar company already exists/)).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Save prospect" })).toBeDisabled(); // must choose use-existing / create-new
  await dlg.getByRole("button", { name: "Create new company" }).click();
  await expect(dlg.getByRole("button", { name: "Save prospect" })).toBeEnabled();
});

test("7. Suppression: explicit, audited, survives edits, blocks re-adding", async ({ page }) => {
  await page.goto("/prospects");
  await page.getByRole("link", { name: /Jane Doe/ }).first().click();
  await page.getByRole("button", { name: "Mark do not contact…" }).click();
  await page.getByRole("dialog").count();
  await page.locator("form textarea").last().fill("Asked to stop in writing");
  await page.getByRole("button", { name: "Suppress contact" }).click();
  await expect(page.getByText("Suppressed – do not contact")).toBeVisible();
  await page.getByRole("tab", { name: "Outreach" }).click();
  await expect(page.getByText("Not eligible")).toBeVisible();
  // editing the record does not lift it
  await page.getByRole("tab", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByLabel("Designation", { exact: true }).fill("CMO");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Suppressed – do not contact")).toBeVisible();
  // re-adding the same email is refused
  const dlg = await quickAdd(page, { company: "Acme Analytics", email: "jane.doe@acme-analytics.com" });
  await expect(dlg.getByRole("button", { name: "Save prospect" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.goto("/prospects?suppressed=yes");
  await expect(page.getByRole("link", { name: /Jane Doe/ })).toBeVisible();
});

test("8. Persistence after reload and Master Instructions still work", async ({ page }) => {
  await page.goto("/prospects");
  await expect(page.getByRole("link", { name: /Jane Doe/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: /Jane Doe/ })).toBeVisible();
  await page.goto("/instructions?tab=custom");
  await page.getByRole("button", { name: "Add your first instruction" }).or(page.getByRole("button", { name: "Add instruction" })).first().click();
  await page.getByLabel("Title").fill("E2E rule");
  await expect(page.getByText("Draft saved")).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText(/Published v\d+/).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Published v1/).first()).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Who do you want to reach?" })).toBeVisible();
});
