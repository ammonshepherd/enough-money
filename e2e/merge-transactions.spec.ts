import { expect, test, type Page } from "@playwright/test";
import {
  activityRow,
  addAccount,
  addGroupWithEnvelopes,
  chooseEnvelope,
  closeImportCsv,
  goTo,
  openAccount,
  openAddTransaction,
  openImportCsv,
  signInWithHousehold,
} from "./helpers";

// Made-up rows in the same layout as the bank's checking export.
const BANK = [
  "Account ID,Transaction ID,Date,Description,Check Number,Category,Tags,Amount,Balance",
  'X-1,20300105:1,01/05/30,POS 1234 CORNER GRCR,,,,"-$12.00","$488.00"',
].join("\n");
const csv = { name: "BANK.csv", mimeType: "text/csv", buffer: Buffer.from(BANK) };

async function importBank(page: Page) {
  const card = await openImportCsv(page, "Checking");
  await card.getByLabel("Bank CSV file").setInputFiles(csv);
  return card;
}

async function add(
  page: Page,
  tx: { payee: string; amount: string; date: string; envelope: string; inflow?: boolean },
) {
  const dialog = await openAddTransaction(page);
  if (tx.inflow) await dialog.getByRole("radio", { name: "Inflow" }).check();
  await dialog.getByLabel("Amount").first().fill(tx.amount);
  await dialog.getByLabel("Payee").fill(tx.payee);
  await dialog.getByLabel("Date").fill(tx.date);
  await chooseEnvelope(dialog.getByLabel("Envelope").first(), tx.envelope);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
}

const bar = (page: Page) => page.getByRole("toolbar", { name: "Selected transactions" });
const tick = (page: Page, payee: string) =>
  activityRow(page, payee).getByRole("checkbox").first().check();
const mergeDialog = (page: Page) => page.getByRole("dialog", { name: "Merge duplicates" });

/** Merge on the bar, or under More when the line is full. */
async function openMerge(page: Page) {
  const button = bar(page).getByRole("button", { name: "Merge duplicates" });
  if (await button.isVisible()) await button.click();
  else {
    await bar(page).getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Merge duplicates" }).click();
  }
  await expect(mergeDialog(page)).toBeVisible();
  return mergeDialog(page);
}

test.beforeEach(async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "500", date: "2030-01-01" });
  await goTo(page, "Budget");
  await addGroupWithEnvelopes(page, "Everyday", ["Groceries"]);
  // The bank row first, then the same purchase typed in (too late for the import to match it).
  const card = await importBank(page);
  await card.getByRole("button", { name: "Import 1 transaction" }).click();
  await expect(card.getByRole("status")).toContainText("Imported 1 transaction");
  await closeImportCsv(page);
  await openAccount(page, "Checking");
  await add(page, {
    payee: "Refund",
    amount: "20.00",
    date: "2030-01-02",
    envelope: "Groceries",
    inflow: true,
  });
  await add(page, {
    payee: "Corner Grocer",
    amount: "12.00",
    date: "2030-01-04",
    envelope: "Groceries",
  });
});

test("merges a typed purchase into its bank row, which never comes back", async ({ page }) => {
  // Merge shows from two ticked rows.
  await tick(page, "Corner Grocer");
  await expect(bar(page).getByRole("button", { name: "Merge duplicates" })).toHaveCount(0);
  await tick(page, "POS 1234 CORNER GRCR");

  const dialog = await openMerge(page);
  const kept = dialog.getByRole("region", { name: "Kept" });
  await expect(kept).toContainText("Corner Grocer");
  await expect(kept).toContainText("−$12.00");
  await expect(kept).toContainText("Groceries");
  await expect(kept).toContainText("From the bank");
  const gone = dialog.getByRole("region", { name: "Merged into it" });
  await expect(gone).toContainText("Corner Grocer");
  await expect(gone).toContainText("Typed in");
  await dialog.getByRole("button", { name: "Merge 2 transactions" }).click();
  await expect(dialog).toBeHidden();
  await expect(bar(page)).toHaveCount(0);

  // One row left: the bank's, with the typed name and envelope; nothing to review.
  await expect(activityRow(page, "Corner Grocer")).toHaveCount(1);
  await expect(activityRow(page, "Corner Grocer")).toContainText("Groceries");
  await expect(activityRow(page, "POS 1234 CORNER GRCR")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "To review" })).toHaveCount(0);

  // The same bank file again adds nothing.
  const card = await importBank(page);
  await expect(card.getByRole("status")).toContainText("0 new transactions");
});

test("refuses rows with different amounts", async ({ page }) => {
  await tick(page, "Refund");
  await tick(page, "Corner Grocer");
  const dialog = await openMerge(page);
  await expect(dialog).toContainText("Only transactions with the same amount can merge");
  await expect(dialog.getByRole("button", { name: "Merge" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(activityRow(page, "Refund")).toBeVisible();
});
