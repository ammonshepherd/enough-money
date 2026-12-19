import { expect, test, type Page } from "@playwright/test";
import {
  addAccount,
  available,
  envelope,
  goTo,
  openEnvelope,
  signInWithHousehold,
} from "./helpers";

test.beforeEach(async ({ page }) => {
  await signInWithHousehold(page);
});

const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** Assigns `amount` to the Visa payment envelope from its sheet, then closes it. */
async function assignToVisa(page: Page, amount: string) {
  const sheet = await openEnvelope(page, "Visa payment");
  await sheet.getByLabel("Assign (negative to take back)").fill(amount);
  await sheet.getByRole("button", { name: "Assign", exact: true }).click();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
}

test("Pay card fills in a payment of everything the card's envelope holds", async ({ page }) => {
  const opened = new Date();
  opened.setDate(1);
  opened.setMonth(opened.getMonth() - 1);
  await addAccount(page, { name: "Checking", balance: "1000", date: iso(opened) });
  await addAccount(page, { name: "Visa", owed: "200", date: iso(opened) });
  await goTo(page, "Budget");
  const visa = envelope(page, "Visa payment");
  // Nothing to pay with yet: no Pay card.
  await expect(visa.getByRole("button", { name: /^Pay card/ })).toHaveCount(0);

  // $150 assigned last month is Saved now; $20 more is assigned this month.
  await page.getByRole("link", { name: "Previous month" }).click();
  await assignToVisa(page, "150");
  // Pay card is only in the current month (the payment is dated today).
  await expect(visa.getByRole("button", { name: /^Pay card/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Next month" }).click();
  await assignToVisa(page, "20");
  await expect(available(page)).toContainText("$830.00");
  await expect(visa.locator(".envelope-left")).toHaveText("$170.00 available to pay");

  // The sheet has Pay card too.
  const sheet = await openEnvelope(page, "Visa payment");
  await expect(sheet.getByRole("button", { name: "Pay card" })).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();

  // The floating + stays clear of it, however far the page is scrolled.
  const payBox = (await visa.getByRole("button", { name: /^Pay card/ }).boundingBox())!;
  const plusBox = (await page.locator(".fab").boundingBox())!;
  expect(payBox.x + payBox.width).toBeLessThan(plusBox.x);

  // Pay card on the row: the form is filled in, nothing is saved yet.
  await visa.getByRole("button", { name: "Pay card: Visa payment" }).click();
  const form = page.getByRole("form", { name: "Pay card" });
  await expect(form.getByLabel("Amount")).toHaveValue("170.00");
  await expect(form.getByLabel("Payee")).toHaveValue("Payment to Visa");
  await expect(
    form.getByRole("combobox", { name: /^Account/ }).locator("option:checked"),
  ).toHaveText("Checking");
  await expect(form.getByLabel("To account").locator("option:checked")).toHaveText("Visa");
  await expect(page.locator(".card-debt")).toContainText("-$200.00");

  // Saving takes the $150 from Saved by itself: no cover prompt.
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  // Paid from the envelope: Available to Assign does not move.
  await expect(page.locator(".card-debt")).toContainText("-$30.00");
  await expect(available(page)).toContainText("$830.00");
  await expect(visa.locator(".envelope-left")).toHaveText("$0.00 available to pay");
  await expect(visa.getByRole("button", { name: /^Pay card/ })).toHaveCount(0);
});

test("Pay card reuses the account and payee of the card's last payment", async ({ page }) => {
  await addAccount(page, { name: "Checking", balance: "1000" });
  await addAccount(page, { name: "Savings", balance: "500" });
  await addAccount(page, { name: "Visa", owed: "200" });
  await goTo(page, "Budget");
  await assignToVisa(page, "100");
  const visa = envelope(page, "Visa payment");
  await visa.getByRole("button", { name: "Pay card: Visa payment" }).click();
  let form = page.getByRole("form", { name: "Pay card" });
  await form.getByRole("combobox", { name: /^Account/ }).selectOption({ label: "Savings" });
  await form.getByLabel("Payee").fill("Visa autopay");
  await form.getByLabel("Amount").fill("40");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden();

  await visa.getByRole("button", { name: "Pay card: Visa payment" }).click();
  form = page.getByRole("form", { name: "Pay card" });
  await expect(form.getByLabel("Amount")).toHaveValue("60.00");
  await expect(form.getByLabel("Payee")).toHaveValue("Visa autopay");
  await expect(
    form.getByRole("combobox", { name: /^Account/ }).locator("option:checked"),
  ).toHaveText("Savings");
});

test("a payment the card's Saved partly covers takes only the rest from Available to Assign", async ({
  page,
}) => {
  const opened = new Date();
  opened.setDate(1);
  opened.setMonth(opened.getMonth() - 1);
  await addAccount(page, { name: "Checking", balance: "1000", date: iso(opened) });
  await addAccount(page, { name: "Visa", owed: "500", date: iso(opened) });
  await goTo(page, "Budget");
  await page.getByRole("link", { name: "Previous month" }).click();
  await assignToVisa(page, "200");
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(available(page)).toContainText("$800.00");

  // Pay $300: the card's own $200 Saved goes first.
  const visa = envelope(page, "Visa payment");
  await visa.getByRole("button", { name: "Pay card: Visa payment" }).click();
  const form = page.getByRole("form", { name: "Pay card" });
  await form.getByLabel("Amount").fill("300");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  const cover = page.getByRole("alertdialog");
  await expect(cover).toContainText("Release $200.00 from Visa payment’s Saved.");
  await expect(cover.getByLabel("Then cover $100.00 from")).toHaveValue("Available to Assign");
  await cover.getByRole("button", { name: "Cover and save" }).click();
  await expect(cover).toBeHidden();
  await expect(available(page)).toContainText("$700.00");
  await expect(visa.locator(".envelope-left")).toHaveText("$0.00 available to pay");
});
