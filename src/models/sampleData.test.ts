import { describe, expect, it } from "vitest";
import { buildBudgetMonth, transactionsToReview } from "./budgetMath";
import { createMemoryStore } from "./memoryStore";
import {
  loadSampleData,
  SAMPLE_EMAIL,
  SAMPLE_HOUSEHOLD,
  wantsSampleData,
  withSampleData,
} from "./sampleData";

const loaded = async (now: Date) => {
  const store = createMemoryStore();
  await loadSampleData(store, now);
  const data = (await store.load())!;
  return { store, data };
};

describe("sample data", () => {
  it("is switched on only by ?sample", () => {
    expect(wantsSampleData("?sample")).toBe(true);
    expect(wantsSampleData("?sample=1&x=2")).toBe(true);
    expect(wantsSampleData("")).toBe(false);
    expect(wantsSampleData("?samples")).toBe(false);
  });

  it("signs in and fills a fresh memory store", async () => {
    const { store, data } = await loaded(new Date(2026, 11, 5));
    expect((await store.getSession())?.email).toBe(SAMPLE_EMAIL);
    expect(data.household.name).toBe(SAMPLE_HOUSEHOLD);
    expect(data.accounts.map((a) => [a.type, a.onBudget])).toEqual([
      ["checking", true],
      ["credit_card", true],
      ["checking", false],
    ]);
    expect(data.groups).toHaveLength(4); // card payments + 3
    expect(data.envelopes).toHaveLength(10); // 9 + the card's payment envelope
    // 16 last month, 10 this month by the 5th, 2 card payments of 2 sides.
    expect(data.transactions).toHaveLength(30);
    expect(data.transactions.filter((t) => t.isIncome)).toHaveLength(3);
    expect(data.transactions.filter((t) => t.allocations.length > 1)).toHaveLength(1);
    expect(data.transactions.filter((t) => t.isTransfer)).toHaveLength(4);
    expect(data.transactions.some((t) => t.reconciled)).toBe(true);
    expect(transactionsToReview(data).count).toBe(4);
    expect(data.tags).toHaveLength(2);
    expect(data.incomeRules).toHaveLength(1);
    expect(data.goals).toHaveLength(1);
  });

  it("dates everything last month and this month, up to today", async () => {
    const { data } = await loaded(new Date(2026, 11, 5));
    const dates = data.transactions.map((t) => t.date).sort();
    expect(dates[0]).toBe("2026-11-01");
    expect(dates.at(-1)).toBe("2026-12-05");
  });

  it("adds later bills once the month reaches them", async () => {
    const { data } = await loaded(new Date(2027, 0, 25));
    expect(data.transactions).toHaveLength(34);
    expect(data.transactions.filter((t) => t.isIncome)).toHaveLength(4);
  });

  // The store does not run the cover prompt, so the sample must keep the rules itself.
  it.each([new Date(2026, 11, 1), new Date(2026, 11, 5), new Date(2027, 2, 31)])(
    "leaves no envelope short and money to assign (%s)",
    async (now) => {
      const { data } = await loaded(now);
      for (const month of [
        data.accounts[0]!.openingDate.slice(0, 7),
        data.monthPlans.at(-1)!.month,
      ]) {
        const view = buildBudgetMonth(data, month);
        expect(view.availableToAssign).toBeGreaterThan(0);
        for (const row of view.groups.flatMap((g) => g.envelopes)) {
          expect(row.shortfall, `${row.name} in ${month}`).toBe(0);
          expect(row.saved).toBeGreaterThanOrEqual(0);
        }
      }
    },
  );

  it("makes calls wait for the sample through the switch", async () => {
    const store = withSampleData(createMemoryStore(), "?sample");
    expect((await store.getSession())?.email).toBe(SAMPLE_EMAIL);
    expect((await store.load())?.transactions.length).toBeGreaterThan(0);
  });

  it("leaves the store alone without the switch", async () => {
    const memory = createMemoryStore();
    expect(withSampleData(memory, "")).toBe(memory);
    expect(await memory.getSession()).toBeNull();
  });
});
