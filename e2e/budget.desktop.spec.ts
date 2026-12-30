import { expect, test, type Page } from "@playwright/test";
import {
  addGroupWithEnvelopes,
  available,
  chooseEnvelope,
  editCell,
  envelope,
  goTo,
  signInWithHousehold,
  addAccount,
} from "./helpers";

// The desktop layout (1000px and up; this project runs at 1280×800).

const panel = (page: Page) => page.locator("aside.side-panel");

/** Adds an outflow through the panel's Add transaction, on Budget. */
async function addTransaction(page: Page, tx: { amount: string; payee: string; envelope: string }) {
  await goTo(page, "Budget");
  await panel(page).getByRole("button", { name: "Add transaction" }).click();
  const form = panel(page).getByRole("form", { name: "Add a transaction" });
  await form.getByLabel("Amount").fill(tx.amount);
  await form.getByLabel("Payee").fill(tx.payee);
  await chooseEnvelope(form.getByLabel("Envelope"), tx.envelope);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toHaveCount(0);
}

async function setUp(page: Page) {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "1000" });
  await addGroupWithEnvelopes(page, "Everyday", ["Groceries", "Gas"]);
  await editCell(page, "Groceries", "planned", "100");
  await editCell(page, "Groceries", "assigned", "300");
}

test("a sidebar takes the place of the header and the bottom bar", async ({ page }) => {
  await signInWithHousehold(page);
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  await expect(sidebar.getByLabel("Application version")).toHaveText(/^v\d+\.\d+\.\d+$/);
  await expect(sidebar).toContainText("test@example.com");
  await expect(page.locator(".app-header")).toHaveCount(0);
  await expect(page.locator(".bottom-nav")).toHaveCount(0);
  await expect(page.locator(".fab")).toHaveCount(0);

  for (const name of ["Accounts", "Manage", "Budget"] as const) {
    await goTo(page, name);
    await expect(page.getByRole("heading", { level: 1, name })).toBeAttached();
  }
  // Add transaction is in the panel on the right, not the sidebar; none on
  // Manage. Accounts offers it only once there is an account to add to.
  await addAccount(page, { name: "Checking", balance: "1000" });
  for (const name of ["Budget", "Accounts", "Manage"] as const) {
    await goTo(page, name);
    // Wait for the page to swap, or the count below sees the last page's button.
    await expect(page.getByRole("heading", { level: 1, name })).toBeAttached();
    await expect(sidebar.getByRole("button", { name: "Add transaction" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add transaction" })).toHaveCount(
      name === "Manage" ? 0 : 1,
    );
  }
  await goTo(page, "Budget");

  // Collapsed to icons: the pages keep their names, and it is remembered.
  await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(sidebar).toHaveClass(/collapsed/);
  await expect(sidebar.getByText("test@example.com")).toBeHidden();
  await goTo(page, "Accounts");
  await expect(page).toHaveURL(/#accounts\/\d{4}-\d\d$/);
  expect(
    await page.evaluate(() =>
      Object.entries(localStorage).find(([key]) => key.startsWith("em.layout.navCollapsed.")),
    ),
  ).toEqual([expect.any(String), "1"]);
  await sidebar.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(sidebar).not.toHaveClass(/collapsed/);
});

test("envelopes are one-line rows under a band with the month", async ({ page }) => {
  await setUp(page);
  const band = page.locator(".budget-band");
  await expect(band.getByRole("link", { name: "Next month" })).toBeVisible();
  await expect(available(page)).toContainText("$700.00");

  // Saved, Planned, Assigned, Spent and Remaining sit on the name's line,
  // Saved first.
  const row = envelope(page, "Groceries");
  const name = await row.locator(".envelope-name").boundingBox();
  const cells = [".cell.saved", ".cell.planned", ".cell.assigned", ".cell.spent", ".envelope-left"];
  let lastX = name!.x;
  for (const cell of cells) {
    const box = await row.locator(cell).boundingBox();
    expect(Math.abs(box!.y + box!.height / 2 - (name!.y + name!.height / 2))).toBeLessThan(12);
    expect(box!.x).toBeGreaterThan(lastX);
    lastX = box!.x;
  }
  await expect(page.locator(".envelope-colhead").last()).toHaveText(
    "EnvelopeSavedPlannedAssignedSpentRemaining",
  );
  await expect(row.locator(".envelope-left")).toContainText("$300.00");

  // The band stays at the top while the page scrolls, Available to Assign
  // pinned under it.
  await page.mouse.wheel(0, 400);
  const bandBottom = (await band.boundingBox())!;
  expect(bandBottom.y).toBeLessThan(1);
  const card = (await available(page).boundingBox())!;
  expect(card.y).toBeGreaterThanOrEqual(bandBottom.y + bandBottom.height);
  expect(card.y).toBeLessThan(bandBottom.y + bandBottom.height + 30);
});

test("Available to Assign is as wide as the envelopes and assigns from a dialog", async ({
  page,
}) => {
  await setUp(page);
  // Under the Credit card debt strip (none here), over the envelope table,
  // and exactly as wide (v0.67.1); the panel sits beside it.
  const table = (await page.locator(".envelope-table").last().boundingBox())!;
  const card = (await available(page).boundingBox())!;
  expect(Math.abs(card.x - table.x)).toBeLessThan(1);
  expect(Math.abs(card.width - table.width)).toBeLessThan(1);
  expect(card.y + card.height).toBeLessThan(table.y);
  const side = (await panel(page).boundingBox())!;
  expect(side.x).toBeGreaterThan(card.x + card.width);

  await available(page).getByRole("button").click();
  const dialog = page.getByRole("dialog", { name: "Assign money" });
  await chooseEnvelope(dialog.getByLabel("Envelope"), "Gas");
  await dialog.getByLabel("Amount to add").fill("25");
  await dialog.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(available(page)).toContainText("$675.00");
});

test("Assigned takes an equation typed in the cell (no number pad)", async ({ page }) => {
  await setUp(page);
  await editCell(page, "Groceries", "assigned", "+50");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(available(page)).toContainText("$650.00");
  await editCell(page, "Groceries", "assigned", "350 - 100");
  await expect(available(page)).toContainText("$750.00");
  await expect(
    envelope(page, "Groceries").getByRole("button", { name: /^Edit assigned amount/ }),
  ).toContainText("$250.00");
});

test("the panel shows the month, then the chosen envelope", async ({ page }) => {
  await setUp(page);
  await addTransaction(page, { amount: "150", payee: "Corner Market", envelope: "Groceries" });
  await goTo(page, "Budget");

  // Nothing chosen: this month at a glance, with what is over Planned.
  await expect(panel(page)).toContainText("This month at a glance");
  await expect(panel(page).locator(".summary-stat", { hasText: "Spent" })).toContainText(
    "−$150.00",
  );
  const over = panel(page).getByRole("region", { name: "Spent over Planned" });
  await expect(over).toContainText("Groceries");
  await expect(over).toContainText("$50.00 over");

  // Choosing an envelope shows it in the panel, not in a sheet.
  await envelope(page, "Groceries").locator(".envelope-top").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(panel(page)).toHaveAccessibleName("Groceries envelope");
  await expect(panel(page)).toContainText("Remaining this month");
  await expect(envelope(page, "Groceries")).toHaveClass(/selected/);
  await expect(envelope(page, "Groceries").locator(".envelope-top")).toHaveAttribute(
    "aria-expanded",
    "true",
  );

  // Its Assigned edits from the panel too.
  const assigned = panel(page).getByRole("textbox", { name: "Assigned amount for Groceries" });
  await assigned.fill("350");
  await assigned.press("Enter");
  await expect(envelope(page, "Groceries").locator(".envelope-left")).toContainText("$200.00");

  // Some of what is left moves into Saved from the panel (v0.73.0).
  const saved = panel(page).getByRole("region", { name: "Saved" });
  await saved.getByRole("button", { name: "Move some into Saved…" }).click();
  await saved.getByLabel("Amount to move into Saved").fill("80");
  await saved.getByRole("button", { name: "Move", exact: true }).click();
  await expect(saved.locator(".saved-panel-amount")).toHaveText("$80.00");
  await expect(envelope(page, "Groceries").locator(".envelope-left")).toContainText("$120.00");

  // A watch-list entry opens its envelope; × goes back to the summary.
  await panel(page).getByRole("button", { name: "Close" }).click();
  await expect(panel(page)).toContainText("This month at a glance");
  await over.getByRole("button", { name: /Groceries/ }).click();
  await expect(panel(page)).toHaveAccessibleName("Groceries envelope");
});

test("a transaction is edited in the panel and returns to its envelope", async ({ page }) => {
  await setUp(page);
  await addTransaction(page, { amount: "40", payee: "Corner Market", envelope: "Groceries" });
  await goTo(page, "Budget");
  await envelope(page, "Groceries").locator(".envelope-top").click();

  await panel(page)
    .getByRole("button", { name: /^Edit Corner Market/ })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const form = panel(page).getByRole("form", { name: "Edit transaction" });
  await form.getByLabel("Payee").fill("Farmers Market");
  await form.getByLabel("Amount").fill("45");
  await form.getByRole("button", { name: "Save changes" }).click();

  await expect(panel(page)).toHaveAccessibleName("Groceries envelope");
  await expect(panel(page)).toContainText("Farmers Market");
  await expect(envelope(page, "Groceries").locator(".cell.spent")).toContainText("$45.00");

  // Back without saving.
  await panel(page)
    .getByRole("button", { name: /^Edit Farmers Market/ })
    .click();
  await panel(page).getByRole("button", { name: "‹ Back to Groceries" }).click();
  await expect(panel(page)).toContainText("Remaining this month");
});

test("the panel collapses to a rail and opens when an envelope is chosen", async ({ page }) => {
  await setUp(page);
  await panel(page).getByRole("button", { name: "Hide panel" }).click();
  await expect(panel(page)).toHaveClass(/collapsed/);
  await expect(panel(page)).not.toContainText("This month at a glance");
  expect((await panel(page).boundingBox())!.width).toBeLessThan(60);

  await envelope(page, "Gas").locator(".envelope-top").click();
  await expect(panel(page)).not.toHaveClass(/collapsed/);
  await expect(panel(page)).toHaveAccessibleName("Gas envelope");

  await panel(page).getByRole("button", { name: "Hide panel" }).click();
  await panel(page).getByRole("button", { name: "Show panel" }).click();
  await expect(panel(page)).toHaveAccessibleName("Gas envelope");
});

test("Add transaction opens its form in the panel on Budget", async ({ page }) => {
  await setUp(page);
  await panel(page).getByRole("button", { name: "Add transaction" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const form = panel(page).getByRole("form", { name: "Add a transaction" });
  await expect(form.getByLabel("Amount", { exact: true })).toBeFocused();
  // Cancel goes back to what the panel held.
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "Add transaction" })).toBeVisible();

  // On the collapsed rail it is a round +, which opens the panel with the form.
  await panel(page).getByRole("button", { name: "Hide panel" }).click();
  await panel(page).getByRole("button", { name: "Add transaction" }).click();
  await expect(panel(page)).not.toHaveClass(/collapsed/);
  await expect(form).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});

test("card payments are their own box above the envelope table", async ({ page }) => {
  await signInWithHousehold(page);
  await addGroupWithEnvelopes(page, "Bills", ["Rent"]);
  await addAccount(page, { name: "Visa", owed: "50" });
  await goTo(page, "Budget");

  const cardBox = page.locator(".card-table");
  await expect(cardBox.locator(".envelope-colhead")).toHaveText(
    "CardAvailable to payRemaining debt",
  );
  await expect(cardBox).toContainText("Visa payment");
  await expect(cardBox).not.toContainText("Rent");
  // Available to pay shows once, and Remaining debt beside it.
  const visa = envelope(page, "Visa payment");
  await expect(visa.locator(".envelope-left")).toHaveText("$0.00 available to pay");
  await expect(visa.locator(".cell.debt")).toContainText("$50.00");
  await expect(page.locator(".envelope-table:not(.card-table)")).toContainText("Rent");
});

test("Pay card fills in a card payment in the panel", async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "1000" });
  await addAccount(page, { name: "Visa", owed: "100" });
  await goTo(page, "Budget");
  const visa = envelope(page, "Visa payment");
  await visa.locator(".envelope-top").click();
  await panel(page).getByLabel("Assign (negative to take back)").fill("40");
  await panel(page).getByRole("button", { name: "Assign", exact: true }).click();
  // The chosen card's sheet in the panel has Pay card too.
  await expect(panel(page).getByRole("button", { name: "Pay card" })).toBeVisible();
  await expect(visa.locator(".envelope-left")).toHaveText("$40.00 available to pay");

  await visa.getByRole("button", { name: "Pay card: Visa payment" }).click();
  const form = panel(page).getByRole("form", { name: "Pay card" });
  await expect(form.getByLabel("Amount")).toHaveValue("40.00");
  await expect(form.getByLabel("To account").locator("option:checked")).toHaveText("Visa");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(page.locator(".card-debt")).toContainText("-$60.00");
  await expect(available(page)).toContainText("$960.00");
});

test("the plan strip heads the panel's column, as wide as the panel", async ({ page }) => {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "3000", date: "2030-01-01" });
  await page.goto("./#budget/2030-01");
  await page
    .getByRole("region", { name: /^No plan for/ })
    .getByRole("button", { name: "Upload a plan CSV" })
    .click();
  const upload = page.getByRole("dialog", { name: "Upload a plan for January 2030" });
  await upload.getByLabel("CSV file").setInputFiles({
    name: "plan.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Income,,2000\nRent,Bills,1200"),
  });
  await upload.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(upload).toBeHidden();

  const strip = page.getByRole("region", { name: "Plan", exact: true });
  await expect(strip).toContainText("$800.00 left to plan");
  const box = (await strip.boundingBox())!;
  const side = (await panel(page).boundingBox())!;
  expect(Math.abs(box.x - side.x)).toBeLessThan(1);
  expect(Math.abs(box.width - side.width)).toBeLessThan(1);
  expect(box.y + box.height).toBeLessThan(side.y);
});
