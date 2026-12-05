import { expect, test, type Page } from "@playwright/test";
import {
  openAccount,
  activityRow,
  addGroupWithEnvelopes,
  chooseEnvelope,
  editCell,
  signInWithHousehold,
  addAccount,
  openAllAccounts,
} from "./helpers";

// Activity in the desktop layout (this project runs at 1280×800).

const panel = (page: Page) => page.locator("aside.side-panel");
const newRow = (page: Page) => panel(page).getByRole("form", { name: "Add a transaction" });
const addButton = (page: Page) => panel(page).getByRole("button", { name: "Add transaction" });

const newAccount = (page: Page, name: string, balance: string) =>
  addAccount(page, { name, balance });

async function setUp(page: Page) {
  await signInWithHousehold(page);
  await newAccount(page, "Checking", "1000");
  await addGroupWithEnvelopes(page, "Everyday", ["Groceries"]);
  await editCell(page, "Groceries", "assigned", "100");
  await openAllAccounts(page);
}

test("Add transaction opens the form in the panel, not in the list", async ({ page }) => {
  await setUp(page);
  // Not in the left sidebar any more.
  await expect(
    page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", {
      name: "Add transaction",
    }),
  ).toHaveCount(0);
  await addButton(page).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(newRow(page)).toBeVisible();
  await expect(panel(page)).toHaveAccessibleName("Add a transaction");
  await expect(page.locator(".activity-table form")).toHaveCount(0);
  // The button hides while its form is open.
  await expect(addButton(page)).toHaveCount(0);
  await expect(newRow(page).getByLabel("Amount", { exact: true })).toBeFocused();

  await newRow(page).getByLabel("Payee").fill("Corner Market");
  await newRow(page).getByLabel("Amount").fill("12.50");
  await chooseEnvelope(newRow(page).getByLabel("Envelope"), "Groceries");
  await newRow(page).getByLabel("Memo").fill("milk and eggs");
  await newRow(page).getByRole("button", { name: "Save", exact: true }).click();

  await expect(newRow(page)).toHaveCount(0);
  await expect(panel(page)).toHaveAccessibleName("To review");
  const row = activityRow(page, "Corner Market");
  await expect(row).toContainText("Groceries");
  await expect(row.locator(".activity-memo")).toHaveText("milk and eggs");
  await expect(row).toContainText("−$12.50");

  // Escape and Cancel close it without adding.
  await addButton(page).click();
  await newRow(page).getByLabel("Payee").fill("Never mind");
  await page.keyboard.press("Escape");
  await expect(newRow(page)).toHaveCount(0);
  await addButton(page).click();
  await newRow(page).getByRole("button", { name: "Cancel" }).click();
  await expect(newRow(page)).toHaveCount(0);
  await expect(activityRow(page, "Never mind")).toHaveCount(0);
});

test("the panel form starts in the open account and runs the cover prompt", async ({ page }) => {
  await setUp(page);
  await newAccount(page, "Savings", "500");
  await openAccount(page, "Savings");

  await addButton(page).click();
  // It starts in Savings; any open account can still be picked.
  const accountPicker = newRow(page).getByRole("combobox", { name: "Account" });
  await expect(accountPicker.locator("option:checked")).toHaveText("Savings");
  await expect(accountPicker.locator("option")).toHaveText(["Checking", "Savings"]);
  await newRow(page).getByLabel("Payee").fill("Big Shop");
  await newRow(page).getByLabel("Amount").fill("150");
  await chooseEnvelope(newRow(page).getByLabel("Envelope"), "Groceries");
  await newRow(page).getByRole("button", { name: "Save", exact: true }).click();

  // Groceries has $100: the cover prompt shows in the panel.
  const cover = page.getByRole("alertdialog");
  await expect(cover).toContainText("Groceries would be $50.00 short");
  await chooseEnvelope(cover.getByRole("combobox"), "Available to Assign");
  await cover.getByRole("button", { name: "Cover and save" }).click();
  await expect(newRow(page)).toHaveCount(0);
  // Saved in Savings: it is in this account's list.
  await expect(activityRow(page, "Big Shop")).toContainText("Groceries");
});

test("transactions edit in the panel, which shows To review otherwise", async ({ page }) => {
  await setUp(page);
  for (const payee of ["Paycheck", "Shell"]) {
    await addButton(page).click();
    if (payee === "Paycheck") await newRow(page).getByRole("radio", { name: "Inflow" }).check();
    await newRow(page).getByLabel("Payee").fill(payee);
    await newRow(page)
      .getByLabel("Amount")
      .fill(payee === "Paycheck" ? "800" : "30");
    await newRow(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(newRow(page)).toHaveCount(0);
  }

  // The totals sit in the info pane above the list, not in the band or the
  // panel; the payee is bold only while it waits for review.
  await expect(page.locator(".account-pane-parts")).toContainText("Balance Today");
  await expect(page.locator(".account-pane .pane-month")).toBeVisible();
  await expect(page.locator(".activity-band")).toHaveCount(0);
  await expect(panel(page).locator(".account-figure")).toHaveCount(0);
  await expect(activityRow(page, "Shell").locator(".activity-payee")).toHaveCSS(
    "font-weight",
    "700",
  );

  // To review lives in the panel, not above the list.
  await expect(panel(page)).toHaveAccessibleName("To review");
  await expect(panel(page).getByRole("list", { name: "To review" })).toContainText("Shell");
  await expect(page.locator(".activity-page > .activity-review")).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Mark as Income" }).click();
  await expect(activityRow(page, "Paycheck")).toContainText("Income");

  // Tapping a row edits it in the panel.
  await activityRow(page, "Shell").locator(".activity-who").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(panel(page)).toHaveAccessibleName("Edit transaction");
  await expect(activityRow(page, "Shell")).toHaveClass(/selected/);
  const form = panel(page).getByRole("form", { name: "Edit transaction" });
  await chooseEnvelope(form.getByLabel("Envelope"), "Groceries");
  await form.getByRole("button", { name: "Save changes" }).click();

  await expect(panel(page)).toHaveAccessibleName("To review");
  await expect(panel(page)).toContainText("Nothing to review");
  await expect(activityRow(page, "Shell")).toContainText("Groceries");
  await expect(activityRow(page, "Shell").locator(".activity-payee")).toHaveCSS(
    "font-weight",
    "400",
  );

  // And deletes from there.
  await activityRow(page, "Shell").locator(".activity-who").click();
  page.once("dialog", (dialog) => void dialog.accept());
  await panel(page).getByRole("button", { name: "Delete transaction" }).click();
  await expect(activityRow(page, "Shell")).toHaveCount(0);
  await expect(panel(page)).toHaveAccessibleName("To review");
});
