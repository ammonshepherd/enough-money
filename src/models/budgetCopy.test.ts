import { beforeEach, describe, expect, it } from "vitest";
import { copyPreview, copySetup, newBudgetName, restoredName } from "./budgetCopy";
import { availableToAssignFor } from "./budgetMath";
import type { Backup } from "./backup";
import { createMemoryStore } from "./memoryStore";
import type { DataStore } from "./dataStore";
import type { BudgetData } from "./types";

const START = "2027-01-01";

/**
 * A 2026 budget: checking ($1,000.00 to start), savings ($500.00), a card
 * owing $200.00, a loan (tracking) and a closed card; $300.00 spent in
 * envelopes by the new year, $50.00 after it, and $100.00 paid to the card.
 */
async function oldBudget(): Promise<{ store: DataStore; data: BudgetData; backup: Backup }> {
  const store = createMemoryStore({ newBudgetSetup: false });
  await store.signIn("a@example.com", "password123");
  const h = await store.createBudget({ name: "Home 2026" });
  const read = async () => (await store.load(h))!;
  for (const [name, type, openingBalance, onBudget] of [
    ["Checking", "checking", 100_000, true],
    ["Savings", "checking", 50_000, true],
    ["Visa", "credit_card", -20_000, true],
    ["Car loan", "checking", -900_000, false],
    ["Old Card", "credit_card", 0, true],
  ] as const) {
    await store.addAccount(h, {
      name,
      type,
      openingBalance,
      openingDate: "2026-01-01",
      onBudget,
    });
  }
  await store.addGroup(h, "Everyday", 5);
  const group = (await read()).groups.find((g) => g.name === "Everyday")!.id;
  await store.addEnvelope(h, group, "Food", 0);
  await store.addEnvelope(h, group, "Fun", 1);
  const data = await read();
  const account = (name: string) => data.accounts.find((a) => a.name === name)!.id;
  const envelope = (name: string) => data.envelopes.find((e) => e.name === name)!.id;
  const [food, fun] = [envelope("Food"), envelope("Fun")];
  for (const id of [food, fun])
    await store.adjustEnvelopeMonth(id, "2026-12", { assigned: 40_000, released: 0 });
  await store.setPlanned(h, food, "2026-12", 40_000);
  await store.setExpectedIncome(h, "2026-12", 200_000);

  const spend = (date: string, amount: number, lines: [string, number][], from = "Checking") =>
    store.saveTransaction(h, {
      accountId: account(from),
      date,
      amount,
      payee: "Shop",
      memo: "",
      isIncome: false,
      allocations: lines.map(([envelopeId, cents]) => ({ envelopeId, amount: cents })),
    });
  await spend("2026-12-10", -20_000, [
    [food, -15_000],
    [fun, -5_000],
  ]);
  await spend("2026-12-11", -10_000, [[food, -10_000]], "Visa");
  await spend(START, -5_000, [[food, -5_000]]);
  await store.saveTransfer({
    transferId: null,
    sides: [
      { accountId: account("Checking"), date: "2026-12-20", amount: -10_000, payee: "P", memo: "" },
      { accountId: account("Visa"), date: "2026-12-20", amount: 10_000, payee: "P", memo: "" },
    ],
  });
  await store.addIncomeRule(h, { pattern: "payroll", accountId: account("Checking") });
  await store.addIncomeRule(h, { pattern: "cashback", accountId: account("Old Card") });
  await store.addTag(h, { name: "Trip", color: "red" });
  await store.closeAccount(account("Old Card"));
  return { store, data: await read(), backup: await store.exportBackup(h) };
}

describe("copying a budget's setup", () => {
  let old: Awaited<ReturnType<typeof oldBudget>>;
  beforeEach(async () => {
    old = await oldBudget();
  });

  it("says what the new budget will start with", () => {
    // Checking 1,000 − 200 − 100, plus Savings 500. The loan stands alone.
    expect(copyPreview(old.data, START)).toEqual({
      toAssign: 120_000,
      cards: [{ name: "Visa", owed: -20_000 }],
      later: 1,
    });
    // A day later, that day's spending is in and nothing is left behind.
    expect(copyPreview(old.data, "2027-01-02")).toMatchObject({ toAssign: 115_000, later: 0 });
  });

  it("starts with each account's balance, all of it Available to Assign", async () => {
    const before = await old.store.load();
    const id = await old.store.createBudget({
      name: "Home 2027",
      backup: copySetup(old.backup, old.data, START),
      toAssign: true,
    });
    const copy = (await old.store.load(id))!;
    expect(copy.accounts.map((a) => [a.name, a.openingBalance, a.openingDate])).toEqual([
      ["Checking", 70_000, START],
      ["Savings", 50_000, START],
      ["Visa", -20_000, START],
      ["Car loan", -900_000, START],
    ]);
    expect(availableToAssignFor(copy, "2027-01")).toBe(copyPreview(old.data, START).toAssign);
    expect(copy.envelopes.map((e) => e.name).sort()).toEqual(["Food", "Fun", "Visa payment"]);
    expect(copy.household).toMatchObject({ name: "Home 2027", setupStep: "assign" });
    for (const list of ["envelopeMonths", "transactions", "monthPlans", "statements"] as const)
      expect(copy[list], list).toEqual([]);
    // The closed card's income rule stays behind with it.
    expect(copy.incomeRules.map((r) => r.pattern)).toEqual(["payroll"]);
    expect(copy.tags.map((t) => t.name)).toEqual(["Trip"]);
    expect(copy.payees.map((p) => p.name)).toEqual(["Shop"]);
    expect(await old.store.load(before!.household.id)).toEqual(before);
  });

  it("leaves voided transactions out of the balances", () => {
    const data = structuredClone(old.data);
    data.transactions.find((t) => t.allocations.length === 2)!.voided = true;
    expect(copyPreview(data, START).toAssign).toBe(140_000);
  });

  it("keeps an account opened after the start on its own date", () => {
    const backup = structuredClone(old.backup);
    const data = structuredClone(old.data);
    backup.accounts.find((a) => a.name === "Savings")!.opening_date = "2027-03-01";
    data.accounts.find((a) => a.name === "Savings")!.openingDate = "2027-03-01";
    expect(copySetup(backup, data, START).accounts[1]).toMatchObject({
      opening_balance: 50_000,
      opening_date: "2027-03-01",
    });
  });

  it("keeps goals still ahead, and those that repeat", () => {
    const category_id = old.backup.categories.find((e) => e.name === "Food")!.id;
    const goal = (
      amount: number,
      goal_date: string | null,
      extra: Partial<NonNullable<Backup["envelope_goals"]>[number]> = {},
    ) => ({ category_id, amount, goal_date, archived_at: null, created_at: null, ...extra });
    const backup: Backup = {
      ...old.backup,
      envelope_goals: [
        goal(1, "2026-12-31"),
        goal(2, START),
        goal(3, "2026-06-01", { repeat_months: 6 }),
        goal(4, null, { kind: "monthly" }),
        goal(5, "2027-06-01", { archived_at: "2026-11-01T00:00:00Z" }),
      ],
    };
    const kept = copySetup(backup, old.data, START).envelope_goals!;
    expect(kept.map((g) => g.amount)).toEqual([2, 3, 4]);
  });
});

describe("names for a new budget", () => {
  it("turns the year over, or adds it", () => {
    expect(newBudgetName("Smith Family 2026", START, [])).toBe("Smith Family 2027");
    expect(newBudgetName("Home", START, ["Home"])).toBe("Home 2027");
    expect(newBudgetName("Home 2027", START, ["Home 2027"])).toBe("Home 2027 (2)");
    expect(newBudgetName("x".repeat(100), START, []).length).toBeLessThanOrEqual(100);
  });

  it("keeps a backup's name unless it is taken", () => {
    expect(restoredName("Home", ["Other"])).toBe("Home");
    expect(restoredName("Home", ["Home"])).toBe("Home (restored)");
    expect(restoredName("Home", ["Home", "Home (restored)"])).toBe("Home (restored) (2)");
  });
});
