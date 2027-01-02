import { expect, test } from "@playwright/test";
import { openManage, signInWithHousehold } from "./helpers";

// Desktop (v0.77.0): the sidebar's budget name leads to Manage → Budgets.
test("switching budgets from the sidebar", async ({ page }) => {
  await signInWithHousehold(page);
  const name = page.locator(".sidebar-household");
  await expect(name).toContainText("Test Home");
  await openManage(page, "Budgets");
  await page.getByRole("button", { name: "+ New budget" }).click();
  const form = page.getByRole("region", { name: "New budget" });
  await form.getByLabel("Budget name").fill("Cabin");
  await form.getByRole("button", { name: "Create budget" }).click();
  await expect(name).toContainText("Cabin");

  await name.getByRole("link").click();
  await page
    .getByRole("list", { name: "Your budgets" })
    .getByRole("button", { name: /^Test Home/ })
    .click();
  await expect(name).toContainText("Test Home");
});
