import { expect, test, type Page } from "@playwright/test";
import {
  activityRow,
  addAccount,
  addGroupWithEnvelopes,
  chooseEnvelope,
  editCell,
  openAccount,
  signInWithHousehold,
} from "./helpers";

// The selection bar's dialogs on a desktop (this project runs at 1280×800):
// they open in the right-hand panel, beside the list (v0.68.1).

const panel = (page: Page) => page.locator("aside.side-panel");
const bar = (page: Page) => page.getByRole("toolbar", { name: "Selected transactions" });
const select = (page: Page, payee: string) =>
  activityRow(page, payee).getByRole("checkbox").first().check();

async function runTool(page: Page, name: string) {
  const button = bar(page).getByRole("button", { name, exact: true });
  if (await button.isVisible()) return button.click();
  await bar(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menu", { name: "More actions" }).getByRole("menuitem", { name }).click();
}

async function add(page: Page, payee: string, amount: string) {
  await panel(page).getByRole("button", { name: "Add transaction" }).click();
  const form = panel(page).getByRole("form", { name: "Add a transaction" });
  await form.getByLabel("Payee").fill(payee);
  await form.getByLabel("Amount").fill(amount);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "1000" });
  await addGroupWithEnvelopes(page, "Everyday", ["Groceries", "Fuel", "Gifts"]);
  await addGroupWithEnvelopes(page, "Bills", ["Phone", "Rent", "Water"]);
  await editCell(page, "Groceries", "assigned", "100");
  await openAccount(page, "Checking");
  await add(page, "Lunch", "12.00");
  await add(page, "Shop", "5.00");
});

test("Envelope opens in the panel, and its list stays open to scroll", async ({ page }) => {
  await select(page, "Lunch");
  await select(page, "Shop");
  await runTool(page, "Put in an envelope");

  // In the panel, not over the page: the rows stay in view beside it.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(panel(page)).toHaveAccessibleName("Put in an envelope");
  await expect(activityRow(page, "Lunch")).toBeVisible();

  // Pressing the list anywhere but a name (its scrollbar, a group heading)
  // keeps it open.
  const field = panel(page).getByLabel("Envelope");
  await field.click();
  const list = panel(page).getByRole("listbox", { name: "Matches" });
  await expect(list).toBeVisible();
  await list.locator(".picker-group").first().click();
  await expect(list).toBeVisible();
  await expect(field).toBeFocused();

  await chooseEnvelope(field, "Groceries");
  await panel(page).getByRole("button", { name: "Put 2 transactions in envelope" }).click();
  await expect(panel(page)).toHaveAccessibleName("To review");
  await expect(activityRow(page, "Lunch")).toContainText("Groceries");
  await expect(activityRow(page, "Shop")).toContainText("Groceries");
});

test("every bar dialog opens in the panel, and Back returns", async ({ page }) => {
  await select(page, "Lunch");
  await select(page, "Shop");
  for (const [tool, name] of [
    ["Change payee", "Change the payee"],
    ["Change date", "Change the date"],
    ["Delete", "Delete transactions"],
    ["Merge duplicates", "Merge duplicates"],
  ] as const) {
    await runTool(page, tool);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(panel(page)).toHaveAccessibleName(name);
    await panel(page).getByRole("button", { name: "‹ Back to To review" }).click();
    await expect(panel(page)).toHaveAccessibleName("To review");
  }

  // Cancel closes it too, and the rows stay selected.
  await runTool(page, "Change payee");
  await panel(page).getByRole("button", { name: "Cancel" }).click();
  await expect(panel(page)).toHaveAccessibleName("To review");
  await expect(bar(page)).toContainText("2 selected");
});
