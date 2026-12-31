import { expect, test } from "@playwright/test";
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

test("Enter brings the next amount into sight, and the one after it", async ({ page }) => {
  await openFebruary(page);
  // About what an iPhone SE's keyboard leaves.
  await page.setViewportSize({ width: 375, height: 420 });
  const dialog = steps(page);
  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByRole("button", { name: "Select all" }).click();
  await dialog.getByRole("button", { name: "Next" }).click();
  const amount = (name: string) => dialog.getByRole("textbox", { name: `Planned for ${name}` });
  await amount("Rent").press("Enter");
  await expect(amount("Food")).toBeFocused();
  const bar = await dialog.getByRole("navigation").boundingBox();
  const strip = dialog.getByRole("status");
  await expect
    .poll(async () => {
      const next = await amount("Fun").boundingBox();
      return next!.y + next!.height;
    })
    .toBeLessThanOrEqual(bar!.y);
  const top = await strip.boundingBox();
  expect((await amount("Food").boundingBox())!.y).toBeGreaterThanOrEqual(top!.y + top!.height);
});
