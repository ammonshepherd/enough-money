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
import type { Allocation, BudgetData, Transaction } from "./types";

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

describe("changing or deleting what gave an envelope money (v0.72.0)", () => {
  const tx = (id: string, date: string, amount: number, more: Partial<Transaction> = {}) => ({
    id,
    accountId: "chk",
    date,
    amount,
    payee: id,
    memo: "",
    isTransfer: false,
    isIncome: false,
    onCardDebt: false,
    transferId: null,
    voided: false,
    allocations: [],
    importKey: null,
    reconciled: false,
    tagIds: [],
    ...more,
  });
  const inFun = (id: string, date: string, amount: number, accountId = "chk") =>
    tx(id, date, amount, { accountId, allocations: [{ envelopeId: "fun", amount }] });
  const month = (envelopeId: string, m: string, assigned: number, released = 0) => ({
    envelopeId,
    month: m,
    assigned,
    released,
    planned: 0,
  });
  /** Fun: $100.00 − $60.00 + a $30.00 refund in October, so $70.00 Saved, all released in November. */
  const released = (november: Transaction[] = []): BudgetData => ({
    ...budget(),
    envelopeMonths: [month("fun", "2026-10", 10_000), month("fun", "2026-11", 0, 7_000)],
    transactions: [
      inFun("shirt", "2026-10-05", -6_000),
      inFun("refund", "2026-10-20", 3_000),
      ...november,
    ],
  });
  const find = (data: BudgetData, id: string) => data.transactions.find((t) => t.id === id)!;
  const remove = (data: BudgetData, id: string): PendingSave => ({
    kind: "delete",
    tx: find(data, id),
  });
  const edit = (data: BudgetData, id: string, change: Partial<Transaction>): PendingSave => ({
    kind: "transaction",
    input: { ...find(data, id), ...change },
  });

  it("asks when a later month already released the refund's money, and offers the undo", () => {
    const data = released();
    const plan = mustPlan(planCover(data, remove(data, "refund"), []));
    expect(plan).toMatchObject({
      envelopeId: "fun",
      month: "2026-10",
      shortfall: 3_000,
      fromSaved: 0,
      stillShort: 3_000,
      heldBy: "2026-11",
      releaseCuts: [{ month: "2026-11", amount: 3_000 }],
      takesBack: true,
    });
    for (const choice of ["available", { releaseCuts: plan.releaseCuts! }] as const) {
      expect(planCover(data, remove(data, "refund"), [coverFor(plan, choice)])).toBeNull();
    }
  });

  it("offers no undo once the later month spent the money", () => {
    const data = released([inFun("shoes", "2026-11-02", -6_000)]);
    const plan = mustPlan(planCover(data, remove(data, "refund"), []));
    expect(plan).toMatchObject({ stillShort: 3_000, releaseCuts: null });
  });

  it("asks the same when the refund moves envelope, becomes Income or Uncategorized", () => {
    const data = released();
    const food = [{ envelopeId: "food", amount: 3_000 }];
    for (const change of [
      { allocations: food },
      { allocations: [], isIncome: true },
      { allocations: [] },
    ]) {
      const plan = mustPlan(planCover(data, edit(data, "refund", change), []));
      expect(plan).toMatchObject({ envelopeId: "fun", stillShort: 3_000, takesBack: true });
    }
    // As Income, the refund itself can cover it: $850.00 opening less Assigned, plus $30.00.
    const income = edit(data, "refund", { allocations: [], isIncome: true });
    expect(planCover(data, income, [])!.available).toBe(93_000);
  });

  it("asks only for the part a lowered refund takes back", () => {
    const data = released();
    const lower = edit(data, "refund", {
      amount: 2_000,
      allocations: [{ envelopeId: "fun", amount: 2_000 }],
    });
    expect(mustPlan(planCover(data, lower, [])).shortfall).toBe(1_000);
  });

  it("asks when a refund moves to a month after its money was released", () => {
    const data = released();
    const plan = mustPlan(planCover(data, edit(data, "refund", { date: "2026-11-20" }), []));
    expect(plan).toMatchObject({
      month: "2026-10",
      stillShort: 3_000,
      releaseCuts: [{ month: "2026-11", amount: 3_000 }],
    });
  });

  it("asks nothing when the money is still there, or nothing moves", () => {
    const data = { ...released(), envelopeMonths: [month("fun", "2026-10", 10_000)] };
    expect(planCover(data, remove(data, "refund"), [])).toBeNull();
    expect(planCover(released(), edit(released(), "refund", { memo: "blue" }), [])).toBeNull();
    // Deleting spending only gives money back.
    expect(planCover(released(), remove(released(), "shirt"), [])).toBeNull();
  });

  it("asks when the same month spent the refund, with Saved as the other choice", () => {
    const data: BudgetData = {
      ...budget(),
      envelopeMonths: [month("fun", "2026-10", 2_000), month("fun", "2026-11", 3_000)],
      transactions: [inFun("shirt", "2026-11-05", -6_000), inFun("refund", "2026-11-20", 3_000)],
    };
    const plan = mustPlan(planCover(data, remove(data, "refund"), []));
    expect(plan).toMatchObject({ month: "2026-11", shortfall: 3_000, fromSaved: 2_000 });
    expect(planCover(data, remove(data, "refund"), [coverFor(plan, "available")])).toBeNull();
  });

  it("counts only how much further short an envelope already short would be", () => {
    const data: BudgetData = {
      ...budget(),
      envelopeMonths: [],
      transactions: [inFun("shirt", "2026-11-05", -4_000), inFun("refund", "2026-11-20", 3_000)],
    };
    const plan = mustPlan(planCover(data, remove(data, "refund"), []));
    expect(plan.shortfall).toBe(3_000);
    expect(planCover(data, remove(data, "refund"), [coverFor(plan, "available")])).toBeNull();
  });

  it("covers a refund turned into spending in the same envelope, all of it", () => {
    const data = released();
    const save = edit(data, "refund", {
      amount: -5_000,
      allocations: [{ envelopeId: "fun", amount: -5_000 }],
    });
    const covered = [];
    let plan = planCover(data, save, []);
    while (plan && covered.length < 5) {
      covered.push(coverFor(plan, "available"));
      plan = planCover(data, save, covered);
    }
    expect(plan).toBeNull();
    expect(covered.reduce((sum, c) => sum + c.stillShort, 0)).toBe(8_000);
  });

  /** A $45.00 Visa purchase in Fun, already paid from checking. */
  const paidCard = (): BudgetData => ({
    ...budget(),
    envelopeMonths: [month("fun", "2026-11", 4_500)],
    transactions: [
      inFun("dinner", "2026-11-02", -4_500, "visa"),
      tx("out", "2026-11-10", -4_500, { isTransfer: true, transferId: "t" }),
      tx("in", "2026-11-10", 4_500, { accountId: "visa", isTransfer: true, transferId: "t" }),
    ],
  });

  it("asks when a card purchase already paid off is deleted or put on card debt", () => {
    const data = paidCard();
    for (const save of [
      remove(data, "dinner"),
      edit(data, "dinner", { allocations: [], onCardDebt: true }),
    ]) {
      const plan = mustPlan(planCover(data, save, []));
      expect(plan).toMatchObject({ envelopeId: "pay", isCardPayment: true, shortfall: 4_500 });
      // Fun gets the purchase's money back, so it can give it to the card.
      expect(plan.sources).toEqual([{ id: "fun", name: "Fun", remaining: 4_500 }]);
      expect(planCover(data, save, [coverFor(plan, { fromEnvelopeId: "fun" })])).toBeNull();
    }
  });

  it("asks nothing when the card payment is deleted, whichever side is open", () => {
    const data = paidCard();
    expect(planCover(data, remove(data, "in"), [])).toBeNull();
    expect(planCover(data, remove(data, "out"), [])).toBeNull();
  });

  it("asks when deleting a cash advance, from its other side too", () => {
    const data = paidCard();
    data.transactions[0] = tx("dinner", "2026-11-02", -4_500, {
      accountId: "visa",
      isTransfer: true,
      transferId: "a",
    });
    data.transactions.push(tx("cash", "2026-11-02", 4_500, { isTransfer: true, transferId: "a" }));
    for (const id of ["dinner", "cash"]) {
      expect(mustPlan(planCover(data, remove(data, id), []))).toMatchObject({
        envelopeId: "pay",
        shortfall: 4_500,
      });
    }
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
