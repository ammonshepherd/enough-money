import { expect, test, type Page } from "@playwright/test";
import {
  addAccount,
  addGroupWithEnvelopes,
  available,
  editCell,
  envelope,
  expectAssigned,
  goTo,
  openEnvelope,
  signInWithHousehold,
} from "./helpers";

const moveButton = (page: Page, name: string) =>
  envelope(page, name).getByRole("button", { name: `Move money from ${name}`, exact: false });

test.beforeEach(async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "1000" });
  await addGroupWithEnvelopes(page, "Everyday", ["Groceries", "Gas"]);
  await editCell(page, "Groceries", "assigned", "100");
});

test("tapping what is left moves money to another envelope", async ({ page }) => {
  // Nothing left in Gas: its amount is not a button.
  await expect(moveButton(page, "Gas")).toHaveCount(0);

  await moveButton(page, "Groceries").click();
  const dialog = page.getByRole("dialog", { name: "Move money" });
  await expect(dialog).toContainText("$100.00 can be moved");
  // Starts with everything that can be moved.
  await expect(dialog.getByLabel("Amount to move")).toHaveValue("100.00");
  // The amount comes first, selected so typing replaces it.
  await expect(dialog.getByRole("textbox").or(dialog.getByRole("combobox")).first()).toBeFocused();
  await expect(dialog.getByLabel("Amount to move")).toBeFocused();
  await page.keyboard.type("2500");
  await expect(dialog.getByLabel("Amount to move")).toHaveValue("25.00");

  // More than is left is refused.
  await dialog.getByLabel("Move to").fill("Gas");
  await dialog.getByLabel("Move to").press("Enter");
  await dialog.getByLabel("Amount to move").fill("150");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("You can move at most $100.00.");

  await dialog.getByLabel("Amount to move").fill("30");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(dialog).toBeHidden();

  // Both Assigned amounts change; Available to Assign does not.
  await expectAssigned(page, "Groceries", "$70.00");
  await expectAssigned(page, "Gas", "$30.00");
  await expect(envelope(page, "Gas").locator(".envelope-remaining")).toHaveText("$30.00");
  await expect(available(page)).toContainText("$900.00");
});

test("money can go back to Available to Assign", async ({ page }) => {
  await moveButton(page, "Groceries").click();
  const dialog = page.getByRole("dialog", { name: "Move money" });
  const picker = dialog.getByLabel("Move to");
  await picker.fill("avail");
  const matches = dialog.getByRole("listbox", { name: "Matches" });
  await expect(matches.getByRole("option")).toHaveText(["Available to Assign has $900.00"]);
  await matches.getByRole("option").click();
  await dialog.getByLabel("Amount to move").fill("40");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(dialog).toBeHidden();

  await expectAssigned(page, "Groceries", "$60.00");
  await expect(available(page)).toContainText("$940.00");
});

test("money can move into the envelope's own Saved", async ({ page }) => {
  await moveButton(page, "Groceries").click();
  const dialog = page.getByRole("dialog", { name: "Move money" });
  const picker = dialog.getByLabel("Move to");
  await picker.click();
  // Its own Saved comes first.
  await expect(dialog.getByRole("option").first()).toHaveText("Saved, in Groceries has $0.00");
  await dialog.getByRole("option").first().click();
  await expect(dialog).toContainText("its Assigned stays the same");
  await dialog.getByLabel("Amount to move").fill("40");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(dialog).toBeHidden();

  await expect(envelope(page, "Groceries").locator(".envelope-remaining")).toHaveText("$60.00");
  await expect(envelope(page, "Groceries")).toContainText("$40.00");
  await expectAssigned(page, "Groceries", "$100.00");
  await expect(available(page)).toContainText("$900.00");

  // Next month starts with the whole $100 in Saved, as if nothing had moved.
  await page.getByRole("link", { name: "Next month" }).click();
  const sheet = await openEnvelope(page, "Groceries");
  await expect(sheet.locator(".saved-panel-amount")).toHaveText("$100.00");
});

test("money released from Saved can move to another envelope", async ({ page }) => {
  // Next month, last month's $100 in Groceries is Saved and nothing is left yet.
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(moveButton(page, "Groceries")).toHaveCount(0);

  const sheet = await openEnvelope(page, "Groceries");
  const saved = sheet.getByRole("region", { name: "Saved" });
  await saved.getByRole("button", { name: "Move some into Remaining…" }).click();
  await saved.getByLabel("Amount to move into Remaining").fill("40");
  await saved.getByRole("button", { name: "Move", exact: true }).click();
  await expect(sheet.locator(".sheet-hero-amount")).toHaveText("$40.00");
  await sheet.getByRole("button", { name: "Close" }).click();

  await moveButton(page, "Groceries").click();
  const dialog = page.getByRole("dialog", { name: "Move money" });
  await expect(dialog).toContainText("$40.00 can be moved");
  await dialog.getByLabel("Move to").fill("Gas");
  await dialog.getByLabel("Move to").press("Enter");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(dialog).toBeHidden();

  // Gas gets the money; Available to Assign stays.
  await expect(envelope(page, "Groceries").locator(".envelope-remaining")).toHaveText("$0.00");
  await expect(envelope(page, "Gas").locator(".envelope-remaining")).toHaveText("$40.00");
  await expect(available(page)).toContainText("$900.00");
  // The sheet's money flow shows it went out (recorded in Assigned, below $0.00).
  const after = await openEnvelope(page, "Groceries");
  await expect(
    after.getByRole("region", { name: "Money flow this month" }).locator(".money-flow-line"),
  ).toHaveText([
    "Assigned & moved−$40.00",
    "Released from Saved+$40.00",
    "Spent$0.00",
    "Remaining$0.00",
  ]);
});

test("past months and card payment envelopes cannot move money out", async ({ page }) => {
  await addAccount(page, { name: "Visa", owed: "200" });
  // An account opened last month, so there is money to assign there.
  const lastMonth = new Date();
  lastMonth.setDate(1);
  lastMonth.setMonth(lastMonth.getMonth() - 1);
  const date = `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, "0")}-01`;
  await addAccount(page, { name: "Savings", balance: "100", date });
  await goTo(page, "Budget");
  await expect(envelope(page, "Visa payment")).toBeVisible();
  await expect(envelope(page, "Visa payment").locator("button.envelope-left")).toHaveCount(0);

  // Money assigned in last month stays there: a move would change this month's Saved.
  await page.getByRole("link", { name: "Previous month" }).click();
  const unused = page.getByRole("button", { name: /show unused/i });
  if (await unused.isVisible()) await unused.click();
  await editCell(page, "Gas", "assigned", "50");
  await expect(envelope(page, "Gas").locator(".envelope-remaining")).toHaveText("$50.00");
  await expect(moveButton(page, "Gas")).toHaveCount(0);
});
