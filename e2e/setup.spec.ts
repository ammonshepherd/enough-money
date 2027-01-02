import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  available,
  cancelSetup,
  editCell,
  envelope,
  setupOverlay,
  signInWithHousehold,
} from "./helpers";

// First-time setup (v0.70.0): a new budget opens a one-time overlay that
// walks through Expected income, envelopes, Planned and accounts.
const next = (page: Page) => setupOverlay(page).getByRole("button", { name: "Next" });
const heading = (page: Page, name: string) =>
  setupOverlay(page).getByRole("heading", { level: 2, name });
const names = (page: Page, group: string) =>
  setupOverlay(page)
    .getByRole("region", { name: group, exact: true })
    .getByRole("textbox", { name: /^Envelope name/ })
    .evaluateAll((fields) => fields.map((f) => (f as HTMLInputElement).value));

async function planned(page: Page, name: string, amount: string) {
  const field = setupOverlay(page).getByLabel(`Planned for ${name}`);
  await field.fill(amount);
  await field.press("Enter");
}

test("a new budget is set up step by step, then assigned", async ({ page }) => {
  await signInWithHousehold(page, { setup: true });
  const setup = setupOverlay(page);
  await expect(setup).toContainText("Step 1 of 4");
  await expect(heading(page, "Expected income")).toBeVisible();
  // No step is left empty, and Escape does not close it.
  await expect(next(page)).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(setup).toBeVisible();
  await expect(setup.getByRole("button", { name: "Back" })).toHaveCount(0);
  await setup.getByLabel(/^Expected income for/).fill("3000.00");
  await next(page).click();

  // Step 2: the starter envelopes, to change and put in order.
  await expect(heading(page, "Your envelopes")).toBeVisible();
  // It never slides sideways, and its fields keep 16px text, below which iOS
  // zooms in on focus.
  expect(await setup.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await expect(setup.getByLabel("New envelope in Monthly")).toHaveCSS("font-size", "16px");
  await expect(setup.getByLabel("New group")).toHaveCSS("font-size", "16px");
  expect(await names(page, "Monthly")).toEqual(["Rent/Mortgage", "Utilities", "Phone"]);
  expect(await names(page, "Frequent")).toEqual(["Groceries", "Gas", "General"]);
  await expect(setup.getByRole("button", { name: "Cancel setup" })).toHaveCount(0);

  const phone = setup.getByRole("textbox", { name: "Envelope name: Phone" });
  await phone.fill("Cell phone");
  await phone.press("Enter");
  await expect(setup.getByRole("textbox", { name: "Envelope name: Cell phone" })).toBeVisible();
  await setup.getByRole("button", { name: "Move Gas up" }).click();
  await expect.poll(() => names(page, "Frequent")).toEqual(["Gas", "Groceries", "General"]);
  // Past a group's end it goes on into the next group.
  await setup.getByRole("button", { name: "Move Cell phone down" }).click();
  await expect.poll(() => names(page, "Monthly")).toEqual(["Rent/Mortgage", "Utilities"]);
  await expect
    .poll(() => names(page, "Frequent"))
    .toEqual(["Cell phone", "Gas", "Groceries", "General"]);
  await setup.getByRole("button", { name: "Delete General" }).click();
  await setup.getByLabel("New envelope in Frequent").fill("Fun");
  await setup.getByLabel("New envelope in Frequent").press("Enter");
  await expect
    .poll(() => names(page, "Frequent"))
    .toEqual(["Cell phone", "Gas", "Groceries", "Fun"]);
  // A group: added, moved up, then deleted with its envelope after asking.
  await setup.getByLabel("New group").fill("Savings");
  await setup.getByLabel("New group").press("Enter");
  await setup.getByLabel("New envelope in Savings").fill("Car");
  await setup.getByLabel("New envelope in Savings").press("Enter");
  await expect.poll(() => names(page, "Savings")).toEqual(["Car"]);
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toBe("Delete Savings and its envelope?");
    void dialog.accept();
  });
  await setup.getByRole("button", { name: "Delete Savings" }).click();
  await expect(setup.getByRole("region", { name: "Savings" })).toHaveCount(0);
  await setup.getByRole("button", { name: "Move Frequent up" }).click();
  await expect(setup.getByRole("region").first()).toHaveAccessibleName("Frequent");
  await next(page).click();

  // Step 3: Planned until Left to plan is $0.00, never past it.
  await expect(heading(page, "Plan where it goes")).toBeVisible();
  await expect(setup.getByRole("status")).toContainText("$3,000.00 left to plan");
  await planned(page, "Rent/Mortgage", "3500.00");
  await expect(setup.getByRole("alert")).toHaveText(
    `Only $3,000.00 left to plan in ${await monthLabel(page)}.`,
  );
  await planned(page, "Rent/Mortgage", "1800.00");
  await planned(page, "Groceries", "600.00");
  await expect(next(page)).toBeDisabled();
  await planned(page, "Utilities", "600.00");
  await expect(setup.getByRole("status")).toContainText("$0.00 left to plan");
  await expect(next(page)).toBeEnabled();

  // Back shows each step as it was saved.
  await setup.getByRole("button", { name: "Back" }).click();
  await setup.getByRole("button", { name: "Back" }).click();
  await expect(setup.getByLabel(/^Expected income for/)).toHaveValue("3000.00");
  await next(page).click();
  await next(page).click();
  await expect(setup.getByLabel("Planned for Rent/Mortgage")).toHaveValue("1800.00");
  await next(page).click();

  // Step 4: any account will do; then Finish.
  await expect(heading(page, "Your accounts")).toBeVisible();
  const finish = setup.getByRole("button", { name: "Finish" });
  await expect(finish).toBeDisabled();
  const form = setup.getByRole("form", { name: "Add an account" });
  await form.getByLabel("Account name").fill("Checking");
  await form.getByLabel("Opening balance").fill("1000.00");
  await form.getByRole("button", { name: "Add account" }).click();
  await expect(setup.getByRole("list", { name: "Accounts added" })).toContainText("Checking");
  // One added by mistake is taken back.
  await form.getByRole("radio", { name: "Credit card" }).check();
  await form.getByLabel("Account name").fill("Oops");
  await form.getByRole("button", { name: "Add account" }).click();
  await expect(setup.getByRole("list", { name: "Accounts added" })).toContainText("Oops");
  page.once("dialog", (dialog) => void dialog.accept());
  await setup.getByRole("button", { name: "Remove Oops" }).click();
  await expect(setup.getByRole("list", { name: "Accounts added" })).not.toContainText("Oops");
  await finish.click();
  await expect(setup).toHaveCount(0);

  // The Budget page, its envelopes as set up, and the note to assign until
  // Available to Assign is $0.00.
  const notice = page.getByRole("region", { name: "Now put your money in envelopes" });
  await expect(notice).toBeVisible();
  await expect(page.getByRole("region", { name: /^No plan for/ })).toHaveCount(0);
  await expect(envelope(page, "Rent/Mortgage")).toContainText("Planned $1,800.00");
  await expect(envelope(page, "Fun")).toBeVisible();
  await editCell(page, "Rent/Mortgage", "assigned", "1000");
  await expect(available(page)).toHaveCount(0);
  await expect(notice).toHaveCount(0);
});

/** This month as the app writes it ("December 2026"). */
const monthLabel = (page: Page) =>
  page.evaluate(() => new Date().toLocaleString("en-US", { month: "long", year: "numeric" }));

test("the field being typed in stays above Back and Next when the keyboard opens", async ({
  page,
}) => {
  await signInWithHousehold(page, { setup: true });
  const setup = setupOverlay(page);
  await setup.getByLabel(/^Expected income for/).fill("3000.00");
  await next(page).click();
  const field = setup.getByLabel("New envelope in Monthly");
  await field.click();
  // The keyboard leaves about this much of an iPhone SE's screen.
  await page.setViewportSize({ width: 375, height: 310 });
  await expect
    .poll(async () => {
      const box = (await field.boundingBox())!;
      const bar = (await setup.getByRole("navigation").boundingBox())!;
      return bar.y - (box.y + box.height);
    })
    .toBeGreaterThanOrEqual(0);
  // The next step starts at its top.
  await next(page).click();
  await expect(setup.getByText("Step 3 of 4")).toBeInViewport({ ratio: 1 });
});

test("every setup field shows the app's gold ring while typed in", async ({ page }) => {
  await signInWithHousehold(page, { setup: true });
  const setup = setupOverlay(page);
  const ring = (field: Locator) =>
    field.evaluate((el) => {
      const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(el);
      return [outlineStyle, outlineWidth, outlineColor].join(" ");
    });
  // Step 1's field is an ordinary one, so the others must match it.
  const income = setup.getByLabel(/^Expected income for/);
  await income.fill("3000.00");
  const gold = await ring(income);
  expect(gold).toBe("solid 3px rgb(210, 154, 59)");
  await next(page).click();
  for (const name of ["Envelope name: Phone", "New envelope in Monthly", "New group"]) {
    const field = setup.getByRole("textbox", { name });
    await field.click();
    expect(await ring(field), name).toBe(gold);
  }
  await next(page).click();
  const planned = setup.getByRole("textbox").first();
  await planned.click();
  expect(await ring(planned), "Planned").toBe(gold);
});

test("Cancel setup leaves a budget as any new month starts", async ({ page }) => {
  await signInWithHousehold(page, { setup: true });
  await expect(setupOverlay(page)).toContainText("Rather set it up yourself?");
  await cancelSetup(page);
  // The starter envelopes, the usual plan card, and no note to assign.
  await expect(envelope(page, "Groceries")).toBeVisible();
  await expect(page.getByRole("region", { name: /^No plan for/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Now put your money in envelopes" })).toHaveCount(
    0,
  );
});

test("the note to assign can be dismissed", async ({ page }) => {
  await signInWithHousehold(page, { setup: true });
  const setup = setupOverlay(page);
  await setup.getByLabel(/^Expected income for/).fill("100.00");
  await next(page).click();
  await next(page).click();
  await planned(page, "Groceries", "100.00");
  await next(page).click();
  const form = setup.getByRole("form", { name: "Add an account" });
  await form.getByLabel("Account name").fill("Checking");
  await form.getByLabel("Opening balance").fill("500.00");
  await form.getByRole("button", { name: "Add account" }).click();
  await setup.getByRole("button", { name: "Finish" }).click();
  const notice = page.getByRole("region", { name: "Now put your money in envelopes" });
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
  await expect(available(page)).toContainText("$500.00");
});
