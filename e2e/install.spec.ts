import { expect, test, type Page } from "@playwright/test";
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

/** Signs in on a "new device" (no install overlay seen yet) and names a budget. */
async function firstOpen(page: Page) {
  await page.goto("./");
  await page.getByLabel("Email").fill("test@example.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  // Never over naming the budget.
  await expect(page.getByRole("heading", { level: 1, name: "Name your budget" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Install EnoughMoney" })).toHaveCount(0);
  await page.getByLabel("Budget name").fill("Test Home");
  await page.getByRole("button", { name: "Create" }).click();
  // Nor over the setup overlay: only once setup is finished or cancelled.
  const setup = page.getByRole("dialog", { name: "Set up your budget" });
  await expect(setup).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Install EnoughMoney" })).toHaveCount(0);
  await setup.getByRole("button", { name: "Cancel setup" }).click();
  await expect(setup).toHaveCount(0);
}

test.describe("install overlay on a new device", () => {
  // No storage: the overlay has not been seen here yet.
  test.use({ storageState: { cookies: [], origins: [] } });

  test.describe("on an iPhone", () => {
    test.use({ userAgent: IPHONE });

    test("Show me how opens the steps, and the overlay never comes back", async ({ page }) => {
      await firstOpen(page);
      const overlay = page.getByRole("dialog", { name: "Install EnoughMoney" });
      await expect(overlay).toBeVisible();
      await expect(overlay.getByRole("button", { name: "Install" })).toHaveCount(0);
      await overlay.getByRole("link", { name: "Show me how" }).click();
      await expect(overlay).toBeHidden();
      await expect(page).toHaveURL(/#manage\/install$/);
      await expect(page.getByText("Scroll down and tap Add to Home Screen.")).toBeVisible();
      await page.goto("./#budget");
      await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible();
      await expect(overlay).toHaveCount(0);
    });

    test("Cancel closes it for good on this device", async ({ page }) => {
      await firstOpen(page);
      const overlay = page.getByRole("dialog", { name: "Install EnoughMoney" });
      await overlay.getByRole("button", { name: "Cancel" }).click();
      await expect(overlay).toBeHidden();
      // Remembered on this device (the in-memory store forgets the sign-in
      // on reload, so the saved mark is checked instead).
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem("em.installOffer.seen")))
        .toBe("1");
    });
  });

  test.describe("on a computer", () => {
    test.use({ userAgent: OTHER });

    test("nothing shows without the browser's offer; with it, Install opens it", async ({
      page,
    }) => {
      await firstOpen(page);
      await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible();
      const overlay = page.getByRole("dialog", { name: "Install EnoughMoney" });
      await expect(overlay).toBeHidden();
      await page.evaluate(() => {
        const event = new Event("beforeinstallprompt") as Event & Record<string, unknown>;
        event.prompt = () => {
          (window as unknown as Record<string, boolean>).prompted = true;
          return Promise.resolve();
        };
        event.userChoice = Promise.resolve({ outcome: "accepted" });
        window.dispatchEvent(event);
      });
      await overlay.getByRole("button", { name: "Install" }).click();
      await expect(overlay).toBeHidden();
      await expect
        .poll(() => page.evaluate(() => (window as unknown as Record<string, boolean>).prompted))
        .toBe(true);
    });
  });
});
