import { expect, test } from "@playwright/test";
import {
  addAccount,
  addGroupWithEnvelopes,
  addTransaction,
  choosePageMenu,
  editCell,
  envelope,
  goTo,
  openEnvelope,
  signInWithHousehold,
} from "./helpers";

test.beforeEach(async ({ page }) => {
  page.on("dialog", (dialog) => void dialog.accept()); // confirm() prompts
  await signInWithHousehold(page);
});

const pad = (n: number) => String(n).padStart(2, "0");
/** The last day of the month `ahead` months from now, as YYYY-MM-DD. */
const endOfMonth = (ahead: number) => {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + ahead + 1, 0);
  return `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}`;
};

/** This month's name, as the goal's month note says it ("December"). */
const thisMonthName = () => new Date().toLocaleDateString("en-US", { month: "long" });
/** The month `ahead` months from now with its year ("February 2027"). */
const monthName = (ahead: number) => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + ahead, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
};

test("an envelope goal shows progress and the pace, and is archived once met", async ({ page }) => {
  await addAccount(page, { name: "Checking", balance: "5000" });
  await addAccount(page, { name: "Visa", owed: "0" });
  await addGroupWithEnvelopes(page, "Saving Up", ["Vacation"]);
  await editCell(page, "Vacation", "assigned", "300");

  let sheet = await openEnvelope(page, "Vacation");
  const goal = sheet.getByRole("region", { name: "Goal" });
  await goal.getByRole("button", { name: "Set a goal…" }).click();
  await goal.getByLabel("Goal amount for Vacation").fill("1200");

  // A date before today is refused.
  await goal.getByLabel("Goal date for Vacation").fill("2020-01-31");
  await goal.getByRole("button", { name: "Save goal" }).click();
  await expect(goal).toContainText("Pick a goal date from today on.");

  // Three months, this one included: $1,200.00 from the start of the month is
  // $400.00 a month. The $300.00 assigned this month counts toward this
  // month's share; once the rest is in, later months need $400.00 each.
  await goal.getByLabel("Goal date for Vacation").fill(endOfMonth(2));
  await goal.getByRole("button", { name: "Save goal" }).click();
  await expect(goal.locator(".goal-amount")).toHaveText("$1,200.00");
  await expect(goal.locator(".goal-have")).toHaveText("$300.00 saved · 25%");
  await expect(goal.locator(".goal-status")).toContainText("$900.00 to go · ");
  await expect(goal.locator(".goal-status")).toContainText(/months?, .*left|months? left/);
  await expect(goal.locator(".goal-month")).toHaveText(
    `$100.00 of $400.00 left to assign in ${thisMonthName()}`,
  );
  await expect(goal.locator(".goal-then")).toHaveText(
    `Then $400.00 a month through ${monthName(2)}`,
  );

  // Assigning the rest of this month's share: on track, and later months unchanged.
  await sheet.getByLabel("Close").click();
  await editCell(page, "Vacation", "assigned", "400");
  sheet = await openEnvelope(page, "Vacation");
  await expect(goal.locator(".goal-month")).toHaveText(`✓ On track for ${thisMonthName()}`);
  await expect(goal.locator(".goal-then")).toHaveText(
    `Then $400.00 a month through ${monthName(2)}`,
  );

  // Editing changes it; Planned and Remaining stay as they were.
  await goal.getByRole("button", { name: "Edit goal" }).click();
  await expect(goal.getByLabel("Goal amount for Vacation")).toHaveValue("1200.00");
  await goal.getByLabel("Goal amount for Vacation").fill("600");
  await goal.getByRole("button", { name: "Save goal" }).click();
  await expect(goal.locator(".goal-status")).toContainText("$200.00 to go");
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$400.00");

  // Reaching it: a full ring, "Goal reached" and Archive goal.
  await sheet.getByLabel("Close").click();
  await editCell(page, "Vacation", "assigned", "600");
  sheet = await openEnvelope(page, "Vacation");
  await expect(goal.locator(".goal-status")).toHaveText("Goal reached");
  await expect(goal.locator(".goal-have")).toHaveText("$600.00 saved · 100%");
  await goal.getByRole("button", { name: "Archive goal" }).click();
  await expect(goal.getByRole("button", { name: "Set a goal…" })).toBeVisible();

  // A card's payment envelope has no goal.
  await sheet.getByLabel("Close").click();
  sheet = await openEnvelope(page, "Visa payment");
  await expect(sheet.getByRole("region", { name: "Goal" })).toHaveCount(0);
});

test("a goal can be removed", async ({ page }) => {
  await addAccount(page, { name: "Checking", balance: "500" });
  await addGroupWithEnvelopes(page, "Saving Up", ["Bike"]);
  const sheet = await openEnvelope(page, "Bike");
  const goal = sheet.getByRole("region", { name: "Goal" });
  await goal.getByRole("button", { name: "Set a goal…" }).click();
  await goal.getByLabel("Goal amount for Bike").fill("400");
  await goal.getByLabel("Goal date for Bike").fill(endOfMonth(0));
  await goal.getByRole("button", { name: "Save goal" }).click();
  await expect(goal.locator(".goal-status")).toContainText("$400.00 to go");
  // The goal's own month asks for all of it, with no later months.
  await expect(goal.locator(".goal-month")).toHaveText(`Assign $400.00 in ${thisMonthName()}`);
  await expect(goal.locator(".goal-then")).toHaveCount(0);
  await goal.getByRole("button", { name: "Edit goal" }).click();
  await goal.getByRole("button", { name: "Remove goal" }).click();
  await expect(goal.getByRole("button", { name: "Set a goal…" })).toBeVisible();
});

test("monthly goals ask for money every month, and spending doesn't make them ask again", async ({
  page,
}) => {
  await addAccount(page, { name: "Checking", balance: "5000" });
  await addGroupWithEnvelopes(page, "Everyday", ["Groceries"]);
  await editCell(page, "Groceries", "assigned", "400");

  const sheet = await openEnvelope(page, "Groceries");
  const goal = sheet.getByRole("region", { name: "Goal" });
  await goal.getByRole("button", { name: "Set a goal…" }).click();
  await goal.getByRole("radio", { name: "Refill monthly" }).check();
  await expect(goal.getByLabel("Goal date for Groceries")).toHaveCount(0);
  await goal.getByLabel("Goal amount for Groceries").fill("600");
  await goal.getByRole("button", { name: "Save goal" }).click();
  await expect(goal.locator(".goal-amount")).toHaveText("Refill to $600.00");
  await expect(goal.locator(".goal-have")).toHaveText("$0.00 left over + $400.00 assigned");
  await expect(goal.locator(".goal-month")).toHaveText(
    `$200.00 left to assign in ${thisMonthName()}`,
  );

  // The same envelope with the other kind: the amount each month.
  await goal.getByRole("button", { name: "Edit goal" }).click();
  await goal.getByRole("radio", { name: "Set aside monthly" }).check();
  await goal.getByLabel("Goal amount for Groceries").fill("450");
  await goal.getByRole("button", { name: "Save goal" }).click();
  await expect(goal.locator(".goal-amount")).toHaveText("$450.00 a month");
  await expect(goal.locator(".goal-have")).toHaveText("$400.00 of $450.00 set aside");
  await sheet.getByRole("button", { name: "Close" }).click();

  // The row says what is left, until it is assigned; spending changes nothing.
  const line = envelope(page, "Groceries").locator(".envelope-goal");
  await expect(line).toHaveText("Goal: $50.00 left to assign");
  await choosePageMenu(page, "Compact rows");
  await expect(line).toBeHidden();
  await choosePageMenu(page, "Compact rows");
  await editCell(page, "Groceries", "assigned", "450");
  await expect(line).toHaveCount(0);
  await addTransaction(page, { payee: "Market", amount: "300.00", envelope: "Groceries" });
  await goTo(page, "Budget");
  await expect(envelope(page, "Groceries")).toContainText("$150.00");
  await expect(line).toHaveCount(0);

  // A goal is about today's month, so another month shows no line.
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(line).toHaveCount(0);
});

test("a goal repeats for a bill, starting from the envelope's due date", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2030-01-10T12:00:00"));
  await page.goto("about:blank"); // a fresh page, opened on that day
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "5000" });
  await addGroupWithEnvelopes(page, "Bills", ["Insurance"]);

  const sheet = await openEnvelope(page, "Insurance");
  await sheet.getByRole("radio", { name: "Yearly" }).check();
  await sheet
    .getByRole("combobox", { name: "Month", exact: true })
    .selectOption({ label: "March" });
  await sheet.getByRole("combobox", { name: "Day", exact: true }).selectOption({ label: "3rd" });

  const goal = sheet.getByRole("region", { name: "Goal" });
  await goal.getByRole("button", { name: "Set a goal…" }).click();
  await expect(goal.getByLabel("Goal date for Insurance")).toHaveValue("2030-03-03");
  await expect(goal.getByLabel("How the goal for Insurance repeats")).toHaveValue("12");
  await goal.getByLabel("Goal amount for Insurance").fill("600");
  await goal.getByRole("button", { name: "Save goal" }).click();
  await expect(goal.locator(".goal-date")).toHaveText("by Mar 3, 2030 · every year");
  await expect(goal.locator(".goal-month")).toHaveText("Assign $200.00 in January");
  await expect(goal.locator(".goal-then")).toHaveText("Then $200.00 a month through March 2030");
  await sheet.getByRole("button", { name: "Close" }).click();

  // Holding it all: ready, with nothing to archive.
  await editCell(page, "Insurance", "assigned", "600");
  await openEnvelope(page, "Insurance");
  await expect(goal.locator(".goal-status")).toHaveText("Ready for Mar 3, 2030");
  await expect(goal.getByRole("button", { name: "Archive goal" })).toHaveCount(0);
});
