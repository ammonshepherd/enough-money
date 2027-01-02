import { describe, expect, it } from "vitest";
import { budgetWith, envelopeHistories } from "./budgetMath";
import {
  AVAILABLE,
  coverChanges,
  coverFor,
  LATER,
  leftToCover,
  lineFrom,
  nextCover,
  partsOf,
  pendingOf,
  planCover,
  quietRelease,
  removedBy,
  SAVED,
  suggestedLines,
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

/** All of the shortfall from one place. */
const allFrom = (plan: CoverPlan, from: string) => [{ from, amount: plan.shortfall }];
/** What each place has, by id. */
const has = (plan: CoverPlan) => Object.fromEntries(plan.places.map((p) => [p.id, p.has]));
/** The parts the prompt opens with. */
const suggested = (plan: CoverPlan) => partsOf(suggestedLines(plan));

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
      moreShort: 0,
      isCardPayment: false,
      isCardPurchase: false,
    });
    expect(has(plan)).toEqual({ [AVAILABLE]: 86_000, [SAVED]: 1_000, fun: 4_000 });
    expect(suggested(plan)).toEqual([{ from: AVAILABLE, amount: 1_000 }]);
  });

  it("offers Available to Assign the same way when editing (v0.71.0)", () => {
    const plan = mustPlan(
      planCover(budget(), spend([{ envelopeId: "food", amount: -3_000 }], "chk", "t1"), []),
    );
    expect(suggested(plan)).toEqual([{ from: AVAILABLE, amount: 1_000 }]);
  });

  it("offers every envelope with money and never a card's payment envelope", () => {
    const plan = mustPlan(
      planCover(budget(), spend([{ envelopeId: "food", amount: -10_000 }]), []),
    );
    expect(plan).toMatchObject({ shortfall: 8_000, fromSaved: 5_000, stillShort: 3_000 });
    expect(plan.places).toEqual([
      { id: AVAILABLE, name: "Available to Assign", has: 86_000 },
      { id: SAVED, name: "Food’s Saved", has: 5_000 },
      { id: "fun", name: "Fun", has: 4_000 },
    ]);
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
    expect(has(first)).not.toHaveProperty("fun");

    const covered = [coverFor(first, allFrom(first, AVAILABLE))];
    const second = mustPlan(planCover(budget(), save, covered));
    expect([second.envelopeId, second.moreShort, second.shortfall]).toEqual(["fun", 0, 2_000]);
    expect(
      planCover(budget(), save, [...covered, coverFor(second, allFrom(second, AVAILABLE))]),
    ).toBe(null);
  });
});

describe("card payments (v0.64.0)", () => {
  it("releases the payment envelope's own Saved without asking when it covers all", () => {
    const { plan, covered } = nextCover(budget(), cardPayment(3_000), []);
    expect(plan).toBeNull();
    expect(covered).toEqual([
      {
        envelopeId: "pay",
        month: "2026-11",
        parts: [{ from: SAVED, amount: 3_000 }],
        releaseCuts: [],
      },
    ]);
  });

  it("uses its Saved first, then Available to Assign for only the rest", () => {
    const { plan, covered } = nextCover(budget(), cardPayment(4_000), []);
    expect(covered).toEqual([]);
    expect(mustPlan(plan)).toMatchObject({
      envelopeId: "pay",
      isCardPayment: true,
      savedFirst: true,
      fromSaved: 3_000,
      stillShort: 1_000,
    });
    expect(coverChanges([coverFor(plan!, suggested(plan!))])).toEqual([
      { envelopeId: "pay", month: "2026-11", released: 3_000 },
      { envelopeId: "pay", month: "2026-11", assigned: 1_000 },
    ]);
    expect(quietRelease(plan!)).toBe(false);
    expect(() => coverFor(plan!, allFrom(plan!, AVAILABLE))).toThrow(/own Saved is used first/);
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

  it("asks when a later month already released the refund's money, and offers what it has left", () => {
    const data = released();
    const plan = mustPlan(planCover(data, remove(data, "refund"), []));
    expect(plan).toMatchObject({
      envelopeId: "fun",
      month: "2026-10",
      shortfall: 3_000,
      fromSaved: 0,
      stillShort: 3_000,
      heldBy: "2026-11",
      laterGives: 3_000,
      takesBack: true,
    });
    expect(plan.places[0]).toEqual({ id: LATER, name: "Fun in November", has: 3_000 });
    expect(suggested(plan)).toEqual([{ from: LATER, amount: 3_000 }]);
    for (const from of [AVAILABLE, LATER]) {
      const cover = coverFor(plan, allFrom(plan, from));
      expect(planCover(data, remove(data, "refund"), [cover])).toBeNull();
    }
  });

  it("offers only what the later month has not spent", () => {
    const data = released([inFun("shoes", "2026-11-02", -6_000)]);
    const plan = mustPlan(planCover(data, remove(data, "refund"), []));
    // $10.00 of the $70.00 November released is left.
    expect(plan).toMatchObject({ stillShort: 3_000, laterGives: 1_000 });
    expect(suggested(plan)).toEqual([
      { from: LATER, amount: 1_000 },
      { from: AVAILABLE, amount: 2_000 },
    ]);
    const cover = coverFor(plan, suggested(plan));
    expect(cover.releaseCuts).toEqual([{ month: "2026-11", amount: 1_000 }]);
    expect(planCover(data, remove(data, "refund"), [cover])).toBeNull();

    const spent = released([inFun("shoes", "2026-11-02", -7_000)]);
    const none = mustPlan(planCover(spent, remove(spent, "refund"), []));
    expect(none.laterGives).toBe(0);
    expect(has(none)).not.toHaveProperty(LATER);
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
    expect(has(planCover(data, income, [])!)[AVAILABLE]).toBe(93_000);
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
      laterGives: 3_000,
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
    expect(
      planCover(data, remove(data, "refund"), [coverFor(plan, allFrom(plan, AVAILABLE))]),
    ).toBeNull();
  });

  it("counts only how much further short an envelope already short would be", () => {
    const data: BudgetData = {
      ...budget(),
      envelopeMonths: [],
      transactions: [inFun("shirt", "2026-11-05", -4_000), inFun("refund", "2026-11-20", 3_000)],
    };
    const plan = mustPlan(planCover(data, remove(data, "refund"), []));
    expect(plan.shortfall).toBe(3_000);
    expect(
      planCover(data, remove(data, "refund"), [coverFor(plan, allFrom(plan, AVAILABLE))]),
    ).toBeNull();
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
      covered.push(coverFor(plan, allFrom(plan, AVAILABLE)));
      plan = planCover(data, save, covered);
    }
    expect(plan).toBeNull();
    expect(covered.flatMap((c) => c.parts).reduce((sum, p) => sum + p.amount, 0)).toBe(8_000);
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
      expect(has(plan)).toMatchObject({ fun: 4_500 });
      expect(planCover(data, save, [coverFor(plan, allFrom(plan, "fun"))])).toBeNull();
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

describe("covering from several places (v0.78.0)", () => {
  const plan = (data = budget()) =>
    mustPlan(planCover(data, spend([{ envelopeId: "food", amount: -10_000 }]), []));
  /** Food is $80.00 short with $50.00 Saved; `left` is all that is left to assign. */
  const withAvailable = (left: number, fun = 4_000) => {
    const data = budget();
    data.accounts[0]!.openingBalance = 10_000 + fun + left;
    data.envelopeMonths.find((m) => m.envelopeId === "fun")!.assigned = fun;
    return data;
  };

  it("Available to Assign covering it all leaves Saved alone", () => {
    expect(coverChanges([coverFor(plan(), suggested(plan()))])).toEqual([
      { envelopeId: "food", month: "2026-11", assigned: 8_000 },
    ]);
  });

  it("otherwise suggests Saved, then the first place that covers the rest", () => {
    expect(suggested(plan(withAvailable(6_000)))).toEqual([
      { from: SAVED, amount: 5_000 },
      { from: AVAILABLE, amount: 3_000 },
    ]);
    expect(coverChanges([coverFor(plan(), suggested(plan(withAvailable(1_000))))])).toEqual([
      { envelopeId: "food", month: "2026-11", released: 5_000 },
      { envelopeId: "fun", month: "2026-11", assigned: -3_000 },
      { envelopeId: "food", month: "2026-11", assigned: 3_000 },
    ]);
  });

  it("leaves the rest to choose when no single place covers it", () => {
    const short = plan(withAvailable(1_200, 2_000));
    const lines = suggestedLines(short);
    expect(lines).toEqual([{ from: SAVED, amount: "50.00" }]);
    expect(leftToCover(short, lines)).toBe(3_000);
    // A chosen place fills in the most it can give, then only what is left.
    lines.push(lineFrom(short, AVAILABLE, 3_000));
    expect(lines[1]!.amount).toBe("12.00");
    lines.push(lineFrom(short, "fun", leftToCover(short, lines)));
    expect(lines[2]!.amount).toBe("18.00");
    expect(leftToCover(short, lines)).toBe(0);
    const save = spend([{ envelopeId: "food", amount: -10_000 }]);
    const cover = coverFor(short, partsOf(lines));
    expect(planCover(withAvailable(1_200, 2_000), save, [cover])).toBeNull();
  });

  it("offers nothing when all the places together cannot cover it", () => {
    expect(plan(withAvailable(999, 2_000)).places).toEqual([]);
    expect(plan(withAvailable(1_000, 2_000)).places).toHaveLength(3);
  });

  it("refuses an answer that does not add up", () => {
    const from = (...parts: [string, number][]) =>
      coverFor(
        plan(),
        parts.map(([id, amount]) => ({ from: id, amount })),
      );
    expect(() => from([AVAILABLE, 7_000])).toThrow(/\$10.00 is still to cover/);
    expect(() => from([AVAILABLE, 9_000])).toThrow(/\$10.00 too much/);
    expect(() => from(["fun", 8_000])).toThrow(/Fun has \$40.00/);
    expect(() => from([AVAILABLE, 4_000], [AVAILABLE, 4_000])).toThrow(/each place once/);
    expect(() => from([AVAILABLE, 8_000], ["fun", 0])).toThrow(/above \$0.00/);
    expect(() => partsOf([{ from: "", amount: "" }])).toThrow(/where the rest/);
  });

  it("keeps every month at $0.00 or more however the parts are divided", () => {
    // A repeatable stream of numbers, so a failure can be run again.
    let seed = 7;
    const upTo = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % (n + 1);
    };
    const months = ["2026-10", "2026-11", "2026-12", "2027-01"];
    const seen = { mixed: 0, bothShort: 0 };
    for (let run = 0; run < 1_500; run++) {
      const data = budget();
      data.envelopeMonths = [
        { envelopeId: "fun", month: "2026-11", assigned: 900, released: 0, planned: 0 },
      ];
      for (const month of months) {
        const row = { envelopeId: "food", month, assigned: upTo(9), released: 0, planned: 0 };
        data.envelopeMonths.push(row);
        const { saved } = envelopeHistories(data).get("food")!.at(-1)!;
        row.released = upTo(Math.max(0, saved));
        const spent = upTo(row.assigned + row.released);
        if (spent > 0) {
          data.transactions.push({
            id: month,
            accountId: "chk",
            date: `${month}-05`,
            amount: -spent,
            payee: "Shop",
            memo: "",
            isTransfer: false,
            isIncome: false,
            onCardDebt: false,
            transferId: null,
            voided: false,
            allocations: [{ envelopeId: "food", amount: -spent }],
            importKey: null,
            reconciled: false,
            tagIds: [],
          });
        }
      }
      const save = spend([{ envelopeId: "food", amount: -1 - upTo(25) }]);
      const short = planCover(data, save, []);
      if (!short) continue;
      if (short.laterGives > 0 && short.laterGives < short.stillShort) seen.mixed++;
      if (short.later.length > 0 && short.remainingAfter < 0) seen.bothShort++;
      // Any amount from each of Saved and the later months, the rest from Fun.
      const parts = [
        { from: SAVED, amount: upTo(short.fromSaved) },
        { from: LATER, amount: upTo(short.laterGives) },
      ].filter((p) => p.amount > 0);
      const rest = parts.reduce((left, p) => left - p.amount, short.shortfall);
      if (rest > 0) parts.push({ from: "fun", amount: rest });
      const cover = coverFor(short, parts);
      const after = budgetWith(data, pendingOf(save), coverChanges([cover]), removedBy(data, save));
      for (const row of envelopeHistories(after).get("food")!) {
        expect(Math.min(row.saved, row.remaining)).toBeGreaterThanOrEqual(0);
      }
      expect(planCover(data, save, [cover])).toBeNull();
    }
    expect(seen.mixed).toBeGreaterThan(20);
    expect(seen.bothShort).toBeGreaterThan(20);
  });
});
