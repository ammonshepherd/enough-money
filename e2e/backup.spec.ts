import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
  addAccount,
  addTransaction,
  goTo,
  openManage,
  signInWithHousehold,
  accountRow,
  activityRow,
  openAllAccounts,
} from "./helpers";

test("export everything, then restore it into a new budget", async ({ page }) => {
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

  // Change the budget, then restore: a new budget as the file was, the
  // changed one still there beside it.
  await addTransaction(page, { amount: "50", payee: "Later" });
  await openManage(page, "Restore from Backup");
  const restore = page.getByRole("region", { name: "New budget" });
  await expect(restore.getByRole("radio", { name: /^From a backup file/ })).toBeChecked();
  const create = restore.getByRole("button", { name: "Create budget" });
  await expect(create).toBeDisabled();
  await restore.getByLabel("Backup file", { exact: true }).setInputFiles(path);
  await expect(restore.getByRole("status")).toContainText("holds Test Home");
  await expect(restore.getByRole("status")).toContainText("1 account");
  await expect(restore.getByLabel("Budget name")).toHaveValue("Test Home (restored)");
  await create.click();
  await expect(page.locator(".budget-name")).toHaveText("Test Home (restored)");
  await openAllAccounts(page);
  await expect(activityRow(page, "Corner Shop")).toBeVisible();
  await expect(activityRow(page, "Later")).toHaveCount(0);
});

test("a backup can be the first budget", async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "100", date: "2030-01-01" });
  await openManage(page, "Backup");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export all data" }).click();
  const path = await (await downloading).path();

  // A reload empties the in-memory store: nobody has a budget yet.
  await page.reload();
  await page.getByLabel("Email").fill("new@example.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Restore from a backup file instead" }).click();
  const restore = page.getByRole("region", { name: "Restore a backup" });
  await restore.getByLabel("Backup file", { exact: true }).setInputFiles(path);
  await expect(restore.getByLabel("Budget name")).toHaveValue("Test Home");
  await restore.getByRole("button", { name: "Create budget" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible();
  await goTo(page, "Accounts");
  await expect(accountRow(page, "Checking")).toBeVisible();
});

test("a file that is not a backup is explained", async ({ page }) => {
  await signInWithHousehold(page);
  await openManage(page, "Restore from Backup");
  const card = page.getByRole("region", { name: "New budget" });
  await card
    .getByLabel("Backup file", { exact: true })
    .setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("[1]") });
  await expect(card).toContainText("not an EnoughMoney backup file");
});
