import { expect, test, type Page } from "@playwright/test";
import {
  addAccount,
  addGroupWithEnvelopes,
  addTransaction,
  editCell,
  signInWithHousehold,
} from "./helpers";

/** The pill (hidden from screen readers, which hear the live region instead). */
const pill = (page: Page) => page.locator(".notice-toast");

test("a brief notice says what an action did, over everything, then goes", async ({ page }) => {
  await signInWithHousehold(page);

  await addAccount(page, { name: "Checking", balance: "500" });
  await expect(pill(page)).toHaveText("Added Checking");
  // In the browser's top layer, so above any open dialog or sheet.
  expect(await pill(page).evaluate((el) => el.matches(":popover-open"))).toBe(true);
  // Screen readers hear it too.
  await expect(page.getByRole("status").filter({ hasText: "Added Checking" })).toHaveCount(1);

  // A new action replaces it; it goes by itself after a couple of seconds.
  // A transaction's notice says its amount and where it went.
  await addTransaction(page, { amount: "12.34", payee: "Corner shop" });
  await expect(pill(page)).toHaveText("−$12.34 from Checking, to review");
  await expect(pill(page)).toBeHidden({ timeout: 4000 });

  // Tapping it takes it away sooner.
  await addTransaction(page, { amount: "5.00", payee: "Bakery" });
  await expect(pill(page)).toHaveText("−$5.00 from Checking, to review");
  await pill(page).click();
  await expect(pill(page)).toBeHidden();
});

test("a notice says what the envelopes it touched have left", async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "500" });
  await addGroupWithEnvelopes(page, "Frequent", ["Groceries", "Gas"]);

  await editCell(page, "Groceries", "assigned", "200");
  await expect(pill(page).locator(".notice-text")).toHaveText("$200.00 assigned to Groceries");
  await expect(pill(page).locator(".notice-envelope")).toHaveText(["Groceries$200.00"]);

  await addTransaction(page, { amount: "45.20", payee: "Corner shop", envelope: "Groceries" });
  await expect(pill(page).locator(".notice-text")).toHaveText("−$45.20 from Groceries");
  await expect(pill(page).locator(".notice-envelope")).toHaveText(["Groceries$154.80"]);
  await expect(
    page.getByRole("status").filter({
      hasText: "−$45.20 from Groceries. Groceries $154.80 remaining",
    }),
  ).toHaveCount(1);
});
