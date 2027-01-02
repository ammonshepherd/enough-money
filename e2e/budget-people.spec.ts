import { expect, test, type Page } from "@playwright/test";
import { cancelSetup, goTo, signInWithHousehold } from "./helpers";

// The in-memory store: "taken@example.com" already has an account, and
// "joiner@example.com" has an invite waiting from The Parkers.

async function openBudgets(page: Page) {
  await goTo(page, "Manage");
  await page.getByRole("link", { name: /^Budgets/ }).click();
  return page.getByRole("dialog", { name: "Budgets" });
}

async function signInAs(page: Page, email: string) {
  await page.goto("./");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("the owner invites people, up to five counting invites, and cancels an invite", async ({
  page,
}) => {
  await signInWithHousehold(page);
  const sheet = await openBudgets(page);
  const members = sheet.getByRole("list", { name: "Members" });
  await expect(members.getByRole("listitem")).toHaveText(["test@example.com (you)Owner"]);
  await expect(sheet.getByText("1 of 5")).toBeVisible();

  const form = sheet.getByRole("form", { name: "Invite someone" });
  const email = form.getByLabel("Invite someone by email");
  const send = form.getByRole("button", { name: "Send invite" });
  await email.fill("  Sam@Example.com ");
  await send.click();
  await expect(form.getByRole("status")).toHaveText("Invite sent to sam@example.com.");
  await expect(members.getByRole("listitem").nth(1)).toContainText("sam@example.com");
  await expect(members.getByRole("listitem").nth(1)).toContainText("Invited, not joined yet");

  await email.fill("sam@example.com");
  await send.click();
  await expect(form.getByRole("alert")).toHaveText("They are already invited");

  await email.fill("taken@example.com");
  await send.click();
  await expect(form.getByRole("status")).toContainText("already has an EnoughMoney account");

  await email.fill("one@example.com");
  await send.click();
  await email.fill("two@example.com");
  await send.click();
  await expect(form.getByRole("status")).toHaveText(
    "The budget is full: 5 people, counting invites.",
  );
  await expect(send).toBeDisabled();

  await members
    .getByRole("listitem")
    .filter({ hasText: "sam@example.com" })
    .getByRole("button", { name: "Cancel invite" })
    .click();
  await expect(members.getByText("sam@example.com")).toHaveCount(0);
  await expect(send).toBeEnabled();
});

test("an invited person joins before having a budget, then can leave", async ({ page }) => {
  await signInAs(page, "joiner@example.com");
  await expect(page.getByRole("heading", { level: 1, name: "Name your budget" })).toBeVisible();
  const invites = page.getByRole("list", { name: "Invites to you" });
  await expect(invites).toContainText("Join The Parkers");
  await expect(invites).toContainText("Invited by pat@example.com");
  await invites.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible();

  const sheet = await openBudgets(page);
  await expect(
    sheet.getByRole("form", { name: "Rename budget" }).getByLabel("Budget name"),
  ).toHaveValue("The Parkers");
  await expect(sheet.getByRole("list", { name: "Members" }).getByRole("listitem")).toHaveText([
    "pat@example.comOwner",
    "joiner@example.com (you)Member",
  ]);
  // Only the owner invites or removes people.
  await expect(sheet.getByRole("form", { name: "Invite someone" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Remove" })).toHaveCount(0);

  page.once("dialog", (dialog) => void dialog.accept());
  await sheet.getByRole("button", { name: "Leave budget" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Name your budget" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Invites to you" })).toHaveCount(0);
});

test("an invite can be declined", async ({ page }) => {
  await signInAs(page, "joiner@example.com");
  const invites = page.getByRole("list", { name: "Invites to you" });
  await invites.getByRole("button", { name: "Decline" }).click();
  await expect(invites).toHaveCount(0);
  await page.getByLabel("Budget name").fill("Our Own");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible();
});

test("joining keeps the budget one already has; leaving opens it again", async ({ page }) => {
  await signInAs(page, "joiner@example.com");
  await page.getByLabel("Budget name").fill("Our Own");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await cancelSetup(page);
  // One budget: the header is as it always was.
  await expect(page.locator(".budget-name")).toHaveCount(0);

  let sheet = await openBudgets(page);
  await sheet
    .getByRole("list", { name: "Invites to you" })
    .getByRole("button", { name: "Join" })
    .click();
  await expect(page.locator(".notice-toast")).toContainText("Joined The Parkers");
  await expect(page.locator(".budget-name")).toHaveText("The Parkers");

  sheet = await openBudgets(page);
  await expect(sheet.getByRole("list", { name: "Your budgets" }).getByRole("listitem")).toHaveText([
    /The Parkers.*Open.*Shared with 1 person/,
    /Our Own.*Only you/,
  ]);
  // Not the owner: no Delete.
  await expect(sheet.getByRole("button", { name: /^Delete this budget/ })).toHaveCount(0);
  page.once("dialog", (dialog) => void dialog.accept());
  await sheet.getByRole("button", { name: "Leave budget" }).click();
  await expect(page.locator(".budget-name")).toHaveCount(0);
  await expect(page.getByText("Groceries", { exact: true })).toBeVisible();
});
