import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
  addAccount,
  addTransaction,
  cancelSetup,
  goTo,
  openManage,
  signInWithHousehold,
  accountRow,
} from "./helpers";

test("export everything, then restore it into a new empty household", async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "100", date: "2030-01-01" });
  await addTransaction(page, { amount: "12.34", payee: "Corner Shop" });

  await openManage(page, "Backup");
  const card = page.getByRole("region", { name: "Backup" });

  const downloading = page.waitForEvent("download");
  await card.getByRole("button", { name: "Export all data" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^enough-money-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const path = await download.path();
  const file = JSON.parse(await readFile(path, "utf8")) as {
    format: string;
    transactions: { payee: string; amount: number }[];
  };
  expect(file.format).toBe("enough-money-backup");
  expect(file.transactions).toEqual([
    expect.objectContaining({ payee: "Corner Shop", amount: -1234 }),
  ]);
  await expect(card.getByRole("status")).toContainText("1 account");

  // Restore sits apart from Backup, in red. This household has data:
  // a file can be checked but not restored.
  await openManage(page, "Restore from Backup");
  const restore = page.getByRole("region", { name: "Restore from a backup" });
  await expect(restore).toContainText("only be restored into a household with no accounts");
  await restore.getByLabel("Backup file").setInputFiles(path);
  await expect(restore).toContainText("holds Test Home");
  await expect(restore.getByRole("button", { name: "Restore this backup" })).toHaveCount(0);

  // A reload empties the in-memory store: a brand-new household.
  await page.reload();
  await page.getByLabel("Email").fill("new@example.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Budget name").fill("Fresh");
  await page.getByRole("button", { name: "Create" }).click();
  await openManage(page, "Restore from Backup");
  const fresh = page.getByRole("region", { name: "Restore from a backup" });
  await expect(fresh).toContainText("holds no accounts or transactions yet");
  await fresh.getByLabel("Backup file").setInputFiles(path);
  await fresh.getByRole("button", { name: "Restore this backup" }).click();
  await expect(fresh.getByRole("status")).toContainText("Restored Test Home: 1 account");

  await goTo(page, "Accounts");
  await expect(accountRow(page, "Checking")).toBeVisible();
  // Restored, the household is no longer empty.
  await openManage(page, "Restore from Backup");
  await expect(page.getByRole("region", { name: "Restore from a backup" })).toContainText(
    "only be restored into a household with no accounts",
  );
});

test("a file that is not a backup is explained", async ({ page }) => {
  await signInWithHousehold(page);
  await openManage(page, "Restore from Backup");
  const card = page.getByRole("region", { name: "Restore from a backup" });
  await card
    .getByLabel("Backup file")
    .setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("[1]") });
  await expect(card).toContainText("not an EnoughMoney backup file");
});

test("restoring into a new budget asks first, then replaces its starter envelopes", async ({
  page,
}) => {
  // A new budget: only the starter envelopes, so it can still take a backup.
  await signInWithHousehold(page, { setup: true });
  await cancelSetup(page);
  await openManage(page, "Backup");
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("region", { name: "Backup" })
    .getByRole("button", { name: "Export all data" })
    .click();
  const path = await (await downloading).path();

  await openManage(page, "Restore from Backup");
  const restore = page.getByRole("region", { name: "Restore from a backup" });
  await expect(restore).toContainText("holds no accounts or transactions yet");
  await restore.getByLabel("Backup file").setInputFiles(path);
  const questions: string[] = [];
  // Cancel first: nothing happens.
  page.once("dialog", (dialog) => {
    questions.push(dialog.message());
    void dialog.dismiss();
  });
  await restore.getByRole("button", { name: "Restore this backup" }).click();
  expect(questions).toEqual([
    "Restoring this backup deletes this budget’s 2 groups and 6 envelopes, with anything planned in them. Go ahead?",
  ]);
  await expect(restore.getByRole("button", { name: "Restore this backup" })).toBeVisible();

  page.once("dialog", (dialog) => void dialog.accept());
  await restore.getByRole("button", { name: "Restore this backup" }).click();
  await expect(restore.getByRole("status")).toContainText("Restored Test Home");
  await goTo(page, "Budget");
  // The backup's six envelopes, not twelve.
  await expect(page.locator("div.envelope")).toHaveCount(6);
});
