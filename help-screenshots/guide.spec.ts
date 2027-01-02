import { expect, test, type Locator, type Page } from "@playwright/test";
import { envelope, goTo, openAccount, openEnvelope } from "../e2e/helpers";
import { installOfferSeen } from "../scripts/installOfferSeen";

// The full guide's pictures (landing/getting-started.html, after its setup
// steps): the sample budget (src/models/sampleData.ts) on a fixed day, so
// every run shows the same names, amounts and dates. Nothing is saved: each
// test loads the sample afresh. `npm run help:screenshots` turns them into
// landing/images/guide/*.webp.
const OUT = "help-screenshots/out-guide";
const TODAY = "2026-12-19T12:00:00";

test.use({ storageState: installOfferSeen("http://localhost:4175") });

async function openSample(page: Page, route = "budget") {
  await page.clock.setFixedTime(new Date(TODAY));
  // The same red for Credit card debt in every picture (it is picked at random).
  await page.addInitScript(() => (Math.random = () => 0.4));
  await page.goto(`./?sample#${route}`);
  await expect(page.locator(".app-header, .sidebar").first()).toBeVisible();
}

/** Saves the screen (or its top `height` pixels) once animations settle. */
async function shot(page: Page, name: string, { height = 0, keepFocus = false } = {}) {
  if (!keepFocus) await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${OUT}/${name}.png`,
    animations: "disabled",
    clip: height ? { x: 0, y: 0, width: 390, height } : undefined,
  });
}

/** Scrolls `target` to the top, middle or bottom of whatever scrolls it. */
const scrollTo = (target: Locator, block: "start" | "center" | "end") =>
  target.evaluate((element, at) => element.scrollIntoView({ block: at }), block);

test("the Budget page and its envelopes", async ({ page }) => {
  await openSample(page);
  await expect(envelope(page, "Rent")).toBeVisible();
  await shot(page, "budget");
  // Just the top, for the Available to Assign banner.
  await shot(page, "available", { height: 335 });

  await page.getByRole("region", { name: "Available to Assign" }).getByRole("button").click();
  await page.getByRole("dialog").waitFor();
  await page.getByLabel("Amount to add").fill("250.00");
  await shot(page, "assign-dialog");
  await page.getByRole("button", { name: "Cancel" }).click();

  await scrollTo(envelope(page, "Gifts"), "end");
  await page.mouse.wheel(0, 120);
  await shot(page, "envelopes");
});

test("inside an envelope", async ({ page }) => {
  await openSample(page);
  const groceries = await openEnvelope(page, "Groceries");
  await shot(page, "envelope-sheet");
  await scrollTo(groceries.getByRole("button", { name: /Move some into Remaining/ }), "center");
  await shot(page, "saved");
  await groceries.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: /^Move money from Groceries/ }).click();
  await page.getByLabel("Move to").click();
  await shot(page, "move-money", { keepFocus: true });
});

test("goals", async ({ page }) => {
  await openSample(page);
  const fund = await openEnvelope(page, "Emergency fund");
  await scrollTo(fund.getByText("Goal", { exact: true }).first(), "start");
  await shot(page, "goal");
  await fund.getByRole("button", { name: "Close" }).click();

  const gifts = await openEnvelope(page, "Gifts");
  await gifts.getByRole("button", { name: "Set a goal…" }).click();
  await gifts.getByRole("radio", { name: "Refill monthly" }).check();
  await gifts.getByLabel("Goal amount for Gifts").fill("100.00");
  await scrollTo(gifts.getByRole("button", { name: "Save goal" }), "center");
  await shot(page, "goal-kinds");
});

test("a transaction, and an envelope without enough", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Add transaction", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("175.00");
  await dialog.getByLabel("Payee").fill("Concert tickets");
  const picker = dialog.getByLabel("Envelope");
  await picker.fill("Dining out");
  await picker.press("Enter");
  await shot(page, "add-transaction");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Dining out");
  await shot(page, "cover");
});

test("accounts, reviewing and selected transactions", async ({ page }) => {
  await openSample(page, "accounts");
  await expect(page.locator("a.account-row", { hasText: "Rewards Visa" })).toBeVisible();
  await shot(page, "accounts");

  await page.getByRole("link", { name: /^Open All accounts/ }).click();
  await scrollTo(page.getByRole("region", { name: "To review" }), "end");
  await page.mouse.wheel(0, 130);
  await shot(page, "review");

  await page.getByRole("link", { name: "Back to accounts" }).click();
  await openAccount(page, "Everyday Checking");
  await page
    .getByRole("checkbox", { name: /^Select City Power/ })
    .first()
    .check();
  await page
    .getByRole("checkbox", { name: /^Select Green Valley/ })
    .first()
    .check();
  await shot(page, "select-rows");
});

test("importing a bank file", async ({ page }) => {
  await openSample(page, "accounts");
  await openAccount(page, "Everyday Checking");
  await page.getByRole("button", { name: "Import CSV" }).click();
  await page.getByLabel("Bank CSV file").setInputFiles({
    name: "checking.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "Date,Description,Amount",
        "12/10/2026,FRESHMART #204,-63.18",
        "12/11/2026,CITY LIBRARY BOOK SALE,-8.50",
        "12/14/2026,HARBOR FISH GRILL,-41.25",
        "12/16/2026,ACME PAYROLL DIRECT DEP,1850.00",
      ].join("\n"),
    ),
  });
  const save = page.getByRole("button", { name: "Import 3 and match 1" });
  const matched = page.locator("details", { hasText: "Matched to transactions you entered" });
  if (!(await matched.getAttribute("open").then((open) => open !== null))) {
    await matched.locator("summary").click();
  }
  await scrollTo(save, "end");
  await shot(page, "import-preview");
});

test("matching a statement", async ({ page }) => {
  await openSample(page, "accounts");
  await openAccount(page, "Everyday Checking");
  await page.getByRole("button", { name: "Reconcile", exact: true }).click();
  const form = page.getByRole("form", { name: "Reconcile Everyday Checking" });
  const rows = form.getByRole("region", { name: "Transactions not reconciled yet" });
  await form.getByLabel("Statement end date").fill("2026-12-07");
  for (const box of await rows.getByRole("checkbox").all()) await box.check();
  // The sample's balance on that day, so the difference is $0.00.
  const reconciled = form.locator(".statement-figures div").nth(1);
  const balance = (await reconciled.innerText()).replace(/[^\d.-]/g, "");
  await form.getByLabel("Ending balance on the statement").fill(balance);
  await expect(form.getByRole("button", { name: "Finish" })).toBeEnabled();
  await scrollTo(form.getByRole("button", { name: "Finish" }), "end");
  await shot(page, "reconcile");
});

test("planning a new month", async ({ page }) => {
  await openSample(page);
  await page.getByRole("link", { name: "Next month" }).click();
  const steps = page.getByRole("dialog", { name: "Plan January 2027" });
  await steps.getByRole("button", { name: /^December 2026’s Expected income/ }).click();
  await shot(page, "new-month-income");
  await steps.getByRole("button", { name: "Next" }).click();
  await shot(page, "new-month-envelopes");
  await steps.getByRole("button", { name: "Next" }).click();
  await steps.getByRole("heading", { name: "Plan where it goes" }).waitFor();
  await shot(page, "new-month-amounts");
});

test("Manage", async ({ page }) => {
  await openSample(page);
  await goTo(page, "Manage");
  await shot(page, "manage");
});

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1400, height: 875 }, isMobile: false, hasTouch: false });

  test("the Budget page with an envelope in the panel", async ({ page }) => {
    await openSample(page);
    await envelope(page, "Groceries").locator(".envelope-top").click();
    await page.evaluate(() => window.scrollTo(0, 350));
    await shot(page, "desktop");
  });
});
