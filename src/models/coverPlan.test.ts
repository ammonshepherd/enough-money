import { describe, expect, it } from "vitest";
import {
  coverChanges,
  coverFor,
  nextCover,
  planCover,
  quietRelease,
  type CoverPlan,
  type PendingSave,
} from "./coverPlan";
import type { Allocation, BudgetData } from "./types";

/**
 * November 2026. Checking opened with $1,000.00. Food had $50.00 assigned in
 * October and none spent, so it starts November with $50.00 Saved and $20.00
 * assigned; Fun has $40.00. The Visa's payment envelope has $30.00 Saved.
 * Available to Assign: $1,000.00 − $50 − $20 − $40 − $30 = $860.00.
 */
const budget = (): BudgetData => ({
  household: { id: "h", name: "Home", setupStep: "done" },
  accounts: [
    {
      id: "chk",
      name: "Checking",
      type: "checking",
      openingBalance: 100_000,
      openingDate: "2026-10-01",
      onBudget: true,
      closedAt: null,
      importFormat: null,
    },
    {
      id: "visa",
      name: "Visa",
      type: "credit_card",
      openingBalance: -10_000,
      openingDate: "2026-10-01",
      onBudget: true,
      closedAt: null,
      importFormat: null,
    },
  ],
  groups: [
    { id: "cards", name: "Credit card payments", position: 0 },
    { id: "life", name: "Life", position: 1 },
  ],
  envelopes: [
    { id: "pay", groupId: "cards", name: "Visa", position: 0, cardAccountId: "visa", due: null },
    { id: "food", groupId: "life", name: "Food", position: 0, cardAccountId: null, due: null },
    { id: "fun", groupId: "life", name: "Fun", position: 1, cardAccountId: null, due: null },
  ],
  envelopeMonths: [
    { envelopeId: "food", month: "2026-10", assigned: 5_000, released: 0, planned: 0 },
    { envelopeId: "pay", month: "2026-10", assigned: 3_000, released: 0, planned: 0 },
    { envelopeId: "food", month: "2026-11", assigned: 2_000, released: 0, planned: 0 },
    { envelopeId: "fun", month: "2026-11", assigned: 4_000, released: 0, planned: 0 },
  ],
  monthPlans: [],
  transactions: [],
  incomeRules: [],
  tags: [],
  goals: [],
  payees: [],
  statements: [],
});

const spend = (lines: Allocation[], accountId = "chk", id?: string): PendingSave => ({
  kind: "transaction",
  input: {
    id,
    accountId,
    date: "2026-11-10",
    amount: lines.reduce((sum, l) => sum + l.amount, 0),
    payee: "Shop",
    memo: "",
    isIncome: false,
    allocations: lines,
  },
});

const cardPayment = (amount: number): PendingSave => ({
  kind: "transfer",
  input: {
    transferId: null,
    sides: [
      { accountId: "chk", date: "2026-11-10", amount: -amount, payee: "Pay Visa", memo: "" },
      { accountId: "visa", date: "2026-11-10", amount, payee: "Pay Visa", memo: "" },
    ],
  },
});

const mustPlan = (plan: CoverPlan | null): CoverPlan => {
  expect(plan).not.toBeNull();
  return plan!;
};

describe("planCover", () => {
  it("asks nothing when the envelope has enough", () => {
    expect(planCover(budget(), spend([{ envelopeId: "food", amount: -2_000 }]), [])).toBe(null);
  });

  it("offers Available to Assign for all of a new transaction's shortfall", () => {
    const plan = mustPlan(planCover(budget(), spend([{ envelopeId: "food", amount: -3_000 }]), []));
    expect(plan).toMatchObject({
      envelopeId: "food",
      envelopeName: "Food",
      month: "2026-11",
      shortfall: 1_000,
      fromSaved: 1_000,
      stillShort: 0,
      availableCoversAll: true,
      available: 86_000,
      moreShort: 0,
      isCardPayment: false,
      isCardPurchase: false,
    });
    // Nothing is left after Saved, so no other envelope is needed.
    expect(plan.sources).toEqual([]);
  });

  it("offers Available to Assign the same way when editing (v0.71.0)", () => {
    const plan = mustPlan(
      planCover(budget(), spend([{ envelopeId: "food", amount: -3_000 }], "chk", "t1"), []),
    );
    expect(plan).toMatchObject({ availableCoversAll: true, fromSaved: 1_000, available: 86_000 });
  });

  it("after Saved, offers envelopes with enough and never a card's payment envelope", () => {
    const plan = mustPlan(
      planCover(budget(), spend([{ envelopeId: "food", amount: -10_000 }]), []),
    );
    expect(plan).toMatchObject({ shortfall: 8_000, fromSaved: 5_000, stillShort: 3_000 });
    expect(plan.sources).toEqual([{ id: "fun", name: "Fun", remaining: 4_000 }]);
    expect(plan.canUseAvailable).toBe(true);
  });

  it("marks a card purchase, which can go on card debt when nothing covers it", () => {
    const plan = mustPlan(
      planCover(budget(), spend([{ envelopeId: "fun", amount: -5_000 }], "visa"), []),
    );
    expect(plan.isCardPurchase).toBe(true);
  });

  it("covers a split's envelopes one at a time", () => {
    const save = spend([
      { envelopeId: "food", amount: -10_000 },
      { envelopeId: "fun", amount: -6_000 },
    ]);
    const first = mustPlan(planCover(budget(), save, []));
    expect([first.envelopeId, first.moreShort]).toEqual(["food", 1]);
    // Fun is spent by the same split, so it has nothing left to offer Food.
    expect(first.sources).toEqual([]);

    const covered = [coverFor(first, "available")];
    const second = mustPlan(planCover(budget(), save, covered));
    expect([second.envelopeId, second.moreShort, second.shortfall]).toEqual(["fun", 0, 2_000]);
    expect(planCover(budget(), save, [...covered, coverFor(second, "available")])).toBe(null);
  });
});

describe("card payments (v0.64.0)", () => {
  it("releases the payment envelope's own Saved without asking when it covers all", () => {
    const { plan, covered } = nextCover(budget(), cardPayment(3_000), []);
    expect(plan).toBeNull();
    expect(covered).toEqual([
      { envelopeId: "pay", month: "2026-11", fromSaved: 3_000, stillShort: 0, choice: null },
    ]);
  });

  it("uses its Saved first, then Available to Assign for only the rest", () => {
    const { plan, covered } = nextCover(budget(), cardPayment(4_000), []);
    expect(covered).toEqual([]);
    expect(mustPlan(plan)).toMatchObject({
      envelopeId: "pay",
      isCardPayment: true,
      availableCoversAll: false,
      canUseAvailable: true,
      fromSaved: 3_000,
      stillShort: 1_000,
    });
    expect(coverChanges([coverFor(plan!, "available")])).toEqual([
      { envelopeId: "pay", month: "2026-11", released: 3_000 },
      { envelopeId: "pay", month: "2026-11", assigned: 1_000 },
    ]);
    expect(quietRelease(plan!)).toBe(false);
  });
});

describe("coverFor and coverChanges", () => {
  const plan = () =>
    mustPlan(planCover(budget(), spend([{ envelopeId: "food", amount: -10_000 }]), []));

  it("Available to Assign covering it all leaves Saved alone", () => {
    const small = mustPlan(
      planCover(budget(), spend([{ envelopeId: "food", amount: -3_000 }]), []),
    );
    const cover = coverFor(small, "available");
    expect(cover).toMatchObject({ fromSaved: 0, stillShort: 1_000, choice: "available" });
    expect(coverChanges([cover])).toEqual([
      { envelopeId: "food", month: "2026-11", assigned: 1_000 },
    ]);
    // Saved alone, when it covers it all.
    expect(coverChanges([coverFor(small, "saved")])).toEqual([
      { envelopeId: "food", month: "2026-11", released: 1_000 },
    ]);
  });

  it("otherwise releases Saved, then moves the rest from another envelope", () => {
    expect(coverChanges([coverFor(plan(), { fromEnvelopeId: "fun" })])).toEqual([
      { envelopeId: "food", month: "2026-11", released: 5_000 },
      { envelopeId: "fun", month: "2026-11", assigned: -3_000 },
      { envelopeId: "food", month: "2026-11", assigned: 3_000 },
    ]);
  });

  it("releases Saved first when Available to Assign covers only the rest", () => {
    // $60.00 left to assign: not the $80.00 short, but the $30.00 Saved leaves.
    const data = budget();
    data.envelopeMonths.find((m) => m.envelopeId === "fun")!.assigned += 80_000;
    const tight = mustPlan(planCover(data, spend([{ envelopeId: "food", amount: -10_000 }]), []));
    expect(tight).toMatchObject({ availableCoversAll: false, canUseAvailable: true });
    expect(coverChanges([coverFor(tight, "available")])).toEqual([
      { envelopeId: "food", month: "2026-11", released: 5_000 },
      { envelopeId: "food", month: "2026-11", assigned: 3_000 },
    ]);
  });

  it("undoing later months' releases uses no money", () => {
    const changes = coverChanges([
      {
        envelopeId: "food",
        month: "2026-10",
        fromSaved: 0,
        stillShort: 1_500,
        choice: {
          releaseCuts: [
            { month: "2026-11", amount: 1_000 },
            { month: "2026-12", amount: 500 },
          ],
        },
      },
    ]);
    expect(changes).toEqual([
      { envelopeId: "food", month: "2026-11", released: -1_000 },
      { envelopeId: "food", month: "2026-12", released: -500 },
    ]);
  });

  it("refuses an answer that leaves money uncovered", () => {
    expect(() => coverFor(plan(), null)).toThrow(/where the rest/);
    expect(() => coverFor(plan(), "saved")).toThrow(/Saved can’t cover all/);
  });
});
