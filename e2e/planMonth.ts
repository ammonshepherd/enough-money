import { expect, type Page } from "@playwright/test";
import {
  addAccount,
  chooseEnvelope,
  editCell,
  goTo,
  onPhone,
  openAddTransaction,
  openAllAccounts,
  signInWithHousehold,
} from "./helpers";

/** The day these tests run on: January 2030 is still going on. */
export const TODAY = "2030-01-20";

export const steps = (page: Page) => page.getByRole("dialog", { name: "Plan February 2030" });

/**
 * A budget with January 2030 planned (Rent $1,200, Food $400, nothing for
 * Fun) and $123.45 spent on food in January and $300.00 in December, seen on
 * TODAY; then February, where the planning steps open by themselves.
 */
export async function openFebruary(page: Page) {
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "5000", date: "2029-12-01" });
  await page.goto("./#budget/2030-01");
  await page.getByRole("button", { name: "Upload a plan CSV" }).click();
  const upload = page.getByRole("dialog", { name: "Upload a plan for January 2030" });
  await upload.getByLabel("CSV file").setInputFiles({
    name: "plan.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Income,,2000\nRent,Bills,1200\nFood,Everyday,400\nFun,Everyday,0"),
  });
  await upload.getByRole("button", { name: "Import 4 rows" }).click();
  await expect(upload).toBeHidden();
  await editCell(page, "Food", "assigned", "400");
  await page.goto("./#budget/2029-12");
  await page.getByRole("button", { name: /not used this month/ }).click();
  await editCell(page, "Food", "assigned", "300");

  await openAllAccounts(page);
  for (const [date, amount] of [
    ["2029-12-10", "300.00"],
    ["2030-01-15", "123.45"],
  ] as const) {
    // A phone opens the form in a dialog, a desktop in the panel.
    if (onPhone()) await openAddTransaction(page);
    else await page.getByRole("button", { name: "Add transaction", exact: true }).click();
    const form = page.getByRole("form", { name: "Add a transaction" });
    await form.getByLabel("Date").fill(date);
    await form.getByLabel("Amount").fill(amount);
    await form.getByLabel("Payee").fill("Market");
    await chooseEnvelope(form.getByLabel("Envelope"), "Food");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toHaveCount(0);
  }

  await goTo(page, "Budget");
  await page.goto("./#budget/2030-02");
  await expect(steps(page)).toBeVisible();
}

/** The whole walk-through, the same on a phone and a desktop. */
export async function planFebruary(page: Page) {
  const dialog = steps(page);
  const next = dialog.getByRole("button", { name: "Next" });

  // 1. Expected income: one tap on January's, or typed.
  await expect(dialog).toContainText("Step 1 of 3 · February 2030");
  await dialog.getByRole("button", { name: /^January 2030’s Expected income/ }).click();
  const income = dialog.getByLabel("Expected income for February 2030");
  await expect(income).toHaveValue("2000.00");
  await income.fill("1900.00");
  await income.press("Enter");

  // 2. January's envelopes are selected; a new one is added and selected.
  await expect(dialog).toContainText("January’s envelopes are selected.");
  await expect(dialog.getByRole("checkbox", { name: "Rent" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "Fun" })).not.toBeChecked();
  await dialog.getByRole("button", { name: "Add an envelope to Everyday" }).click();
  await dialog.getByLabel("New envelope in Everyday").fill("Gifts");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByRole("checkbox", { name: "Gifts" })).toBeChecked();
  await dialog.getByRole("checkbox", { name: "Rent" }).uncheck();
  await dialog.getByRole("checkbox", { name: "Food" }).uncheck();
  await dialog.getByRole("checkbox", { name: "Gifts" }).uncheck();
  await expect(next).toBeDisabled();
  await dialog.getByRole("button", { name: "Select all" }).click();
  await dialog.getByRole("checkbox", { name: "Fun" }).uncheck();
  await next.click();

  // 3. Amounts start from January's plan, beside what was spent.
  const food = dialog.locator(".plan-row", { hasText: "Food" });
  await expect(food).toContainText("$123.45"); // January so far
  await expect(food).toContainText("$300.00"); // the average: December only
  await expect(dialog.getByRole("textbox", { name: "Planned for Fun" })).toHaveCount(0);
  await expect(food.getByRole("textbox")).toHaveValue("400.00");
  await expect(dialog.getByRole("status")).toContainText("$300.00 left to plan");
  await dialog.getByRole("button", { name: "Spending" }).click();
  await expect(food.getByRole("textbox")).toHaveValue("123.45");

  // Over the Expected income, it cannot be saved.
  const rent = dialog.getByRole("textbox", { name: "Planned for Rent" });
  await rent.fill("1800.00");
  const save = dialog.getByRole("button", { name: "Save plan" });
  await expect(dialog.getByRole("status")).toContainText("Over planned $23.45");
  await expect(save).toBeDisabled();
  await rent.fill("1200.00");
  await rent.press("Enter"); // on to the next amount, not saved
  await expect(food.getByRole("textbox")).toBeFocused();
  await expect(dialog.getByRole("status")).toContainText("$576.55 left to plan");
  await save.click();
  await expect(dialog).toHaveCount(0);
}
