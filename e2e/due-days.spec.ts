import { expect, test } from "@playwright/test";
import {
  addAccount,
  addGroupWithEnvelopes,
  choosePageMenu,
  envelope,
  openEnvelope,
  signInWithHousehold,
} from "./helpers";

test("an envelope's due day shows on its row, amber when near, and can be cleared", async ({
  page,
}) => {
  // 12 November 2026: the 15th is 3 days away, so soon; the 31st falls on the 30th.
  await page.clock.setFixedTime(new Date(2026, 10, 12, 10, 0, 0));
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "2000", date: "2026-10-01" });
  await addAccount(page, { name: "Visa", owed: "0", date: "2026-10-01" });
  await addGroupWithEnvelopes(page, "Bills", ["Rent", "Phone"]);

  let sheet = await openEnvelope(page, "Rent");
  await sheet.getByRole("radio", { name: "Monthly" }).check();
  await expect(sheet.getByRole("combobox", { name: "Day", exact: true })).toHaveValue("12");
  await sheet.getByRole("combobox", { name: "Day", exact: true }).selectOption({ label: "15th" });
  await expect(envelope(page, "Rent").locator(".due-chip")).toHaveText("Due 15th (soon)");
  await expect(sheet.locator(".due-summary")).toHaveText("The 15th of every month.");
  await sheet.getByRole("button", { name: "Close" }).click();

  sheet = await openEnvelope(page, "Phone");
  await sheet.getByRole("radio", { name: "Monthly" }).check();
  await sheet.getByRole("combobox", { name: "Day", exact: true }).selectOption({ label: "31st" });
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(envelope(page, "Phone").locator(".due-chip")).toHaveText("Due 30th");
  await expect(envelope(page, "Phone").locator(".due-chip")).not.toHaveClass(/soon/);

  // A card's payment envelope can have one too.
  sheet = await openEnvelope(page, "Visa payment");
  await sheet.getByRole("radio", { name: "Monthly" }).check();
  await sheet.getByRole("combobox", { name: "Day", exact: true }).selectOption({ label: "1st" });
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(envelope(page, "Visa payment").locator(".due-chip")).toHaveText("Due 1st");

  // Compact rows keep it on line 1.
  await choosePageMenu(page, "Compact rows");
  await expect(envelope(page, "Rent").locator(".due-chip")).toBeVisible();
  await choosePageMenu(page, "Compact rows");

  // Another month is never soon, and the 31st is the 31st in December.
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(envelope(page, "Rent").locator(".due-chip")).toHaveText("Due 15th");
  await expect(envelope(page, "Phone").locator(".due-chip")).toHaveText("Due 31st");

  // A collapsed group's bar does not show it.
  await page.getByRole("button", { name: /^Bills/ }).click();
  await expect(envelope(page, "Rent")).toBeHidden();
  await expect(page.locator(".due-chip", { hasText: "15th" })).toBeHidden();
  await expect(page.getByRole("button", { name: /^Bills/ })).not.toContainText("Due");
  await page.getByRole("button", { name: /^Bills/ }).click();

  // None clears it.
  sheet = await openEnvelope(page, "Rent");
  await expect(sheet.getByRole("combobox", { name: "Day", exact: true })).toHaveValue("15");
  await sheet.getByRole("radio", { name: "None" }).check();
  await expect(sheet.locator(".due-calendar")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(envelope(page, "Rent").locator(".due-chip")).toHaveCount(0);
});

test("due dates repeat every few months, every 2 weeks, twice a month, yearly or once", async ({
  page,
}) => {
  // Saturday 12 December 2026.
  await page.clock.setFixedTime(new Date(2026, 11, 12, 10, 0, 0));
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "2000", date: "2026-10-01" });
  await addGroupWithEnvelopes(page, "Bills", ["Water", "Babysitter", "Daycare", "Insurance"]);

  // Every 2 months, next in January: not due in December, so the row names the next date.
  let sheet = await openEnvelope(page, "Water");
  await sheet.getByRole("radio", { name: "Every few months" }).check();
  await sheet.getByRole("combobox", { name: "Day", exact: true }).selectOption({ label: "15th" });
  await sheet
    .getByRole("combobox", { name: "Next due in", exact: true })
    .selectOption({ label: "January 2027" });
  await expect(sheet.locator(".due-summary")).toHaveText(
    "Every 2 months on the 15th: Jan 15, Mar 15, May 15…",
  );
  await expect(sheet.locator(".due-calendar caption")).toHaveText("December 2026");
  await expect(sheet.locator(".due-calendar td.due")).toHaveCount(0);
  await expect(sheet.locator(".due-calendar td.today")).toHaveText("12 today");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(envelope(page, "Water").locator(".due-chip")).toHaveText("Next Jan 15");
  await expect(envelope(page, "Water").locator(".due-chip")).toHaveClass(/next/);

  // Every other Monday from the 14th: both days show, soon (2 days away).
  sheet = await openEnvelope(page, "Babysitter");
  await sheet.getByRole("radio", { name: "Weekly" }).check();
  await sheet
    .getByRole("combobox", { name: "Every", exact: true })
    .selectOption({ label: "2 weeks" });
  await sheet.getByRole("radio", { name: "Monday" }).check();
  await expect(sheet.getByRole("combobox", { name: "Next due", exact: true })).toHaveValue(
    "2026-12-14",
  );
  await expect(sheet.locator(".due-calendar td.due")).toHaveText(["14 (due)", "28 (due)"]);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(envelope(page, "Babysitter").locator(".due-chip")).toHaveText(
    "Due 14th, 28th (soon)",
  );

  // Twice a month.
  sheet = await openEnvelope(page, "Daycare");
  await sheet.getByRole("radio", { name: "Twice a month" }).check();
  await sheet
    .getByRole("combobox", { name: "First day", exact: true })
    .selectOption({ label: "1st" });
  await sheet
    .getByRole("combobox", { name: "Second day", exact: true })
    .selectOption({ label: "15th" });
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(envelope(page, "Daycare").locator(".due-chip")).toHaveText("Due 1st, 15th (soon)");

  // Yearly, then Once on a date.
  sheet = await openEnvelope(page, "Insurance");
  await sheet.getByRole("radio", { name: "Yearly" }).check();
  await sheet
    .getByRole("combobox", { name: "Month", exact: true })
    .selectOption({ label: "March" });
  await sheet.getByRole("combobox", { name: "Day", exact: true }).selectOption({ label: "3rd" });
  await expect(sheet.locator(".due-summary")).toHaveText("Every year on Mar 3.");
  await expect(envelope(page, "Insurance").locator(".due-chip")).toHaveText("Next Mar 3");
  await sheet.getByRole("radio", { name: "Once" }).check();
  await sheet.getByLabel("Date", { exact: true }).fill("2027-02-20");
  await expect(sheet.locator(".due-summary")).toHaveText("Once, on Feb 20, 2027.");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(envelope(page, "Insurance").locator(".due-chip")).toHaveText("Next Feb 20");

  // January: Water is due; the babysitter's Mondays move on two weeks at a time.
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(envelope(page, "Water").locator(".due-chip")).toHaveText("Due 15th");
  await expect(envelope(page, "Babysitter").locator(".due-chip")).toHaveText("Due 11th, 25th");
});
