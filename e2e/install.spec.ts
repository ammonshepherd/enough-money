import { expect, test } from "@playwright/test";
import { openManage, signInWithHousehold } from "./helpers";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
/** A desktop browser: neither an iPhone nor an Android phone. */
const OTHER =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

test.describe("on neither phone", () => {
  // Set here because the WebKit project passes for an iPhone.
  test.use({ userAgent: OTHER });

  test("Install on Phone: steps for both phones when the browser offers nothing", async ({
    page,
  }) => {
    await signInWithHousehold(page);
    await openManage(page, "Install on Phone");
    await expect(page).toHaveURL(/#manage\/install$/);
    await expect(page.getByRole("heading", { name: "iPhone or iPad" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Android" })).toBeVisible();
    await expect(page.getByText("Scroll down and tap Add to Home Screen.")).toBeVisible();
    await expect(page.getByText("Tap Add to Home screen, then Install.")).toBeVisible();
  });
});

test("Install on Phone: the browser's offer becomes an Install button", async ({ page }) => {
  await signInWithHousehold(page);
  // Stand in for Chrome's offer; prompt() records that it was opened.
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt") as Event & Record<string, unknown>;
    event.prompt = () => {
      (window as unknown as Record<string, boolean>).prompted = true;
      return Promise.resolve();
    };
    event.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(event);
  });
  await openManage(page, "Install on Phone");
  await page
    .getByRole("region", { name: "Install on Phone" })
    .getByRole("button", { name: "Install EnoughMoney" })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Record<string, boolean>).prompted))
    .toBe(true);
});

test.describe("on an iPhone", () => {
  test.use({ userAgent: IPHONE });

  test("Install on Phone lists Safari's steps only", async ({ page }) => {
    await signInWithHousehold(page);
    await openManage(page, "Install on Phone");
    await expect(page.getByText("Scroll down and tap Add to Home Screen.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Android" })).toHaveCount(0);
  });
});
