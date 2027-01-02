import { expect, test, type Page } from "@playwright/test";
import { cancelSetup, openManage, signInWithHousehold } from "./helpers";

// Delete account (v0.79.0). In the in-memory store "joiner@example.com" has
// an invite waiting from The Parkers, whose owner is pat@example.com.

async function openDeleteAccount(page: Page) {
  await openManage(page, "Account Info");
  await page.getByRole("button", { name: "Delete account…" }).click();
  return page.getByRole("form", { name: "Delete account" });
}

const personKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("em.budget.open")));

test("deletes the account once the budget's name and the password match", async ({ page }) => {
  await signInWithHousehold(page);
  expect(await personKeys(page)).toHaveLength(1);
  const form = await openDeleteAccount(page);
  const remove = form.getByRole("button", { name: "Delete my account for good" });
  const name = form.getByLabel("Type “Test Home” to delete it");
  const password = form.getByLabel("Your password");

  // Cancel goes back to Account Info, with nothing changed.
  await form.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Delete account…" }).click();

  await password.fill("wrong-password");
  await expect(remove).toBeDisabled();
  await name.fill("test home");
  await expect(remove).toBeDisabled();
  await name.fill("Test Home");
  await remove.click();
  await expect(form.getByRole("alert")).toContainText("password");

  const download = page.waitForEvent("download");
  await form.getByRole("button", { name: "Save a backup" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.json$/);

  await password.fill("password123");
  await remove.click();
  await expect(page.getByRole("heading", { name: "Your account is deleted" })).toBeVisible();
  await expect(page.getByText(/backup copies are gone by \w{3} \d+, \d{4}/)).toBeVisible();
  expect(await personKeys(page)).toHaveLength(0);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});

test("each budget waits for its own choice; someone else's is only left", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Email").fill("joiner@example.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Join" }).click();
  await openManage(page, "Budgets");
  await page.getByRole("button", { name: "+ New budget" }).click();
  const start = page.getByRole("region", { name: "New budget" });
  await start.getByLabel("Budget name").fill("Cabin");
  await start.getByLabel(/Share it with the same people/).check();
  await start.getByRole("button", { name: "Create budget" }).click();
  await cancelSetup(page);

  const form = await openDeleteAccount(page);
  await expect(form.getByText("Shared by pat@example.com. You leave it")).toBeVisible();
  const cabin = form.getByRole("group", { name: "Cabin" });
  const give = cabin.getByRole("radio", { name: "Give it to pat@example.com" });
  const everyone = cabin.getByRole("radio", { name: "Delete it for everyone" });
  const remove = form.getByRole("button", { name: "Delete my account for good" });
  await expect(give).not.toBeChecked();
  await expect(everyone).not.toBeChecked();
  await form.getByLabel("Your password").fill("password123");
  await expect(remove).toBeDisabled();
  await everyone.check();
  await expect(cabin.getByLabel("Type “Cabin” to delete it")).toBeVisible();
  await expect(remove).toBeDisabled();
  await give.check();
  await expect(cabin.getByRole("textbox")).toHaveCount(0);
  await remove.click();
  await expect(page.getByRole("heading", { name: "Your account is deleted" })).toBeVisible();
});

test("someone without a budget can delete their account too", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Email").fill("new@example.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Delete account…" }).click();
  const form = page.getByRole("form", { name: "Delete account" });
  await form.getByLabel("Your password").fill("password123");
  await form.getByRole("button", { name: "Delete my account for good" }).click();
  await expect(page.getByRole("heading", { name: "Your account is deleted" })).toBeVisible();
});
