import { expect, test, type Page } from "@playwright/test";
import {
  accountRow,
  activityRow,
  addAccount,
  addGroupWithEnvelopes,
  addTransaction,
  available,
  cancelSetup,
  editCell,
  envelope,
  goTo,
  onPhone,
  openAllAccounts,
  openManage,
  setupOverlay,
  signInWithHousehold,
} from "./helpers";

// Several budgets (v0.77.0): each test starts in Test Home.

/** Opens Manage → Budgets' New budget form. */
async function newBudget(page: Page) {
  await openManage(page, "Budgets");
  await page.getByRole("button", { name: "+ New budget" }).click();
  return page.getByRole("region", { name: "New budget" });
}

async function openBudget(page: Page, name: string) {
  await openManage(page, "Budgets");
  await page
    .getByRole("list", { name: "Your budgets" })
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .click();
  await expect(page.locator(".notice-toast")).toContainText(`Opened ${name}`);
}

test("a budget from scratch, next to the first one; switching, and the one open is remembered", async ({
  page,
}) => {
  await signInWithHousehold(page, { setup: true });
  await cancelSetup(page);
  await addAccount(page, { name: "Checking", balance: "100" });
  await expect(page.locator(".budget-name")).toHaveCount(0);

  const form = await newBudget(page);
  await expect(form.getByRole("radio", { name: /^From scratch/ })).toBeChecked();
  const year = new Date().getFullYear();
  await expect(form.getByLabel("Budget name")).toHaveValue(`Test Home ${year}`);
  await form.getByLabel("Budget name").fill("Cabin");
  await form.getByRole("button", { name: "Create budget" }).click();

  // The setup steps, as for any new budget, and none of the first one's accounts.
  await expect(setupOverlay(page)).toBeVisible();
  await cancelSetup(page);
  const header = page.locator(".budget-name");
  await expect(header).toHaveText("Cabin");
  await goTo(page, "Accounts");
  await expect(accountRow(page, "Checking")).toHaveCount(0);

  // The name in the header leads to the list.
  await header.click();
  const list = page.getByRole("list", { name: "Your budgets" });
  await expect(list.getByRole("listitem")).toHaveText([/^Cabin.*Open/, /^Test Home/]);
  await list.getByRole("button", { name: /^Test Home/ }).click();
  await expect(header).toHaveText("Test Home");
  await expect(page).toHaveURL(/#budget/);
  await goTo(page, "Accounts");
  await expect(accountRow(page, "Checking")).toBeVisible();

  // Signing in again opens the one last open here, not the newest.
  await openManage(page, "Account Info");
  await goTo(page, "Manage");
  await page.getByRole("button", { name: /^Sign Out/ }).click();
  await page.getByLabel("Email").fill("test@example.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(header).toHaveText("Test Home");
});

test("a copy brings accounts and envelopes, its money all to assign", async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "1000", date: "2020-01-01" });
  await addAccount(page, { name: "Visa", owed: "200", date: "2020-01-01" });
  await addGroupWithEnvelopes(page, "Everyday", ["Food"]);
  await editCell(page, "Food", "assigned", "300");
  await expect(available(page)).toContainText("$700.00");
  await addTransaction(page, { amount: "40", payee: "Market", envelope: "Food" });

  const form = await newBudget(page);
  await form.getByRole("radio", { name: /^Copy my accounts and envelopes/ }).check();
  const starts = form.getByLabel("Starts on");
  await expect(starts).toHaveValue(/-01$/);
  await expect(form).toContainText(/Visa starts at .\$200\.00/);
  await starts.fill("2099-01-01");
  await expect(form).toContainText("Choose today or an earlier day.");
  await expect(form.getByRole("button", { name: "Create budget" })).toBeDisabled();
  await starts.fill("2021-06-15");
  await expect(form).toContainText("Your bank accounts held $1,000.00 that morning");
  await expect(form).toContainText("1 transaction from that day on isn’t copied.");
  await form.getByLabel("Budget name").fill("Fresh Start");
  await form.getByRole("button", { name: "Create budget" }).click();

  await expect(page.locator(".budget-name")).toHaveText("Fresh Start");
  await expect(available(page)).toContainText("$1,000.00");
  await expect(envelope(page, "Food")).toContainText("$0.00");
  await openAllAccounts(page);
  await expect(activityRow(page, "Market")).toHaveCount(0);

  // The budget copied is as it was.
  await openBudget(page, "Test Home");
  await expect(available(page)).toContainText("$700.00");
  await expect(envelope(page, "Food")).toContainText("$260.00");
});

test("deleting a budget takes typing its name; the last one leaves Name your budget", async ({
  page,
}) => {
  await signInWithHousehold(page);
  const form = await newBudget(page);
  await form.getByLabel("Budget name").fill("Trial");
  await form.getByRole("button", { name: "Create budget" }).click();
  await expect(page.locator(".budget-name")).toHaveText("Trial");

  await openManage(page, "Budgets");
  await page.getByRole("button", { name: "Delete this budget…" }).click();
  const card = page.getByRole("region", { name: "Delete this budget" });
  const remove = card.getByRole("button", { name: "Delete for good" });
  await expect(remove).toBeDisabled();
  await card.getByLabel(/^Type “Trial”/).fill("trail");
  await expect(remove).toBeDisabled();
  await card.getByLabel(/^Type “Trial”/).fill("Trial");
  await remove.click();
  await expect(page.locator(".notice-toast")).toContainText("Trial deleted");
  await expect(page.locator(".budget-name")).toHaveCount(0);

  await openManage(page, "Budgets");
  await expect(page.getByRole("list", { name: "Your budgets" }).getByRole("listitem")).toHaveCount(
    1,
  );
  await page.getByRole("button", { name: "Delete this budget…" }).click();
  await card.getByLabel(/^Type “Test Home”/).fill("Test Home");
  await remove.click();
  await expect(page.getByRole("heading", { level: 1, name: "Name your budget" })).toBeVisible();
});

test("nothing in Budgets or New budget is wider than the phone", async ({ page }) => {
  test.skip(!onPhone(), "phone only");
  await signInWithHousehold(page);
  const form = await newBudget(page);
  await form.getByRole("radio", { name: /^Copy/ }).check();
  const wide = () =>
    page
      .locator("dialog.manage-sheet[open]")
      .evaluate((sheet) => sheet.scrollWidth - sheet.clientWidth);
  expect(await wide()).toBeLessThanOrEqual(0);
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("list", { name: "Your budgets" })).toBeVisible();
  expect(await wide()).toBeLessThanOrEqual(0);
});
