import { expect, test } from "@playwright/test";
import { envelope } from "./helpers";
import { openFebruary, planFebruary, steps } from "./planMonth";

test("a month is planned in columns on a desktop", async ({ page }) => {
  await openFebruary(page);
  await planFebruary(page);
  await expect(envelope(page, "Rent").locator(".cell.planned")).toContainText("$1,200.00");
  await expect(steps(page)).toHaveCount(0);
});
