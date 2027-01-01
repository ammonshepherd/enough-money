import { expect, test, type Locator, type Page } from "@playwright/test";
import { envelope, goTo, openEnvelope } from "./helpers";
import { openFebruary, planFebruary, steps } from "./planMonth";

test("a new month is planned in three steps", async ({ page }) => {
  await openFebruary(page);
  await planFebruary(page);

  await expect(page.locator(".notice-toast")).toContainText(
    "February planned: $1,323.45 in 3 envelopes",
  );
  await expect(page.getByRole("region", { name: "Plan", exact: true })).toContainText(
    "Planned $1,323.45 of $1,900.00",
  );
  await expect(page.getByRole("region", { name: /^No plan for/ })).toHaveCount(0);
  await expect(envelope(page, "Rent")).toContainText("Planned $1,200.00");
  // Chosen at $0.00, it shows this month too.
  await expect(envelope(page, "Gifts")).toContainText("Planned $0.00");
});

test("Not now keeps what was typed, and the steps wait to be asked for", async ({ page }) => {
  await openFebruary(page);
  const dialog = steps(page);
  await dialog.getByLabel("Expected income for February 2030").fill("1500.00");
  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByRole("textbox", { name: "Planned for Food" }).fill("222.00");
  // Filling in again asks before replacing a typed amount.
  page.once("dialog", (question) => {
    expect(question.message()).toBe("Replace the amounts you typed?");
    void question.dismiss();
  });
  await dialog.getByRole("button", { name: "Blank" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Not by itself again for this month; nothing was saved.
  await goTo(page, "Accounts");
  await goTo(page, "Budget");
  await expect(page.getByRole("heading", { name: "No plan for February 2030 yet" })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Plan", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Plan February", exact: true }).click();
  await expect(dialog).toContainText("Step 3 of 3");
  await expect(dialog.getByRole("textbox", { name: "Planned for Food" })).toHaveValue("222.00");
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByLabel("Expected income for February 2030")).toHaveValue("1500.00");

  // A plan CSV instead: the steps make way for the import.
  await dialog.getByRole("button", { name: "Upload a plan CSV instead" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Upload a plan for February 2030" })).toBeVisible();
});

test("a goal says what to plan this month to reach it", async ({ page }) => {
  await openFebruary(page);
  await steps(page).getByRole("button", { name: "Not now" }).click();
  await page.getByRole("button", { name: /not used this month/ }).click();
  const sheet = await openEnvelope(page, "Fun");
  await sheet.getByRole("button", { name: "Set a goal…" }).click();
  await sheet.getByLabel("Goal amount for Fun").fill("500.00");
  await sheet.getByLabel("Goal date for Fun").fill("2030-06-15");
  await sheet.getByRole("button", { name: "Save goal" }).click();
  await sheet.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Plan February", exact: true }).click();
  const dialog = steps(page);
  await dialog.getByRole("button", { name: "Next" }).click();
  const fun = dialog.getByRole("checkbox", { name: "Fun" });
  await expect(fun).toBeChecked();
  await expect(dialog.locator(".plan-choice", { hasText: "Fun" })).toContainText(
    "Goal by Jun 2030",
  );
  await dialog.getByRole("button", { name: "Next" }).click();
  const row = dialog.locator(".plan-row", { hasText: "Fun" });
  await expect(row).toContainText("Goal $500.00 by Jun 2030");
  // February through June: $500.00 over five months.
  await row.getByRole("button", { name: "Plan $100.00 a month" }).click();
  await expect(row.getByRole("textbox")).toHaveValue("100.00");
  await expect(row.getByRole("button", { name: "✓ Plan $100.00 a month" })).toBeVisible();
});

test("amounts are filled from goals, leaving the other envelopes alone", async ({ page }) => {
  await openFebruary(page);
  await steps(page).getByRole("button", { name: "Not now" }).click();
  await page.getByRole("button", { name: /not used this month/ }).click();
  const sheet = await openEnvelope(page, "Fun");
  await sheet.getByRole("button", { name: "Set a goal…" }).click();
  await sheet.getByRole("radio", { name: "Set aside monthly" }).check();
  await sheet.getByLabel("Goal amount for Fun").fill("75.00");
  await sheet.getByRole("button", { name: "Save goal" }).click();
  await sheet.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Plan February", exact: true }).click();
  const dialog = steps(page);
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByRole("checkbox", { name: "Fun" })).toBeChecked();
  await dialog.getByRole("button", { name: "Next" }).click();
  const rent = dialog.getByRole("textbox", { name: "Planned for Rent" });
  const before = await rent.inputValue();
  await dialog.getByRole("button", { name: "Goals", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: "Planned for Fun" })).toHaveValue("75.00");
  await expect(rent).toHaveValue(before);
  const row = dialog.locator(".plan-row", { hasText: "Fun" });
  await expect(row).toContainText("Goal: $75.00 a month");
  await expect(row.getByRole("button", { name: "✓ Plan $75.00" })).toBeVisible();
});

/** The amounts step on the sample budget: enough envelopes to scroll. */
async function sampleAmounts(page: Page) {
  await page.clock.setFixedTime(new Date("2030-01-20T12:00:00"));
  await page.goto("./?sample#budget/2030-02");
  const dialog = steps(page);
  await dialog
    .getByRole("group", { name: "Suggested amounts" })
    .getByRole("button")
    .first()
    .click();
  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByRole("button", { name: "Next" }).click();
  return dialog;
}

test("the pinned bar takes a tap part way down the list, keyboard open or not", async ({
  page,
}) => {
  const dialog = await sampleAmounts(page);
  await page.setViewportSize({ width: 375, height: 500 });
  const back = dialog.getByRole("button", { name: "Back" });
  const next = dialog.getByRole("button", { name: "Next" });
  const save = dialog.getByRole("button", { name: "Save plan" });
  // Pressed where the button is, without scrolling to it first.
  const tapAt = async (button: Locator) => {
    const box = (await button.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(100);
    await page.mouse.up();
  };
  await tapAt(back);
  await expect(dialog).toContainText("Step 2 of 3");
  await tapAt(next);
  await expect(dialog).toContainText("Step 3 of 3");
  // With an amount being typed, the bar is at the end of the list.
  await dialog
    .getByRole("textbox", { name: /^Planned for/ })
    .last()
    .click();
  // Pressed with only part of it showing, it doesn't move from the finger.
  await expect(dialog).toHaveAttribute("data-typing");
  await dialog.evaluate((el) => (el.scrollTop = el.scrollHeight - el.clientHeight - 25));
  await tapAt(save);
  await expect(dialog).toBeHidden();
});

test("the amounts before and after the one being typed stay in the open", async ({ page }) => {
  const dialog = await sampleAmounts(page);
  // About what an iPhone SE's keyboard leaves. Its arrows reach only a field
  // whose middle shows.
  await page.setViewportSize({ width: 375, height: 310 });
  await expect(dialog).toHaveCSS("max-height", "310px");
  const amounts = dialog.getByRole("textbox", { name: /^Planned for/ });
  const count = await amounts.count();
  expect(count).toBeGreaterThan(5);
  const strip = dialog.getByRole("status");
  const inTheOpen = (i: number) =>
    amounts.nth(i).evaluate((field) => {
      const { left, top, width, height } = field.getBoundingClientRect();
      return document.elementFromPoint(left + width / 2, top + height / 2) === field;
    });
  await amounts.first().click();
  // Down the list, then back up, as the arrows go.
  const down = Array.from({ length: count }, (_, i) => i);
  for (const i of [...down, ...down.toReversed()]) {
    await amounts.nth(i).evaluate((field) => field.focus({ preventScroll: true }));
    await expect(amounts.nth(i)).toBeInViewport({ ratio: 1 });
    const top = (await strip.boundingBox())!;
    expect((await amounts.nth(i).boundingBox())!.y).toBeGreaterThanOrEqual(top.y + top.height);
    if (i > 0) expect(await inTheOpen(i - 1), `before ${i}`).toBe(true);
    if (i < count - 1) expect(await inTheOpen(i + 1), `after ${i}`).toBe(true);
  }
  // Save plan waits at the end of the list, and is back once nothing is typed.
  await amounts.first().blur();
  await expect(dialog).not.toHaveAttribute("data-typing");
  await expect(dialog.getByRole("button", { name: "Save plan" })).toBeInViewport({ ratio: 1 });
});
