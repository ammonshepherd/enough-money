/**
 * The Budget page on a phone: its layout under the sticky Available to
 * Assign banner, envelope rows edited in place, collapsible groups, and the
 * envelopes each month shows. Each part keeps its own setup.
 */
import { expect, test, type Page } from "@playwright/test";
import {
  addAccount,
  addGroupWithEnvelopes,
  addTransaction,
  available,
  chooseEnvelope,
  choosePageMenu,
  editCell,
  envelope,
  expectAssigned,
  expectAssignedError,
  goTo,
  menuOption,
  openAddTransaction,
  openManage,
  openPageMenu,
  signInWithHousehold,
} from "./helpers";

test.describe("layout", () => {
  test("the Budget page is envelopes under a sticky Available to Assign", async ({ page }) => {
    await signInWithHousehold(page);
    await expect(page.getByRole("region", { name: "Budget summary" })).toHaveCount(0);
    await expect(page.getByText("Give every dollar a job")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Add an envelope group in Manage" })).toBeVisible();

    const names = Array.from({ length: 15 }, (_, i) => `Envelope ${i + 1}`);
    await addGroupWithEnvelopes(page, "Everyday", names);
    // Nothing to assign yet: the card is hidden, the month picker is not.
    await expect(available(page)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Next month" })).toBeVisible();
    await addAccount(page, { name: "Checking", balance: "50" });
    await goTo(page, "Budget");
    await expect(available(page)).toContainText("$50.00");

    // Scroll to the last envelope: the card stays at the top of the screen,
    // while the month picker scrolls away.
    await envelope(page, "Envelope 15").scrollIntoViewIfNeeded();
    const box = await available(page).boundingBox();
    expect(box!.y).toBeLessThan(20);
    await expect(page.getByRole("link", { name: "Next month" })).not.toBeInViewport();
    await expect(available(page)).toBeInViewport();
  });

  test("the + button adds envelopes, and groups are managed in Manage", async ({ page }) => {
    await signInWithHousehold(page);
    await openManage(page, "Envelopes");
    const groups = page.getByRole("region", { name: "Envelope groups" });
    for (const name of ["Bills", "Spare"]) {
      await groups.getByLabel("Group name").fill(name);
      await groups.getByRole("button", { name: "Add group" }).click();
    }

    await goTo(page, "Budget");
    const bills = page.getByRole("region", { name: "Bills", exact: true });
    await expect(bills.getByLabel("New envelope")).toHaveCount(0); // hidden until +
    await bills.getByRole("button", { name: "Add envelope to Bills" }).click();
    await bills.getByLabel("New envelope").fill("Rent");
    await bills.getByRole("button", { name: "Add envelope" }).click();
    await expect(envelope(page, "Rent")).toBeVisible();

    // Only an empty group can be deleted, from its sheet.
    page.on("dialog", (dialog) => void dialog.accept()); // confirm()
    await openManage(page, "Envelopes");
    const list = groups.getByRole("list", { name: "Envelope groups" });
    await expect(list.getByRole("listitem").filter({ hasText: "Bills" })).toContainText(
      "1 envelope",
    );
    await list.getByRole("button", { name: /^Bills/ }).click();
    const sheet = page.getByRole("dialog", { name: "Bills" });
    await expect(sheet.getByRole("button", { name: "Delete group" })).toHaveCount(0);
    await expect(sheet).toContainText("Only an empty group can be deleted.");
    await sheet.getByRole("button", { name: "Close" }).click();
    await list.getByRole("button", { name: /^Spare/ }).click();
    await page
      .getByRole("dialog", { name: "Spare" })
      .getByRole("button", { name: "Delete group" })
      .click();
    await expect(page.getByRole("dialog", { name: "Spare" })).toBeHidden();
    await expect(list.getByRole("listitem")).toHaveCount(1);
  });

  test("a refund with no spending this month shows as Refunded, not negative Spent", async ({
    page,
  }) => {
    await signInWithHousehold(page);
    await addAccount(page, { name: "Checking", balance: "1000" });
    await addGroupWithEnvelopes(page, "Bills", ["Car insurance"]);
    await editCell(page, "Car insurance", "assigned", "700");

    const dialog = await openAddTransaction(page);
    await dialog.getByRole("radio", { name: "Inflow" }).check();
    await dialog.getByLabel("Amount").fill("85.37");
    await dialog.getByLabel("Payee").fill("Insurance refund");
    await chooseEnvelope(dialog.getByLabel("Envelope"), "Car insurance");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();

    const insurance = envelope(page, "Car insurance");
    await expect(insurance.locator(".envelope-remaining")).toHaveText("$785.37");
    // Saved, Planned and Spent, and Refunded on a line below.
    await expect(insurance.locator(".envelope-cells")).toHaveText(
      "Saved $0.00Planned $0.00Spent $0.00",
    );
    await expect(insurance.locator(".envelope-extra")).toHaveText("Refunded $85.37");
  });

  test("Compact rows shows only name and what is left, and is remembered", async ({ page }) => {
    await signInWithHousehold(page);
    await addGroupWithEnvelopes(page, "Everyday", ["Groceries"]);
    const row = envelope(page, "Groceries");
    let menu = await openPageMenu(page);
    await expect(menuOption(menu, "Compact rows")).toHaveAttribute("aria-checked", "false");
    await expect(menu.locator(".page-menu-check svg")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(row.locator(".cell.planned")).toBeVisible();

    await choosePageMenu(page, "Compact rows");
    menu = await openPageMenu(page);
    // On: a green tick.
    await expect(menuOption(menu, "Compact rows")).toHaveAttribute("aria-checked", "true");
    await expect(menuOption(menu, "Compact rows").locator("svg")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row.locator(".cell.planned")).toBeHidden();
    await expect(row.locator(".cell.spent")).toBeHidden();
    await expect(row.locator(".cell.saved")).toBeHidden();
    // Nothing saved: no Saved line under what is left either.
    await expect(row.locator(".saved-line")).toHaveCount(0);
    await expect(row.locator(".envelope-left")).toBeVisible();
    expect(
      await page.evaluate(() => localStorage.getItem("em.budget.compactRows.memory-user")),
    ).toBe("1");

    // Still compact after visiting another page.
    await goTo(page, "Manage");
    await goTo(page, "Budget");
    await expect(row.locator(".cell.planned")).toBeHidden();
    await choosePageMenu(page, "Compact rows");
    await expect(row.locator(".cell.planned")).toBeVisible();
  });
});

test.describe("envelope rows", () => {
  test.beforeEach(async ({ page }) => {
    await signInWithHousehold(page);
    await addAccount(page, { name: "Checking", balance: "1000" });
    await addGroupWithEnvelopes(page, "Everyday", ["Groceries", "Fun"]);
  });

  const cell = (page: Page, name: string, which: "planned" | "assigned") =>
    envelope(page, name).getByRole("button", { name: new RegExp(`^Edit ${which} amount`) });
  const field = (page: Page, name: string, which: "Planned" | "Assigned") =>
    envelope(page, name).getByRole("textbox", { name: `${which} amount for ${name}` });

  test("Planned is edited in place and changes nothing else", async ({ page }) => {
    await expect(available(page)).toContainText("$1,000.00");

    // Tapping opens a field with the current amount, selected.
    await cell(page, "Groceries", "planned").click();
    const input = field(page, "Groceries", "Planned");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("0.00");

    // Tapping anywhere else saves.
    await input.fill("300");
    await page.locator(".budget-month span").click();
    await expect(cell(page, "Groceries", "planned")).toHaveAccessibleName(
      "Edit planned amount for Groceries, currently $300.00",
    );

    // Enter saves (rounded to the cent) and focus returns to the cell.
    await cell(page, "Groceries", "planned").click();
    await input.fill("$1,200.505");
    await input.press("Enter");
    await expect(cell(page, "Groceries", "planned")).toContainText("$1,200.51");
    await expect(cell(page, "Groceries", "planned")).toBeFocused();

    // Escape cancels.
    await cell(page, "Groceries", "planned").click();
    await input.fill("5");
    await input.press("Escape");
    await expect(cell(page, "Groceries", "planned")).toContainText("$1,200.51");

    // Not a number, or negative: the amount stays and the row says why.
    await editCell(page, "Groceries", "planned", "abc");
    await expect(envelope(page, "Groceries").getByRole("alert")).toHaveText(
      "Planned: enter an amount like 12.34",
    );
    await editCell(page, "Groceries", "planned", "-5");
    await expect(envelope(page, "Groceries").getByRole("alert")).toHaveText(
      "Planned cannot be negative.",
    );
    await expect(cell(page, "Groceries", "planned")).toContainText("$1,200.51");

    // Planned is a forecast only.
    await expect(available(page)).toContainText("$1,000.00");
    await expect(envelope(page, "Groceries").locator(".envelope-remaining")).toHaveText("$0.00");
  });

  test("Assigned is edited in place and moves Available to Assign", async ({ page }) => {
    await editCell(page, "Groceries", "assigned", "300");
    await expect(available(page)).toContainText("$700.00");
    await expect(envelope(page, "Groceries").locator(".envelope-remaining")).toHaveText("$300.00");

    // More than is available: blocked, and the amount stays.
    await editCell(page, "Groceries", "assigned", "1500");
    await expectAssignedError(page, "Groceries", "Only $700.00 available to assign.");
    await expectAssigned(page, "Groceries", "$300.00");

    // Lower than what is already spent: blocked too.
    await addTransaction(page, { amount: "120", payee: "Market", envelope: "Groceries" });
    await goTo(page, "Budget");
    await editCell(page, "Groceries", "assigned", "100");
    await expectAssignedError(
      page,
      "Groceries",
      "Some is already spent: Assigned can go no lower than $120.00.",
    );

    // Lowering to exactly what is spent returns the rest; Remaining shows muted at $0.00.
    await editCell(page, "Groceries", "assigned", "120");
    await expect(available(page)).toContainText("$880.00");
    const left = envelope(page, "Groceries").locator(".envelope-left");
    await expect(left).toHaveText("$0.00 remaining");
    await expect(left).toHaveClass(/zero/);
  });

  test("phone rows show Saved, Planned and Spent, not Assigned", async ({ page }) => {
    await editCell(page, "Groceries", "assigned", "200");
    const row = envelope(page, "Groceries");
    await expect(row.locator(".envelope-cells .cell")).toHaveCount(3);
    await expect(row.locator(".cell.assigned")).toHaveCount(0);
    await expect(row.locator(".envelope-cells")).toHaveText("Saved $0.00Planned $0.00Spent $0.00");
    await expectAssigned(page, "Groceries", "$200.00");
  });

  test("Spent shows whether the month kept to Planned; groups show no totals", async ({ page }) => {
    await editCell(page, "Groceries", "assigned", "200");
    await editCell(page, "Groceries", "planned", "100");
    await addTransaction(page, { amount: "100", payee: "Market", envelope: "Groceries" });
    await goTo(page, "Budget");

    // Spent equal to Planned is within plan.
    const spent = envelope(page, "Groceries").locator(".cell.spent");
    await expect(spent).toHaveText("Spent −$100.00");
    await expect(spent).not.toHaveClass(/over/);

    // Above Planned it is over plan, which is not overspending: no Short, no warning.
    await editCell(page, "Groceries", "planned", "99.99");
    await expect(spent).toHaveText("Spent (over Planned) −$100.00");
    await expect(spent).toHaveClass(/over/);
    await expect(envelope(page, "Groceries")).not.toContainText("Short");
    await expect(available(page)).not.toHaveClass(/over/);

    const heading = page.getByRole("region", { name: "Everyday" }).locator(".group-heading");
    await expect(heading).not.toContainText("$");
    await expect(heading.getByRole("button", { name: "Add envelope to Everyday" })).toBeVisible();

    // Saved: the first cell, quiet at $0.00 and solid once money is saved.
    await editCell(page, "Fun", "assigned", "40");
    await expect(envelope(page, "Fun").locator(".cell.saved.zero")).toHaveText("Saved $0.00");
    await page.getByRole("link", { name: "Next month" }).click();
    // This month has a plan, so next month's planning steps open.
    await page.getByRole("button", { name: "Not now" }).click();
    const saved = envelope(page, "Fun").locator(".envelope-cells .cell").first();
    await expect(saved).toHaveText("Saved $40.00");
    await expect(saved).not.toHaveClass(/zero/);
    await expect(envelope(page, "Fun").locator(".saved-line")).toBeHidden();

    // Compact rows: Saved moves under what is left.
    await choosePageMenu(page, "Compact rows");
    await expect(saved).toBeHidden();
    await expect(envelope(page, "Fun").locator(".saved-line")).toHaveText("$40.00 saved");
  });
});

test.describe("groups", () => {
  const group = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
  const toggle = (page: Page, name: string) =>
    group(page, name).locator(".group-heading h2").getByRole("button");
  const stored = (page: Page) =>
    page.evaluate(() => {
      // Per user and budget, whose id is new each time.
      const key = Object.keys(localStorage).find((k) =>
        k.startsWith("em.budget.collapsedGroups.memory-user."),
      );
      return key ? localStorage.getItem(key) : null;
    });

  test.beforeEach(async ({ page }) => {
    await signInWithHousehold(page);
    await addAccount(page, { name: "Checking", balance: "1000" });
    await addGroupWithEnvelopes(page, "Everyday", ["Groceries", "Fun"]);
    await addGroupWithEnvelopes(page, "Bills", ["Rent"]);
    await editCell(page, "Groceries", "assigned", "300");
    await editCell(page, "Fun", "assigned", "40.5");
  });

  test("a group collapses to a count and its total left, and is remembered", async ({ page }) => {
    // Open: no numbers in the bar.
    await expect(toggle(page, "Everyday")).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(page, "Everyday")).toHaveAccessibleName("Everyday");
    await expect(group(page, "Everyday").locator(".group-heading")).not.toContainText("$");
    await expect(group(page, "Everyday").locator(".group-heading")).not.toContainText(/remaining/i);

    await toggle(page, "Everyday").click();
    await expect(toggle(page, "Everyday")).toHaveAttribute("aria-expanded", "false");
    await expect(envelope(page, "Groceries")).toBeHidden();
    await expect(toggle(page, "Everyday")).toHaveAccessibleName("Everyday 2 envelopes");
    await expect(group(page, "Everyday").locator(".group-total")).toHaveText("$340.50 remaining");
    const chevron = toggle(page, "Everyday").locator("svg");
    await expect(chevron).toHaveCSS("transform", /matrix\(0, -1, 1, 0/);
    await expect(chevron).toHaveAttribute("aria-hidden", "true");
    // Other groups and the money are unaffected.
    await expect(envelope(page, "Rent")).toBeVisible();
    await expect(available(page)).toContainText("$659.50");
    await toggle(page, "Bills").click();
    await expect(toggle(page, "Bills")).toHaveAccessibleName("Bills 1 envelope");

    // Kept per user on this device, by group id.
    const ids = JSON.parse((await stored(page))!) as string[];
    expect(ids).toHaveLength(2);
    await expect(toggle(page, "Everyday")).toHaveAttribute("aria-controls", `group-rows-${ids[0]}`);

    // Still collapsed in another month and after visiting another page.
    await page.getByRole("link", { name: "Next month" }).click();
    await expect(toggle(page, "Everyday")).toHaveAttribute("aria-expanded", "false");
    await goTo(page, "Accounts");
    await goTo(page, "Budget");
    await expect(toggle(page, "Everyday")).toHaveAttribute("aria-expanded", "false");
    await expect(envelope(page, "Groceries")).toBeHidden();

    // Renaming the group keeps it collapsed.
    await openManage(page, "Envelopes");
    await page.getByRole("button", { name: /^Bills/ }).click();
    const sheet = page.getByRole("dialog", { name: "Bills" });
    await sheet.getByRole("button", { name: "Rename Bills" }).click();
    await sheet.getByLabel("Group name").fill("Monthly");
    await sheet.getByLabel("Group name").press("Enter");
    await expect(page.getByRole("dialog", { name: "Monthly" })).toBeVisible();
    await page.keyboard.press("Escape");
    await goTo(page, "Budget");
    await expect(toggle(page, "Monthly")).toHaveAttribute("aria-expanded", "false");

    // Expanding again shows the rows.
    await toggle(page, "Everyday").click();
    await expect(envelope(page, "Groceries")).toBeVisible();
    expect(JSON.parse((await stored(page))!)).toEqual([ids[1]]);
  });

  test("+ still adds to a collapsed group, which opens", async ({ page }) => {
    await toggle(page, "Bills").click();
    await group(page, "Bills").getByRole("button", { name: "Add envelope to Bills" }).click();
    await expect(toggle(page, "Bills")).toHaveAttribute("aria-expanded", "true");
    await group(page, "Bills").getByLabel("New envelope").fill("Water");
    await group(page, "Bills").getByRole("button", { name: "Add envelope" }).click();
    await expect(envelope(page, "Water")).toBeVisible();
  });

  test("collapsing or tapping another cell saves the open field first", async ({ page }) => {
    await editCell(page, "Fun", "assigned", "60");
    await expect(available(page)).toContainText("$640.00");

    const row = envelope(page, "Groceries");
    await row.getByRole("button", { name: /^Edit planned amount/ }).click();
    await row.getByRole("textbox", { name: "Planned amount for Groceries" }).fill("250");
    // Another cell: the first saves.
    await envelope(page, "Fun")
      .getByRole("button", { name: /^Edit planned amount/ })
      .click();
    await expect(row.getByRole("button", { name: /^Edit planned amount/ })).toContainText(
      "$250.00",
    );
    // Only Fun's field is open now.
    await expect(page.getByRole("textbox", { name: /amount for/ })).toHaveCount(1);

    // Collapsing its group saves an open field too.
    await envelope(page, "Fun").getByRole("textbox", { name: "Planned amount for Fun" }).fill("75");
    await toggle(page, "Everyday").click();
    await expect(group(page, "Everyday").locator(".group-total")).toHaveText("$360.00 remaining");
    await toggle(page, "Everyday").click();
    await expect(
      envelope(page, "Fun").getByRole("button", { name: /^Edit planned amount/ }),
    ).toContainText("$75.00");
  });

  test("rows show the envelope icon, and Remaining without a caption", async ({ page }) => {
    const icons = page.locator("div.envelope .envelope-icon");
    await expect(icons).toHaveCount(3);
    for (const icon of await icons.all()) await expect(icon).toHaveAttribute("aria-hidden", "true");

    const groceries = envelope(page, "Groceries");
    await expect(groceries.locator(".envelope-left")).toHaveText("$300.00 remaining");
    await expect(groceries.locator(".envelope-left .visually-hidden")).toHaveText(" remaining");
    await expect(envelope(page, "Rent").locator(".envelope-left")).toHaveClass(/zero/);
    await expect(envelope(page, "Rent").locator(".envelope-remaining")).toHaveCSS(
      "color",
      "rgb(154, 144, 166)",
    );
  });
});

test.describe("envelopes in use", () => {
  test("each month shows only the envelopes it uses", async ({ page }) => {
    await signInWithHousehold(page);
    await addAccount(page, { name: "Checking", balance: "1000", date: "2030-01-01" });

    // January's plan has Rent and Trip; February's has only Rent.
    await openManage(page, "Import Envelope Plan");
    const card = page.getByRole("region", { name: "Import envelope plan" });
    for (const [month, text] of [
      ["2030-01", "Rent,Bills,1200\nTrip,Fun,300"],
      ["2030-02", "Rent,Bills,1200"],
    ] as const) {
      await card.getByLabel("Month").fill(month);
      await card
        .getByLabel("CSV file")
        .setInputFiles({ name: "plan.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
      await card.getByRole("button", { name: /^Import/ }).click();
      await expect(card.getByRole("status")).toContainText("Imported");
    }

    await page.goto("./#budget/2030-01");
    await expect(envelope(page, "Rent")).toBeVisible();
    await expect(envelope(page, "Trip")).toBeVisible();

    await page.goto("./#budget/2030-02");
    await expect(envelope(page, "Rent")).toBeVisible();
    await expect(envelope(page, "Trip")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Fun" })).toHaveCount(0);

    // A hidden envelope can still be shown and used; assigning keeps it in the month.
    await page.getByRole("button", { name: "Show 1 envelope not used this month" }).click();
    await expect(envelope(page, "Trip")).toContainText("not used this month");
    await editCell(page, "Trip", "assigned", "50");
    await expect(envelope(page, "Trip").locator(".envelope-remaining")).toHaveText("$50.00");
    await expect(envelope(page, "Trip")).not.toContainText("not used this month");
    await expect(page.getByRole("button", { name: /envelopes? not used this month/ })).toHaveCount(
      0,
    );

    // Money is never hidden: Trip's unspent $50 is Saved in March, with no plan there.
    await page.goto("./#budget/2030-03");
    await expect(envelope(page, "Trip")).toContainText("Saved $50.00");
    await expect(envelope(page, "Rent")).toHaveCount(0);
  });
});

test("Planned in a row stays above the keyboard", async ({ page }) => {
  await signInWithHousehold(page);
  const names = Array.from({ length: 12 }, (_, i) => `Envelope ${i + 1}`);
  await addGroupWithEnvelopes(page, "Everyday", names);
  await goTo(page, "Budget");

  const row = envelope(page, "Envelope 6");
  await row.evaluate((element) => element.scrollIntoView({ block: "end" }));
  await page.evaluate(() => window.scrollBy(0, 120)); // above the bottom bar
  await row.getByRole("button", { name: /^Edit planned amount/ }).click();

  // No on-screen keyboard here: a shorter window stands in for it.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: size.height - 330 });
  const field = row.getByRole("textbox", { name: /^Planned amount/ });
  await expect(field).toBeFocused();
  await expect
    .poll(async () => {
      const box = (await field.boundingBox())!;
      return box.y >= 0 && box.y + box.height <= size.height - 330;
    })
    .toBe(true);
});
