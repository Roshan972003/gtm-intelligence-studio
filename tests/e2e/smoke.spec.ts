import { expect, test } from "@playwright/test";

test("navigation and placeholders are honest", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Overview" }).first()).toBeVisible();
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Prospects/ }).click();
  await expect(page.getByText(/Not implemented/)).toBeVisible();
});

test("master instructions: add, autosave, publish", async ({ page }) => {
  await page.goto("/instructions?tab=custom");
  await page.getByRole("button", { name: "Add your first instruction" }).or(page.getByRole("button", { name: "Add instruction" })).first().click();
  await page.getByLabel("Title").fill("E2E rule");
  await expect(page.getByText("Draft saved")).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText(/Published v\d+/).first()).toBeVisible();
});
