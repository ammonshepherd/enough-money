import { expect, test, type Page } from "@playwright/test";
import { missingForTests, readTestEnv } from "../scripts/testEnv";
import { watchCsp } from "../e2e/cspWatch";
import {
  activityRow,
  available,
  chooseEnvelope,
  editActivityRow,
  envelope,
  goTo,
  openAllAccounts,
} from "../e2e/helpers";

// Signs in to the real app against the test database as test user A and
// checks the seeded data shows up (data written by scripts/seed-test-db.ts).
const env = readTestEnv();
const skipReason = missingForTests(env);

test.skip(!!skipReason, skipReason ?? "");

async function signInAsA(page: Page) {
  await page.goto("./");
  await page.getByLabel("Email").fill(env.users.a.email);
  await page.getByLabel("Password").fill(env.users.a.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  // Longer than usual: right after the seeding, the test project's first
  // answers can take several seconds.
  await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible({
    timeout: 20_000,
  });
}

test("user A sees Test Household A's budget, accounts and transactions", async ({ page }) => {
  // The Content Security Policy lets the app reach the test project.
  const violations = await watchCsp(page);
  await signInAsA(page);
  for (const name of ["Rent", "Groceries", "Dining Out", "Test Visa payment"]) {
    await expect(page.locator(".envelope-name", { hasText: name })).toBeVisible();
  }
  // Household B's envelope is never visible to A.
  await expect(page.getByText("B Groceries")).toHaveCount(0);

  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  await nav.getByRole("link", { name: "Accounts" }).click();
  await expect(page.getByText("Test Checking")).toBeVisible();
  await expect(page.getByText("Test Visa", { exact: true })).toBeVisible();
  await expect(page.getByText("B Checking")).toHaveCount(0);

  await page.getByRole("link", { name: /^Open All accounts/ }).click();
  const review = page.getByRole("region", { name: "To review" });
  await expect(review.getByText("Mystery Charge")).toBeVisible();
  expect(await violations()).toEqual([]);
});

/**
 * One real write through the app to the database and back: giving the
 * Uncategorized "Mystery Charge" ($19.99) an envelope takes it from that
 * envelope and leaves Available to Assign alone. The test puts it back, so
 * the seeded data stays as the other tests expect.
 */
test("giving a charge to review an envelope saves to the database", async ({ page }) => {
  const violations = await watchCsp(page);
  await signInAsA(page);
  const fun = envelope(page, "Fun Money").locator(".envelope-remaining");
  await expect(fun).toHaveText("$60.00");
  const before = await available(page).textContent();

  const setEnvelope = async (name: string) => {
    await openAllAccounts(page);
    await editActivityRow(page, "Mystery Charge");
    const edit = page.getByRole("dialog", { name: "Edit transaction" });
    await chooseEnvelope(edit.getByLabel("Envelope"), name);
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(edit).toBeHidden();
  };

  try {
    await setEnvelope("Fun Money");
    // Other tests may have left more to review, so only this one must be gone.
    const review = page.getByRole("region", { name: "To review" });
    await expect(review.getByText("Mystery Charge")).toHaveCount(0);
    await expect(activityRow(page, "Mystery Charge")).toContainText("Fun Money");

    // Saved: a fresh load reads it back from the database.
    await page.reload();
    await goTo(page, "Budget");
    await expect(fun).toHaveText("$40.01");
    expect(await available(page).textContent()).toBe(before);
  } finally {
    await setEnvelope("Uncategorized");
  }
  await goTo(page, "Budget");
  await expect(fun).toHaveText("$60.00");
  expect(await violations()).toEqual([]);
});
