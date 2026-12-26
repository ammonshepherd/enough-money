import { expect, test, type Page } from "@playwright/test";
import {
  activityRow,
  addAccount,
  addGroupWithEnvelopes,
  chooseEnvelope,
  editActivityRow,
  goTo,
  openAccount,
  openAddTransaction,
  signInWithHousehold,
} from "./helpers";

async function add(
  page: Page,
  tx: { payee: string; amount: string; date: string; envelope?: string; inflow?: boolean },
) {
  const dialog = await openAddTransaction(page);
  if (tx.inflow) await dialog.getByRole("radio", { name: "Inflow" }).check();
  await dialog.getByLabel("Amount").first().fill(tx.amount);
  await dialog.getByLabel("Payee").fill(tx.payee);
  await dialog.getByLabel("Date").fill(tx.date);
  if (tx.envelope) await chooseEnvelope(dialog.getByLabel("Envelope").first(), tx.envelope);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
}

const bar = (page: Page) => page.getByRole("toolbar", { name: "Selected transactions" });
const tick = (page: Page, payee: string) =>
  activityRow(page, payee).getByRole("checkbox").first().check();
// Named by its heading ("Change the date", "Put in an envelope", …).
const batchDialog = (page: Page) =>
  page.getByRole("dialog", {
    name: /^(Change the date|Move to another account|Delete transactions|Put in an envelope|Change the payee)$/,
  });
/** Uses a tool of the bar: its button, or under More when it doesn't fit. */
async function useTool(page: Page, name: string) {
  const button = bar(page).getByRole("button", { name, exact: true });
  if (await button.isVisible()) return button.click();
  await bar(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menu", { name: "More actions" }).getByRole("menuitem", { name }).click();
}

test.beforeEach(async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "500", date: "2030-01-01" });
  await addAccount(page, { name: "Savings", balance: "0", date: "2030-01-01" });
  await goTo(page, "Budget");
  await addGroupWithEnvelopes(page, "Everyday", ["Groceries"]);
  await openAccount(page, "Checking");
  await add(page, { payee: "Lunch", amount: "12.00", date: "2030-01-02" });
  await add(page, {
    payee: "Refund",
    amount: "5.00",
    date: "2030-01-03",
    envelope: "Groceries",
    inflow: true,
  });
  await add(page, { payee: "Shop", amount: "5.00", date: "2030-01-04", envelope: "Groceries" });
  await add(page, {
    payee: "To savings",
    amount: "40.00",
    date: "2030-01-05",
    envelope: "Transfer (not spending or income)",
  });
});

test("changes the date of ticked rows, leaving out a transfer", async ({ page }) => {
  await tick(page, "Lunch");
  await tick(page, "To savings");
  await useTool(page, "Change date");
  const dialog = batchDialog(page);
  await expect(dialog).toContainText("1 selected row can’t be changed together");
  await expect(dialog).toContainText(
    "Can’t include this transfer because it has a matching side in another account.",
  );
  const confirm = dialog.getByRole("button", { name: /^Change \d+ dates?$/ });
  await expect(confirm).toBeDisabled();

  await dialog.getByRole("button", { name: "Deselect this row" }).click();
  await expect(activityRow(page, "To savings").getByRole("checkbox")).not.toBeChecked();
  await dialog.getByLabel("New date").fill("2030-01-20");
  await expect(dialog).toContainText("Change date of 1 transaction, −$12.00");
  await dialog.getByRole("button", { name: "Change 1 date" }).click();
  await expect(dialog).toBeHidden();
  await expect(bar(page)).toHaveCount(0);

  await editActivityRow(page, "Lunch");
  await expect(
    page.getByRole("dialog", { name: "Edit transaction" }).getByLabel("Date"),
  ).toHaveValue("2030-01-20");
});

test("moves ticked rows to another account of the same kind", async ({ page }) => {
  await tick(page, "Lunch");
  await tick(page, "Shop");
  await useTool(page, "Move");
  const dialog = batchDialog(page);
  await expect(dialog.getByLabel("To account")).toHaveValue(/.+/);
  await expect(dialog.getByLabel("To account").locator("option")).toHaveText(["Savings"]);
  await expect(dialog).toContainText("Move 2 transactions, −$17.00 to Savings.");
  await dialog.getByRole("button", { name: "Move 2 transactions" }).click();
  await expect(dialog).toBeHidden();
  await expect(activityRow(page, "Lunch")).toHaveCount(0);

  await openAccount(page, "Savings");
  await expect(activityRow(page, "Lunch")).toBeVisible();
  // Its envelope came with it.
  await expect(activityRow(page, "Shop")).toContainText("Groceries");
});

test("refuses a delete that would leave an envelope short, until it is unticked", async ({
  page,
}) => {
  // Shop spent the refund: deleting the refund alone leaves Groceries short.
  await tick(page, "Refund");
  await useTool(page, "Delete");
  const dialog = batchDialog(page);
  await expect(dialog).toContainText("Groceries would be $5.00 short in January 2030");
  await expect(dialog.getByRole("button", { name: "Delete 1 transaction" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Deselect the 1 row causing this" }).click();
  await expect(dialog).toContainText("No selected rows left to change.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  // Deleting the spending with it is fine.
  await tick(page, "Refund");
  await tick(page, "Shop");
  await useTool(page, "Delete");
  await expect(dialog).toContainText("Delete 2 transactions, $0.00 for good.");
  await dialog.getByRole("button", { name: "Delete 2 transactions" }).click();
  await expect(dialog).toBeHidden();
  await expect(activityRow(page, "Refund")).toHaveCount(0);
  await expect(activityRow(page, "Shop")).toHaveCount(0);
  await expect(activityRow(page, "Lunch")).toBeVisible();
});

test("puts ticked rows in one envelope, explaining the rows left out", async ({ page }) => {
  await goTo(page, "Budget");
  await addGroupWithEnvelopes(page, "Bills", ["Phone"]);
  await openAccount(page, "Checking");
  await add(page, {
    payee: "Pay day",
    amount: "100.00",
    date: "2030-01-06",
    envelope: "Income (to Available to Assign)",
    inflow: true,
  });
  await tick(page, "Lunch");
  await tick(page, "To savings");
  await tick(page, "Pay day");
  await useTool(page, "Put in an envelope");
  const dialog = batchDialog(page);
  await chooseEnvelope(dialog.getByLabel("Envelope"), "Groceries");
  await expect(dialog).toContainText("2 selected rows can’t be changed together");
  await expect(dialog).toContainText(
    "Can’t include this transfer because it moves money between your own accounts, so it never takes an envelope.",
  );
  await expect(dialog).toContainText(
    "Can’t include this income because giving it an envelope would take it out of Available to Assign.",
  );
  const confirm = dialog.getByRole("button", { name: "Put 1 transaction in envelope" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Deselect these 2 rows" }).click();
  // Groceries has nothing left: Lunch would leave it short.
  await expect(dialog).toContainText("Groceries would be $12.00 short in January 2030");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Deselect the 1 row causing this" }).click();
  await expect(dialog).toContainText("No selected rows left to change.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  // The refund pays for the purchase in its new envelope too.
  await tick(page, "Refund");
  await tick(page, "Shop");
  await useTool(page, "Put in an envelope");
  await chooseEnvelope(dialog.getByLabel("Envelope"), "Phone");
  await expect(dialog).toContainText("Put 2 transactions, $0.00 in Phone.");
  await dialog.getByRole("button", { name: "Put 2 transactions in envelope" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status")).toHaveText(
    "2 rows put in Phone. $0.00 left in Phone for January 2030. $0.00 left in Groceries for January 2030",
  );
  await expect(activityRow(page, "Shop")).toContainText("Phone");
  await expect(activityRow(page, "Refund")).toContainText("Phone");
});

test("gives ticked rows one payee, a transfer's side and all", async ({ page }) => {
  await tick(page, "Lunch");
  await tick(page, "Shop");
  await tick(page, "To savings");
  await useTool(page, "Change payee");
  const dialog = batchDialog(page);
  await expect(dialog.getByRole("button", { name: "Change payee", exact: true })).toBeDisabled();
  await dialog.getByLabel("Payee").fill("  Corner Market ");
  await expect(dialog).not.toContainText("can’t be changed together");
  await expect(dialog).toContainText("Set the payee of 3 transactions to “Corner Market”.");
  await dialog.getByRole("button", { name: "Change 3 payees" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status")).toHaveText("Payee set to Corner Market on 3 rows");
  await expect(activityRow(page, "Lunch")).toHaveCount(0);
  await expect(activityRow(page, "Corner Market")).toHaveCount(3);

  // The saved name is suggested next time.
  const form = await openAddTransaction(page);
  await form.getByLabel("Payee").fill("corner");
  await expect(form.getByRole("option", { name: /Corner Market/ })).toBeVisible();
});

test("tools that don't fit on the bar's line wait under More", async ({ page }) => {
  // The narrowest phone the app lays out for, with every tool showing
  // (one row reconciled and one not, in an account that can Move): not
  // all nine fit on one line.
  await page.setViewportSize({ width: 320, height: 700 });
  await tick(page, "Lunch");
  await bar(page).getByRole("button", { name: "Mark reconciled" }).click();
  await tick(page, "Lunch");
  await tick(page, "Shop");
  const more = bar(page).getByRole("button", { name: "More" });
  await expect(more).toBeVisible();
  // The line never wraps or widens the page.
  const line = bar(page).locator(".tx-selection-tools");
  expect((await line.boundingBox())!.height).toBeLessThan(60);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  // What is under More is not also on the line.
  await expect(bar(page).getByRole("button", { name: "Delete" })).toHaveCount(0);

  // Escape closes the list and returns to More.
  await more.click();
  const list = page.getByRole("menu", { name: "More actions" });
  await expect(list.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(more).toBeFocused();

  // Choosing one does its job, like the button would.
  await more.click();
  await list.getByRole("menuitem", { name: "Delete" }).click();
  await expect(list).toHaveCount(0);
  await expect(batchDialog(page)).toBeVisible();

  // Wide enough, with fewer tools (one row: no Merge or Mark unreconciled):
  // every tool on the line, no More.
  await page.keyboard.press("Escape");
  await activityRow(page, "Lunch").getByRole("checkbox").first().uncheck();
  await page.setViewportSize({ width: 600, height: 700 });
  await expect(bar(page).getByRole("button", { name: "Delete" })).toBeVisible();
  await expect(more).toHaveCount(0);
});

test("asks to cover a refund the envelope already spent before deleting it alone", async ({
  page,
}) => {
  page.on("dialog", (dialog) => dialog.accept());
  const edit = page.getByRole("dialog", { name: "Edit transaction" });
  const cover = edit.getByRole("alertdialog");
  await editActivityRow(page, "Refund");
  await edit.getByRole("button", { name: "Delete transaction" }).click();
  await expect(cover).toContainText("Groceries would be $5.00 short in January 2030");

  // Back leaves it as it was.
  await cover.getByRole("button", { name: "Back" }).click();
  await edit.getByRole("button", { name: "Cancel" }).click();
  await expect(activityRow(page, "Refund")).toBeVisible();

  await editActivityRow(page, "Refund");
  await edit.getByRole("button", { name: "Delete transaction" }).click();
  await cover.getByRole("button", { name: "Cover and delete" }).click();
  await expect(edit).toBeHidden();
  await expect(activityRow(page, "Refund")).toHaveCount(0);
  await page.goto("./#budget/2030-01");
  await expect(page.getByRole("region", { name: "Available to Assign" })).toContainText("$495.00");
});
