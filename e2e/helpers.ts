import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Signs in (the in-memory store accepts any password) and creates a
 * household. As before v0.70.0 (`em.memory.bare`, read by
 * src/models/store.ts): no starter envelopes and no setup overlay, since
 * these tests make their own; `setup: true` makes a new budget as a new
 * user gets it, the setup overlay open.
 */
export async function signInWithHousehold(page: Page, { setup = false } = {}) {
  if (!setup) await page.addInitScript(() => localStorage.setItem("em.memory.bare", "1"));
  await page.goto("./");
  await page.getByLabel("Email").fill("test@example.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Budget name").fill("Test Home");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible();
}

export const available = (page: Page) => page.getByRole("region", { name: "Available to Assign" });

export const envelope = (page: Page, name: string) =>
  page.locator("div.envelope").filter({ has: page.locator(".envelope-name", { hasText: name }) });

/** True in the phone-width test project (where Assigned is in the sheet, on the number pad). */
export const onPhone = () => test.info().project.name.startsWith("mobile");

/**
 * The keys that enter `value` on the number pad, which fills cents first:
 * a whole-dollar amount needs its cents typed too ("100" → "10000",
 * "+50" → "+5000"); one with a period is typed as it is.
 */
export const padKeys = (value: string) =>
  value.replace(/[\d.]+/g, (amount) => (amount.includes(".") ? amount : `${amount}00`));

/**
 * Types a new amount into an envelope's Planned or Assigned cell and presses
 * Enter. On a phone Assigned is set in the envelope sheet with the number pad,
 * which takes typed keys too; the sheet is closed afterwards.
 */
export async function editCell(
  page: Page,
  name: string,
  cell: "planned" | "assigned",
  value: string,
) {
  const row = envelope(page, name);
  if (cell === "assigned" && onPhone()) {
    // Phone rows have no Assigned cell (v0.40.0): use the sheet's number pad.
    const sheet = await openEnvelope(page, name);
    await sheet.getByRole("button", { name: /^Edit assigned amount/ }).click();
    const pad = page.getByRole("dialog", { name: `Assigned for ${name}` });
    await pad.waitFor();
    await page.keyboard.type(padKeys(value));
    await page.keyboard.press("Enter");
    // Refused: the pad stays open with the reason (see expectAssignedError).
    await Promise.race([pad.waitFor({ state: "hidden" }), pad.getByRole("alert").waitFor()]);
    if (await pad.isVisible()) return;
    await sheet.getByRole("button", { name: "Close" }).click();
    await sheet.waitFor({ state: "hidden" });
    return;
  }
  await row.getByRole("button", { name: new RegExp(`^Edit ${cell} amount`) }).click();
  const input = row.getByRole("textbox", { name: new RegExp(`^${cell} amount`, "i") });
  await input.fill(value);
  await input.press("Enter");
}

/**
 * Checks the error after editCell(…, "assigned", …): on a phone it shows in
 * the sheet's number pad, which stays open until cancelled (closed here,
 * with the sheet); on a
 * desktop it shows in the row.
 */
export async function expectAssignedError(page: Page, name: string, message: string | RegExp) {
  if (!onPhone()) {
    await expect(envelope(page, name).getByRole("alert")).toHaveText(message);
    return;
  }
  const pad = page.getByRole("dialog", { name: `Assigned for ${name}` });
  await expect(pad.getByRole("alert")).toHaveText(message);
  await pad.getByRole("button", { name: "Cancel" }).click();
  await expect(pad).toBeHidden();
  // The pad was opened from the envelope sheet: close that too.
  const sheet = page.getByRole("dialog", { name: `${name} envelope` });
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
}

/**
 * Checks an envelope's Assigned: in its row on a desktop; on a phone, whose
 * rows show only Planned and Spent, in its sheet (opened and closed here).
 */
export async function expectAssigned(page: Page, name: string, text: string) {
  if (!onPhone()) {
    await expect(envelope(page, name).locator(".cell.assigned")).toContainText(text);
    return;
  }
  const sheet = await openEnvelope(page, name);
  await expect(sheet.getByRole("button", { name: /^Edit assigned amount/ })).toContainText(text);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
}

/** Opens the page menu (phone header, top right) and returns its list. */
export async function openPageMenu(page: Page) {
  await page
    .locator(".app-header")
    .getByRole("button", { name: / menu$/ })
    .click();
  const menu = page.getByRole("menu");
  await menu.waitFor();
  return menu;
}

/** An option in an open page menu, by its exact name (any kind: action, on/off or one of a group). */
export const menuOption = (menu: Locator, name: string) =>
  menu
    .getByRole("menuitem", { name, exact: true })
    .or(menu.getByRole("menuitemcheckbox", { name, exact: true }))
    .or(menu.getByRole("menuitemradio", { name, exact: true }));

/** Opens the page menu and chooses an option (the menu then closes). */
export async function choosePageMenu(page: Page, name: string) {
  const menu = await openPageMenu(page);
  await menuOption(menu, name).click();
  await expect(menu).toBeHidden();
}

/** Opens an envelope's sheet (tap the top line of its row). */
export async function openEnvelope(page: Page, name: string) {
  await envelope(page, name).locator(".envelope-top").click();
  const sheet = page.getByRole("dialog", { name: `${name} envelope` });
  await sheet.waitFor();
  return sheet;
}

/**
 * Adds an account on Accounts: Add account in the page menu opens the form in
 * a sheet on a phone; on a desktop it is in the panel. A card takes the amount `owed`.
 */
export async function addAccount(
  page: Page,
  account: { name: string; balance?: string; owed?: string; date?: string; tracking?: boolean },
) {
  await goTo(page, "Accounts");
  const form = page.getByRole("form", { name: "Add an account" });
  // A phone opens the form from the page menu; a desktop has it in the panel.
  if (onPhone()) await choosePageMenu(page, "Add account");
  await expect(form).toBeVisible();
  if (account.tracking) await form.getByRole("radio", { name: "Tracking" }).check();
  if (account.owed !== undefined) {
    await form.getByRole("radio", { name: "Credit card" }).check();
    await form.getByLabel("Amount owed on the opening date").fill(account.owed);
  } else if (account.balance !== undefined) {
    await form.getByLabel("Opening balance").fill(account.balance);
  }
  await form.getByLabel("Account name").fill(account.name);
  if (account.date) await form.getByLabel("Opening date", { exact: true }).fill(account.date);
  await form.getByRole("button", { name: "Add account" }).click();
  await expect(accountRow(page, account.name)).toBeVisible();
}

/** An account's row in the Accounts list (opens it). */
export const accountRow = (page: Page, name: string) =>
  page.locator("a.account-row").filter({
    has: page.locator(".account-row-name", { hasText: new RegExp(`^${name}$`) }),
  });

/** Opens an account from the Accounts list. */
export async function openAccount(page: Page, name: string) {
  await goTo(page, "Accounts");
  await accountRow(page, name).click();
  await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
}

/** Opens an account and its edit form (a sheet on a phone, the panel on a desktop). */
export async function editAccount(page: Page, name: string) {
  await openAccount(page, name);
  await page.getByRole("button", { name: `Edit ${name}` }).click();
  const form = page.getByRole("form", { name: `Edit ${name}` });
  await expect(form).toBeVisible();
  return form;
}

/** Opens All accounts (the old Activity page) for the month shown. */
export async function openAllAccounts(page: Page) {
  await goTo(page, "Accounts");
  await page.getByRole("link", { name: /^Open All accounts/ }).click();
  await expect(page.getByRole("region", { name: "Transactions" })).toBeVisible();
}

export async function addTransaction(
  page: Page,
  tx: { amount: string; payee: string; envelope?: string; direction?: "Outflow" | "Inflow" },
) {
  await openAllAccounts(page);
  const form = await openAddTransaction(page);
  await form.getByRole("radio", { name: tx.direction ?? "Outflow" }).check();
  await form.getByLabel("Amount").fill(tx.amount);
  await form.getByLabel("Payee").fill(tx.payee);
  await chooseEnvelope(form.getByLabel("Envelope"), tx.envelope ?? "Uncategorized");
  await form.getByRole("button", { name: "Save", exact: true }).click();
}

/**
 * Picks an envelope (or a fixed choice like "Uncategorized") in an envelope
 * picker by typing its full name and pressing Enter.
 */
export async function chooseEnvelope(field: Locator, name: string) {
  await field.click();
  await field.fill(name);
  await field.press("Enter");
  await expect(field).toHaveValue(name);
}

/** Opens an envelope picker's list and returns its choices (each "Name has $X"). */
export async function pickerChoices(field: Locator) {
  await field.click();
  const list = field.page().getByRole("listbox", { name: "Matches" });
  await expect(list).toBeVisible();
  return list.getByRole("option");
}

/** Clicks the floating + button and returns the dialog it opens. */
export async function openAddTransaction(page: Page) {
  await page.getByRole("button", { name: "Add transaction", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add a transaction" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Shows a month ("2030-01") on All accounts, without reloading (the test store lives in memory). */
export async function openActivityMonth(page: Page, month: string) {
  await page.evaluate((m) => (location.hash = `#accounts/all/${m}`), month);
  await expect(page.getByRole("region", { name: "Transactions" })).toBeVisible();
}

/** The transaction row (with any split parts) whose payee is exactly `payee` (ignoring case). */
export const activityRow = (page: Page, payee: string) =>
  page
    .getByRole("region", { name: "Transactions" })
    .locator(".activity-item")
    .filter({ has: page.locator(".activity-payee", { hasText: new RegExp(`^${payee}$`, "i") }) });

/** Taps a transaction row's payee, which opens the edit dialog. */
export const editActivityRow = (page: Page, payee: string) =>
  activityRow(page, payee).locator(".activity-who").click();

/** Clicks a page in the bottom navigation. */
export async function goTo(page: Page, name: "Budget" | "Accounts" | "Manage") {
  // A phone's Manage option is a sheet over the page: close it first, as a person would.
  const sheet = page.locator("dialog.manage-sheet[open]");
  if (await sheet.count()) {
    await sheet.getByRole("button", { name: "Close" }).first().click();
    await expect(sheet).toHaveCount(0);
  }
  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name, exact: true })
    .first()
    .click();
}

/** Opens one of Manage's options by its title ("Tags", "Envelopes"). */
export async function openManage(page: Page, option: string) {
  await goTo(page, "Manage");
  await page
    .getByRole("navigation", { name: "Manage options" })
    .getByRole("link", { name: new RegExp(`^${option}\\b`) })
    .click();
  await expect(page).toHaveURL(/#manage\/[\w-]+$/);
  // A phone opens it in a sheet over the list.
  if (onPhone()) await expect(page.locator("dialog.manage-sheet[open]")).toBeVisible();
}

/** Opens an account's Import CSV (a sheet on a phone) and returns its import card. */
export async function openImportCsv(page: Page, account: string) {
  await openAccount(page, account);
  await page.getByRole("button", { name: "Import CSV" }).click();
  return page.getByRole("region", { name: "Import transactions" });
}

/** Closes an account's Import CSV sheet (phone). */
export const closeImportCsv = (page: Page) =>
  page
    .getByRole("dialog", { name: /^Import CSV into / })
    .getByRole("button", { name: "Close", exact: true })
    .click();

/** Adds a group in Manage, then its envelopes with the group's + button on Budget. */
export async function addGroupWithEnvelopes(page: Page, group: string, envelopes: string[]) {
  await openManage(page, "Envelopes");
  const groups = page.getByRole("region", { name: "Envelope groups" });
  await groups.getByLabel("Group name").fill(group);
  await groups.getByRole("button", { name: "Add group" }).click();
  await expect(groups.getByRole("list", { name: "Envelope groups" })).toContainText(group);
  await goTo(page, "Budget");
  const card = page.getByRole("region", { name: group, exact: true });
  await card.getByRole("button", { name: `Add envelope to ${group}` }).click();
  for (const name of envelopes) {
    await card.getByLabel("New envelope").fill(name);
    await card.getByRole("button", { name: "Add envelope" }).click();
    await expect(envelope(page, name)).toBeVisible();
  }
  await card.getByRole("button", { name: `Stop adding to ${group}` }).click();
}

/** The setup overlay a new budget opens with (v0.70.0). */
export const setupOverlay = (page: Page) =>
  page.getByRole("dialog", { name: "Set up your budget" });

/** Cancels a new budget's setup (first screen), leaving the starter envelopes. */
export async function cancelSetup(page: Page) {
  await setupOverlay(page).getByRole("button", { name: "Cancel setup" }).click();
  await expect(setupOverlay(page)).toHaveCount(0);
}
