import { expect, test, type Page } from "@playwright/test";
import { envelope, editCell, signInWithHousehold, addAccount } from "./helpers";

const planStart = (page: Page) => page.getByRole("region", { name: /^No plan for/ });

/** A checking account and January 2030's plan: Rent $1,200 and Food $400. */
async function januaryPlan(page: Page) {
  await signInWithHousehold(page);
  await addAccount(page, { name: "Checking", balance: "3000", date: "2030-01-01" });

  // An empty month offers a CSV upload for that month (no month to choose).
  await page.goto("./#budget/2030-01");
  await expect(planStart(page)).toHaveAccessibleName("No plan for January 2030 yet");
  // A first plan never opens the steps by itself.
  await expect(page.getByRole("dialog", { name: /^Plan / })).toHaveCount(0);
  await planStart(page).getByRole("button", { name: "Upload a plan CSV" }).click();
  const sheet = page.getByRole("dialog", { name: "Upload a plan for January 2030" });
  await expect(sheet.getByLabel("Month")).toHaveCount(0);
  await sheet.getByLabel("CSV file").setInputFiles({
    name: "plan.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Rent,Bills,1200\nFood,Everyday,400"),
  });
  await expect(sheet.getByRole("status")).toContainText("2 rows ready for January 2030");
  await sheet.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(sheet).toBeHidden();
  await expect(planStart(page)).toHaveCount(0);
  await expect(envelope(page, "Rent")).toContainText("Planned $1,200.00");
}

test("the card stays until the month has a plan", async ({ page }) => {
  await januaryPlan(page);

  await page.goto("./#budget/2030-02");
  const steps = page.getByRole("dialog", { name: "Plan February 2030" });
  await steps.getByRole("button", { name: "Not now" }).click();
  await expect(planStart(page)).toBeVisible();
  // Typing a Planned keeps the card (no jump) until the month opens again.
  await page.getByRole("button", { name: /not used this month/ }).click();
  await editCell(page, "Food", "planned", "350");
  await expect(envelope(page, "Food")).toContainText("Planned $350.00");
  await expect(planStart(page)).toBeVisible();
  await page.getByRole("link", { name: "Previous month" }).click();
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(envelope(page, "Food")).toContainText("Planned $350.00");
  await expect(planStart(page)).toHaveCount(0);

  // Clearing it brings the card back the next time the month opens, never the steps.
  await editCell(page, "Food", "planned", "0");
  await expect(envelope(page, "Food")).toContainText("Planned $0.00");
  await page.getByRole("link", { name: "Next month" }).click();
  await page
    .getByRole("dialog", { name: "Plan March 2030" })
    .getByRole("button", { name: "Close" })
    .click();
  await page.getByRole("link", { name: "Previous month" }).click();
  await expect(planStart(page)).toHaveAccessibleName("No plan for February 2030 yet");
  await expect(steps).toHaveCount(0);
});
