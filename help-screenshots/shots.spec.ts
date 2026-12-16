import { expect, test, type Page } from "@playwright/test";
import { available } from "../e2e/helpers";

// Manage → Getting Started's pictures (and the landing site's
// getting-started.html): a brand-new budget on the in-memory store, walked
// through the setup steps in order. `npm run help:screenshots` saves raw
// pictures here (ignored by git) and turns them into public/help/*.webp.
const OUT = "help-screenshots/out";

/** Saves the screen once animations settle, with no focus ring showing. */
async function shot(page: Page, name: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${name}.png`, animations: "disabled" });
}

test("a new budget, step by step", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Email").fill("sam@example.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();

  await page.getByLabel("Budget name").fill("Smith Family Budget");
  await shot(page, "name-your-budget");
  await page.getByRole("button", { name: "Create" }).click();

  // The setup overlay, one screen at a time.
  const setup = page.getByRole("dialog", { name: "Set up your budget" });
  const next = setup.getByRole("button", { name: "Next" });
  await setup.getByLabel(/^Expected income for/).fill("4200.00");
  await shot(page, "setup-income");
  await next.click();

  await expect(setup.getByRole("heading", { name: "Your envelopes" })).toBeVisible();
  await shot(page, "setup-envelopes");
  await next.click();

  for (const [name, amount] of [
    ["Rent/Mortgage", "1500.00"],
    ["Utilities", "250.00"],
    ["Phone", "90.00"],
    ["Groceries", "700.00"],
    ["Gas", "200.00"],
    ["General", "1460.00"],
  ]) {
    await setup.getByLabel(`Planned for ${name}`).fill(amount!);
    await setup.getByLabel(`Planned for ${name}`).press("Enter");
  }
  await expect(setup.getByRole("status")).toContainText("$0.00 left to plan");
  await setup.evaluate((element) => (element.scrollTop = 0));
  await shot(page, "setup-plan");
  await next.click();

  const form = setup.getByRole("form", { name: "Add an account" });
  await form.getByLabel("Opening balance").fill("2450.00");
  await form.getByLabel("Account name").fill("Everyday Checking");
  await form.getByRole("button", { name: "Add account" }).click();
  await form.getByRole("radio", { name: "Credit card" }).check();
  await form.getByLabel("Amount owed on the opening date").fill("380.00");
  await form.getByLabel("Account name").fill("Visa");
  await form.getByRole("button", { name: "Add account" }).click();
  await expect(setup.getByRole("list", { name: "Accounts added" })).toContainText("Visa");
  await setup.evaluate((element) => (element.scrollTop = 0));
  await shot(page, "setup-accounts");
  await setup.getByRole("button", { name: "Finish" }).click();

  // Then the install offer, once everything is set up.
  const install = page.getByRole("dialog", { name: "Install EnoughMoney" });
  await expect(install).toBeVisible();
  await shot(page, "install");
  await install.getByRole("button", { name: "Cancel" }).click();

  // The Budget page, with the note to assign.
  await expect(page.getByRole("region", { name: "Now put your money in envelopes" })).toBeVisible();
  await expect(available(page)).toContainText("$2,450.00");
  await shot(page, "assign");
});
