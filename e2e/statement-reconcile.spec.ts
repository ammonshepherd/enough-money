import { expect, test, type Page } from "@playwright/test";
import {
  activityRow,
  addAccount,
  editActivityRow,
  openAccount,
  openAddTransaction,
  signInWithHousehold,
} from "./helpers";

async function add(
  page: Page,
  tx: { payee: string; amount: string; date: string; inflow?: boolean },
) {
  const dialog = await openAddTransaction(page);
  if (tx.inflow) await dialog.getByRole("radio", { name: "Inflow" }).check();
  await dialog.getByLabel("Amount").first().fill(tx.amount);
  await dialog.getByLabel("Payee").fill(tx.payee);
  await dialog.getByLabel("Date").fill(tx.date);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
}

const reconcileForm = (page: Page) => page.getByRole("form", { name: "Reconcile Checking" });
const figures = (page: Page) => reconcileForm(page).locator(".statement-figures");
const status = (page: Page) => page.locator(".statement-status");

test.beforeEach(async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "500", date: "2030-01-01" });
  await openAccount(page, "Checking");
  await add(page, { payee: "Lunch", amount: "12.00", date: "2030-01-02" });
  await add(page, { payee: "Pay", amount: "100.00", date: "2030-01-03", inflow: true });
  await add(page, { payee: "Later", amount: "5.00", date: "2030-02-02" });
});

test("reconciles to a statement, warns before breaking it, and undoes it", async ({ page }) => {
  const questions: string[] = [];
  page.on("dialog", (dialog) => {
    questions.push(dialog.message());
    void dialog.accept();
  });

  await page.getByRole("button", { name: "Reconcile", exact: true }).click();
  const form = reconcileForm(page);
  await form.getByLabel("Statement end date").fill("2030-01-31");
  await form.getByLabel("Ending balance on the statement").fill("588.00");

  // Only the rows on or before the end date are offered.
  const rows = form.getByRole("region", { name: "Transactions not reconciled yet" });
  await expect(rows.getByRole("checkbox")).toHaveCount(2);
  await expect(rows).not.toContainText("Later");
  await expect(figures(page)).toContainText("Reconciled$500.00");
  await expect(figures(page)).toContainText("Difference+$88.00");
  const finish = form.getByRole("button", { name: "Finish" });
  await expect(finish).toBeDisabled();

  await rows.getByRole("checkbox", { name: /Lunch/ }).check();
  await expect(figures(page)).toContainText("Difference+$100.00");
  await rows.getByRole("checkbox", { name: /Pay/ }).check();
  await expect(figures(page)).toContainText("Difference$0.00");
  await finish.click();
  await expect(form).toBeHidden();

  await expect(status(page)).toHaveText("Matched the bank at $588.00 on Jan 31, 2030");
  await expect(activityRow(page, "Lunch").locator(".bank-mark.reconciled")).toHaveCount(1);

  // Changing a covered transaction's amount asks first, then breaks the statement.
  await editActivityRow(page, "Lunch");
  const edit = page.getByRole("dialog", { name: "Edit transaction" });
  await edit.getByLabel("Amount").first().fill("13.00");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  expect(questions).toContain(
    "This was reconciled with the statement of Jan 31, 2030. Change it anyway?",
  );
  await expect(status(page)).toHaveText(
    "No longer matches the statement of Jan 31, 2030 ($588.00): off by $1.00",
  );

  // The latest statement can be undone; its rows stay reconciled.
  await page.getByRole("button", { name: "Reconcile", exact: true }).click();
  await expect(reconcileForm(page).getByRole("region", { name: "Latest statement" })).toContainText(
    "No longer matches",
  );
  await reconcileForm(page).getByRole("button", { name: "Undo this statement" }).click();
  await expect(reconcileForm(page).getByRole("region", { name: "Latest statement" })).toHaveCount(
    0,
  );
  await reconcileForm(page).getByRole("button", { name: "Cancel" }).click();
  await expect(status(page)).toHaveCount(0);
  await expect(activityRow(page, "Lunch").locator(".bank-mark.reconciled")).toHaveCount(1);
});

test("refuses a statement that ends before the account opened", async ({ page }) => {
  await page.getByRole("button", { name: "Reconcile", exact: true }).click();
  const form = reconcileForm(page);
  await form.getByLabel("Statement end date").fill("2029-12-31");
  await expect(form).toContainText("The statement can't end before the account opened.");
  await expect(form.getByRole("button", { name: "Finish" })).toBeDisabled();
});

test("suggests rows that explain the difference", async ({ page }) => {
  // "Later" marked reconciled by mistake, after the statement's end date.
  await editActivityRow(page, "Later");
  const edit = page.getByRole("dialog", { name: "Edit transaction" });
  await edit.getByRole("switch", { name: "Reconciled" }).check();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();

  await page.getByRole("button", { name: "Reconcile", exact: true }).click();
  const form = reconcileForm(page);
  await form.getByLabel("Statement end date").fill("2030-01-31");
  const hints = form.getByRole("region", { name: "Why it may not match" });
  await expect(hints).toContainText(
    "1 reconciled transaction after Jan 31 (−$5.00) belongs to a later statement, so it isn’t counted in this one.",
  );
  await hints.getByText("Show it").click();
  await hints.getByRole("button", { name: "Mark it unreconciled" }).click();
  await expect(hints).toBeHidden();

  await form.getByLabel("Ending balance on the statement").fill("488.00");
  await expect(hints).toContainText("This row isn’t selected:");
  await expect(hints).toContainText("Lunch");
  await hints.getByRole("button", { name: "Select it" }).click();
  await expect(figures(page)).toContainText("Difference$0.00");
  await expect(hints).toBeHidden();
});
