import { expect, test, type Page } from "@playwright/test";
import {
  addAccount,
  addGroupWithEnvelopes,
  addTransaction,
  available,
  editCell,
  envelope,
  goTo,
  openAllAccounts,
  openEnvelope,
  pickerChoices,
  signInWithHousehold,
  chooseEnvelope,
  editActivityRow,
  openActivityMonth,
  openAddTransaction,
} from "./helpers";

test.beforeEach(async ({ page }) => {
  page.on("dialog", (dialog) => void dialog.accept()); // confirm() prompts
  await signInWithHousehold(page);
});

const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const newAccount = (page: Page, name: string, opening: string, card = false) =>
  addAccount(page, card ? { name, owed: opening } : { name, balance: opening });

test("the sheet shows what is left, the plan and the month's transactions", async ({ page }) => {
  await newAccount(page, "Checking", "1000");
  await addGroupWithEnvelopes(page, "Weekly Basics", ["Groceries"]);
  await editCell(page, "Groceries", "assigned", "300");
  await editCell(page, "Groceries", "planned", "300");
  await addTransaction(page, { amount: "120", payee: "Market", envelope: "Groceries" });
  await goTo(page, "Budget");

  const sheet = await openEnvelope(page, "Groceries");
  await expect(sheet.locator(".sheet-eyebrow")).toHaveText("Weekly Basics");
  await expect(sheet.getByRole("heading", { name: "Groceries" })).toBeVisible();
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$180.00");
  // Money flow: the amounts that add up to Remaining.
  const flow = sheet.getByRole("region", { name: "Money flow this month" });
  await expect(flow.locator(".money-flow-line")).toHaveText([
    "Assigned & moved+$300.00",
    "Spent−$120.00",
    "Remaining$180.00",
  ]);
  await expect(sheet.locator(".plan-line")).toHaveText(
    "Spent −$120.00 of $300.00 planned$180.00 under",
  );
  const activity = sheet.getByRole("region", { name: "Groceries transactions" });
  await expect(activity.getByRole("listitem")).toHaveCount(1);
  await expect(activity.getByRole("listitem")).toContainText("Market");
  await expect(activity.getByRole("listitem")).toContainText("-$120.00");

  // Planned edits here too: Enter saves, and the page behind updates.
  const planned = sheet.getByLabel("Planned amount for Groceries");
  await expect(planned).toHaveValue("300.00");
  await planned.fill("100");
  await planned.press("Enter");
  await expect(sheet.locator(".plan-line")).toHaveText(
    "Spent −$120.00 of $100.00 planned$20.00 over",
  );
  await expect(sheet.locator(".plan-line")).toHaveClass(/over/);

  // Escape undoes the typing without closing the sheet.
  await planned.fill("5.00");
  await planned.press("Escape");
  await expect(planned).toHaveValue("100.00");
  await expect(sheet).toBeVisible();

  // Assigned opens the number pad over the sheet, checked as on the row:
  // refused, the pad says why, and cancelling keeps the amount.
  const assigned = sheet.getByRole("button", { name: /^Edit assigned amount for Groceries/ });
  const pad = page.getByRole("dialog", { name: "Assigned for Groceries" });
  const press = async (...keys: string[]) => {
    for (const key of keys) await pad.getByRole("button", { name: key, exact: true }).click();
  };
  await assigned.click();
  await press("5", "0", "0", "0", "0", "0", "Assign");
  await expect(pad.getByRole("alert")).toHaveText("Only $700.00 available to assign.");
  await pad.getByRole("button", { name: "Cancel" }).click();
  await expect(pad).toBeHidden();
  await expect(assigned).toContainText("$300.00");
  await expect(sheet).toBeVisible();
  // + adds to what is there; the equation shows in the field as it is typed.
  await assigned.click();
  await press("Plus", "5", "0", "0", "0");
  await expect(assigned).toContainText("300.00 + 50.00");
  await expect(pad).toContainText("= $350.00");
  await press("Assign");
  await expect(pad).toBeHidden();
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$230.00");

  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
  await expect(envelope(page, "Groceries").locator(".envelope-remaining")).toHaveText("$230.00");
  await expect(available(page)).toContainText("$650.00");
});

test("tapping a transaction in the sheet opens it to edit, over the sheet", async ({ page }) => {
  await newAccount(page, "Checking", "1000");
  await addGroupWithEnvelopes(page, "Everyday", ["Groceries", "Fun"]);
  await editCell(page, "Groceries", "assigned", "300");
  await editCell(page, "Fun", "assigned", "100");
  await addTransaction(page, { amount: "120", payee: "Market", envelope: "Groceries" });
  await addTransaction(page, { amount: "15", payee: "Bakery", envelope: "Groceries" });
  await goTo(page, "Budget");

  const sheet = await openEnvelope(page, "Groceries");
  const activity = sheet.getByRole("region", { name: "Groceries transactions" });
  const edit = page.getByRole("dialog", { name: "Edit transaction" });

  // Edit the amount: the sheet behind updates and stays open.
  await activity.getByRole("button", { name: /^Edit Market, -\$120\.00, / }).click();
  await expect(edit.getByLabel("Payee")).toHaveValue("Market");
  await edit.getByLabel("Amount").fill("100");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(sheet).toBeVisible();
  await expect(activity.getByRole("listitem").filter({ hasText: "Market" })).toContainText(
    "-$100.00",
  );
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$185.00");

  // Escape closes only the edit dialog.
  await activity.getByRole("button", { name: /^Edit Market/ }).click();
  await expect(edit).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(edit).toBeHidden();
  await expect(sheet).toBeVisible();

  // Moving it to another envelope takes it off this list.
  await activity.getByRole("button", { name: /^Edit Market/ }).click();
  await chooseEnvelope(edit.getByLabel("Envelope"), "Fun");
  // Fun has only $100: exactly enough, so no cover prompt.
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(activity.getByRole("listitem")).toHaveCount(1);
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$285.00");

  // Deleting from the dialog removes it too.
  await activity.getByRole("button", { name: /^Edit Bakery/ }).click();
  await edit.getByRole("button", { name: "Delete transaction" }).click();
  await expect(edit).toBeHidden();
  await expect(activity).toContainText("No transactions in this envelope this month.");
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$300.00");
});

test("spending a month's leftover that next month already released asks to cover it", async ({
  page,
}) => {
  await newAccount(page, "Checking", "1000");
  await addGroupWithEnvelopes(page, "Often", ["Gifts"]);
  await editCell(page, "Gifts", "assigned", "50");

  // Next month releases the whole $50 that this month leaves over.
  await page.getByRole("link", { name: "Next month" }).click();
  const sheet = await openEnvelope(page, "Gifts");
  const saved = sheet.getByRole("region", { name: "Saved" });
  await saved.getByRole("button", { name: "Move some into Remaining…" }).click();
  await saved.getByLabel("Amount to move into Remaining").fill("50");
  await saved.getByRole("button", { name: "Move", exact: true }).click();
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$50.00");
  await sheet.getByRole("button", { name: "Close" }).click();
  await page.getByRole("link", { name: "Previous month" }).click();

  // $20 fits this month's $50, but that $50 is already spoken for next month.
  await addTransaction(page, { amount: "20", payee: "Card shop", envelope: "Gifts" });
  const cover = page.getByRole("alertdialog");
  await expect(cover).toContainText("Gifts would be $20.00 short");
  await expect(cover).toContainText(
    /What Gifts had left in .* was carried into .*\. \$20\.00 of it is still there\./,
  );
  // Next month hasn't spent it, so it can go back: offered first (it uses no
  // other money), even ahead of Available to Assign on a new transaction.
  await expect(cover.getByLabel("Cover from 1")).toHaveValue(/^Gifts in \w+$/);
  const choices = await pickerChoices(cover.getByLabel("Cover from 1"));
  await expect(choices.nth(1)).toContainText("Available to Assign");
  await chooseEnvelope(cover.getByLabel("Cover from 1"), "Available to Assign");
  await cover.getByRole("button", { name: "Cover and save" }).click();

  // Next month's Saved stays at $0.00 rather than going negative.
  await goTo(page, "Budget");
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(envelope(page, "Gifts")).toContainText("Saved $0.00");
});

test("a shortfall is covered from several places, an amount from each", async ({ page }) => {
  await newAccount(page, "Checking", "90");
  await addGroupWithEnvelopes(page, "Often", ["Gifts", "Clothes", "Gas"]);
  await editCell(page, "Gifts", "assigned", "50");
  await editCell(page, "Clothes", "assigned", "15");
  await editCell(page, "Gas", "assigned", "13");

  // Next month moves the $50 left over into Remaining and spends $20 of it.
  await page.getByRole("link", { name: "Next month" }).click();
  const sheet = await openEnvelope(page, "Gifts");
  const saved = sheet.getByRole("region", { name: "Saved" });
  await saved.getByRole("button", { name: "Move some into Remaining…" }).click();
  await saved.getByLabel("Amount to move into Remaining").fill("50");
  await saved.getByRole("button", { name: "Move", exact: true }).click();
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$50.00");
  await sheet.getByRole("button", { name: "Close" }).click();
  const nextMonth = new Date();
  nextMonth.setDate(1);
  nextMonth.setMonth(nextMonth.getMonth() + 1);
  const form = await openAddTransaction(page);
  await form.getByLabel("Amount").fill("20");
  await form.getByLabel("Payee").fill("Ribbon");
  await chooseEnvelope(form.getByLabel("Envelope"), "Gifts");
  await form.getByLabel("Date").fill(iso(nextMonth));
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden();

  // $50 spent this month: $30 is still there next month; no one place has the other $20.
  await addTransaction(page, { amount: "50", payee: "Card shop", envelope: "Gifts" });
  const cover = page.getByRole("alertdialog");
  const save = cover.getByRole("button", { name: "Cover and save" });
  await expect(cover).toContainText("$20.00 of it is spent and $30.00 is still there.");
  await expect(cover.getByLabel("Cover from 1")).toHaveValue(/^Gifts in \w+$/);
  await expect(cover.getByLabel("Amount 1")).toHaveValue("30.00");
  await expect(cover.getByRole("status")).toHaveText("$20.00 still to cover");
  await expect(save).toBeDisabled();

  // Each pick fills in what it can give; the next line follows while short.
  await chooseEnvelope(cover.getByLabel("Cover from 2"), "Available to Assign");
  await expect(cover.getByLabel("Amount 2")).toHaveValue("12.00");
  await expect(cover.getByRole("status")).toHaveText("$8.00 still to cover");
  const choices = await pickerChoices(cover.getByLabel("Cover from 3"));
  await expect(choices).toHaveText(["Clothes has $15.00", "Gas has $13.00"]);
  await chooseEnvelope(cover.getByLabel("Cover from 3"), "Clothes");
  await expect(cover.getByLabel("Amount 3")).toHaveValue("8.00");
  await expect(cover.getByRole("status")).toHaveText("Covers all $50.00");
  await expect(cover.getByLabel("Cover from 4")).toHaveCount(0);

  // Amounts can be typed: too much is refused, less asks for another line.
  await cover.getByLabel("Amount 3").fill("16.00");
  await expect(cover.getByRole("status")).toHaveText("Clothes has $15.00.");
  await expect(save).toBeDisabled();
  await cover.getByLabel("Amount 3").fill("9.00");
  await expect(cover.getByRole("status")).toHaveText("$1.00 too much");
  await expect(save).toBeDisabled();
  await cover.getByLabel("Amount 3").fill("5.00");
  await chooseEnvelope(cover.getByLabel("Cover from 4"), "Gas");
  await expect(cover.getByLabel("Amount 4")).toHaveValue("3.00");
  // An amount of nothing takes its line away.
  await cover.getByLabel("Amount 4").fill("0.00");
  await cover.getByLabel("Amount 3").fill("8.00");
  await expect(cover.getByLabel("Cover from 4")).toHaveCount(0);
  await save.click();
  await expect(cover).toBeHidden();

  // Each place gave its part: next month (still on screen in Budget), then this one.
  const left = (name: string) => envelope(page, name).locator(".envelope-remaining");
  await goTo(page, "Budget");
  await expect(envelope(page, "Gifts")).toContainText("Saved $0.00");
  await expect(left("Gifts")).toHaveText("$0.00");
  await page.getByRole("link", { name: "Previous month" }).click();
  await expect(left("Clothes")).toHaveText("$7.00");
  await expect(left("Gas")).toHaveText("$13.00");
  // The $20 stays here on paper: it is what next month spent.
  await expect(left("Gifts")).toHaveText("$20.00");
});

test("the cover prompt uses Available to Assign before Saved", async ({ page }) => {
  const opened = new Date();
  opened.setDate(1);
  opened.setMonth(opened.getMonth() - 1);
  await addAccount(page, { name: "Checking", balance: "1000", date: iso(opened) });
  await goTo(page, "Budget");
  await addGroupWithEnvelopes(page, "Often", ["Gifts"]);
  // Last month's $50 is Saved this month (transactions are added today).
  await page.getByRole("link", { name: "Previous month" }).click();
  await editCell(page, "Gifts", "assigned", "50");
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(envelope(page, "Gifts")).toContainText("Saved $50.00");
  await expect(available(page)).toContainText("$950.00");

  // Available to Assign has enough: it is chosen, and Saved is left alone.
  await addTransaction(page, { amount: "30", payee: "Card shop", envelope: "Gifts" });
  let cover = page.getByRole("alertdialog");
  await expect(cover).toContainText("Gifts would be $30.00 short");
  await expect(cover.getByLabel("Cover from 2")).toHaveCount(0);
  await expect(cover.getByLabel("Cover from 1")).toHaveValue("Available to Assign");
  await cover.getByRole("button", { name: "Cover and save" }).click();
  await expect(cover).toBeHidden();
  await goTo(page, "Budget");
  await expect(envelope(page, "Gifts")).toContainText("Saved $50.00");
  await expect(available(page)).toContainText("$920.00");

  // Saved is still there to choose instead.
  await addTransaction(page, { amount: "20", payee: "Wrapping", envelope: "Gifts" });
  cover = page.getByRole("alertdialog");
  await chooseEnvelope(cover.getByLabel("Cover from 1"), "Gifts’ Saved");
  await cover.getByRole("button", { name: "Cover and save" }).click();
  await expect(cover).toBeHidden();
  await goTo(page, "Budget");
  await expect(envelope(page, "Gifts")).toContainText("Saved $30.00");
  await expect(available(page)).toContainText("$920.00");

  // Editing offers the same: Available to Assign first, Saved still there to choose.
  await openAllAccounts(page);
  await editActivityRow(page, "Wrapping");
  const form = page.getByRole("form", { name: "Edit transaction" });
  await form.getByLabel("Amount").first().fill("30");
  await form.getByRole("button", { name: "Save changes" }).click();
  cover = page.getByRole("alertdialog");
  const from = cover.getByLabel("Cover from 1");
  await expect(from).toHaveValue("Available to Assign");
  const choices = await pickerChoices(from);
  await expect(choices.nth(0)).toContainText("Available to Assign");
  await expect(choices.nth(1)).toContainText("Gifts’ Saved");
  await chooseEnvelope(from, "Available to Assign");
  await cover.getByRole("button", { name: "Cover and save" }).click();
  await expect(cover).toBeHidden();
  await goTo(page, "Budget");
  await expect(envelope(page, "Gifts")).toContainText("Saved $30.00");
  await expect(available(page)).toContainText("$910.00");
});

test("moving next month's spending into this month can undo next month's release", async ({
  page,
}) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  const today = new Date();
  const next = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const thisMonthDay = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-01`;
  const nextMonth = `${next.getFullYear()}-${pad(next.getMonth() + 1)}`;

  await newAccount(page, "Checking", "1000");
  await addGroupWithEnvelopes(page, "Often", ["Gifts"]);
  await editCell(page, "Gifts", "assigned", "50");

  // Next month releases this month's $50 and spends it.
  await page.getByRole("link", { name: "Next month" }).click();
  const sheet = await openEnvelope(page, "Gifts");
  const saved = sheet.getByRole("region", { name: "Saved" });
  await saved.getByRole("button", { name: "Move some into Remaining…" }).click();
  await saved.getByLabel("Amount to move into Remaining").fill("50");
  await saved.getByRole("button", { name: "Move", exact: true }).click();
  await sheet.getByRole("button", { name: "Close" }).click();
  const dialog = await openAddTransaction(page);
  await dialog.getByLabel("Amount").first().fill("50");
  await dialog.getByLabel("Payee").fill("Card shop");
  await dialog.getByLabel("Date").fill(`${nextMonth}-02`);
  await chooseEnvelope(dialog.getByLabel("Envelope").first(), "Gifts");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();

  // It belonged to this month: moving it back offers to undo next month's release.
  await openActivityMonth(page, nextMonth);
  await editActivityRow(page, "Card shop");
  const form = page.getByRole("form", { name: "Edit transaction" });
  await form.getByLabel("Date").fill(thisMonthDay);
  await form.getByRole("button", { name: "Save changes" }).click();
  const cover = page.getByRole("alertdialog");
  await expect(cover).toContainText("Gifts would be $50.00 short");
  await expect(cover.getByLabel("Cover from 1")).toHaveValue(/^Gifts in \w+$/);
  await cover.getByRole("button", { name: "Cover and save" }).click();
  await expect(cover).toBeHidden();

  // Next month (Budget opens in the month Accounts showed): nothing released,
  // nothing spent, nothing negative.
  await goTo(page, "Budget");
  const later = await openEnvelope(page, "Gifts");
  await expect(later.locator(".sheet-hero-amount")).toHaveText("$0.00");
  await expect(later.getByRole("region", { name: "Money flow this month" })).not.toContainText(
    "Released",
  );
  await later.getByRole("button", { name: "Close" }).click();
  await expect(envelope(page, "Gifts")).toContainText("Saved $0.00");
  // This month now spends the $50 it assigned.
  await page.getByRole("link", { name: "Previous month" }).click();
  const before = await openEnvelope(page, "Gifts");
  await expect(before.locator(".sheet-hero-amount")).toHaveText("$0.00");
});

test("Saved can be moved into Remaining from the sheet", async ({ page }) => {
  await newAccount(page, "Checking", "1000");
  await addGroupWithEnvelopes(page, "Often", ["Gifts"]);
  await editCell(page, "Gifts", "assigned", "50");

  // Nothing saved yet: a quiet panel, nothing to move.
  let sheet = await openEnvelope(page, "Gifts");
  const saved = sheet.getByRole("region", { name: "Saved" });
  await expect(saved).toContainText("Nothing saved yet");
  await expect(saved.getByRole("button", { name: "Move some into Remaining…" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close" }).click();

  // Next month the $50 is Saved.
  await page.getByRole("link", { name: "Next month" }).click();
  sheet = await openEnvelope(page, "Gifts");
  await expect(saved).toHaveClass(/^saved-panel$/);
  await expect(saved.locator(".saved-panel-amount")).toHaveText("$50.00");
  await expect(saved.locator('svg[aria-hidden="true"]')).toHaveCount(2);
  await saved.getByRole("button", { name: "Move some into Remaining…" }).click();
  const amount = saved.getByLabel("Amount to move into Remaining");
  await amount.fill("60");
  await saved.getByRole("button", { name: "Move", exact: true }).click();
  await expect(saved.getByRole("alert")).toHaveText("Only $50.00 is saved.");
  await amount.fill("20");
  await saved.getByRole("button", { name: "Move", exact: true }).click();
  await expect(saved.locator(".saved-panel-amount")).toHaveText("$30.00");
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$20.00");
  await expect(
    sheet.getByRole("region", { name: "Money flow this month" }).locator(".money-flow-line"),
  ).toHaveText([
    "Assigned & moved$0.00",
    "Released from Saved+$20.00",
    "Spent$0.00",
    "Remaining$20.00",
  ]);
  // Nothing planned this month.
  await expect(sheet.locator(".plan-line")).toHaveText("Spent $0.00 · nothing planned this month");
  // Moving Saved does not change Available to Assign.
  await expect(available(page)).toContainText("$950.00");
});

test("Remaining can be moved into Saved from the sheet, and back", async ({ page }) => {
  await newAccount(page, "Checking", "1000");
  await addGroupWithEnvelopes(page, "Often", ["Gifts"]);
  let sheet = await openEnvelope(page, "Gifts");
  const saved = sheet.getByRole("region", { name: "Saved" });
  // Nothing left: nothing to move in.
  await expect(saved.getByRole("button")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close" }).click();

  await editCell(page, "Gifts", "assigned", "50");
  sheet = await openEnvelope(page, "Gifts");
  await saved.getByRole("button", { name: "Move some into Saved…" }).click();
  const amount = saved.getByLabel("Amount to move into Saved");
  await amount.fill("60");
  await saved.getByRole("button", { name: "Move", exact: true }).click();
  await expect(saved.getByRole("alert")).toHaveText("You can move at most $50.00.");
  await amount.fill("20");
  await saved.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.locator(".notice-text")).toHaveText("Moved $20.00 to Saved");
  await expect(saved.locator(".saved-panel-amount")).toHaveText("$20.00");
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$30.00");
  const flow = sheet.getByRole("region", { name: "Money flow this month" });
  await expect(flow.locator(".money-flow-line")).toHaveText([
    "Assigned & moved+$50.00",
    "Moved to Saved−$20.00",
    "Spent$0.00",
    "Remaining$30.00",
  ]);
  await expect(available(page)).toContainText("$950.00");

  // Back again: the month is as it was.
  await saved.getByRole("button", { name: "Move some into Remaining…" }).click();
  await saved.getByLabel("Amount to move into Remaining").fill("20");
  await saved.getByRole("button", { name: "Move", exact: true }).click();
  await expect(saved).toContainText("Nothing saved yet");
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$50.00");
  await expect(flow.locator(".money-flow-line")).toHaveCount(3);
});

test("an envelope is deleted from its sheet", async ({ page }) => {
  await newAccount(page, "Checking", "100");
  await addGroupWithEnvelopes(page, "Everyday", ["Old", "Keep"]);
  const sheet = await openEnvelope(page, "Old");
  await sheet.getByRole("button", { name: "Delete envelope" }).click();
  await expect(sheet).toBeHidden();
  await expect(envelope(page, "Old")).toHaveCount(0);
  await expect(envelope(page, "Keep")).toBeVisible();
});

test("a card's payment envelope sheet shows what can be paid and takes assigning", async ({
  page,
}) => {
  await newAccount(page, "Checking", "1000");
  await newAccount(page, "Visa", "200", true);
  await goTo(page, "Budget");
  const sheet = await openEnvelope(page, "Visa payment");
  await expect(sheet.locator(".sheet-hero-label")).toHaveText("Available to pay");
  await expect(sheet.locator(".sheet-hero-parts")).toHaveText([
    "Owed -$200.00 · Remaining debt -$200.00",
    "Extra paid $0.00 this month · $0.00 this year",
  ]);
  await expect(sheet.getByRole("button", { name: "Delete envelope" })).toHaveCount(0);
  await sheet.getByLabel("Assign (negative to take back)").fill("150");
  await sheet.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$150.00");
  await expect(sheet.locator(".sheet-hero-parts")).toHaveText([
    "Owed -$200.00 · Remaining debt -$50.00",
    "Extra paid $0.00 this month · $0.00 this year",
  ]);
});

test("on a phone no field in the sheet makes iOS zoom in", async ({ page }) => {
  await addGroupWithEnvelopes(page, "Weekly Basics", ["Groceries"]);
  const sheet = await openEnvelope(page, "Groceries");
  // The group menu is the first field; focusing it would open it on an iPhone.
  await expect(sheet.getByRole("button", { name: "Close" })).toBeFocused();

  // Below 16px, iOS zooms in on a focused field and the page scrolls sideways.
  await sheet.getByRole("button", { name: "Set a goal…" }).click();
  const fields = sheet.locator("select, input:not([type=radio]):not([type=checkbox])");
  const sizes = await fields.evaluateAll((all) =>
    all.map((field) => parseFloat(getComputedStyle(field).fontSize)),
  );
  expect(sizes.length).toBeGreaterThan(3);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16);
});
