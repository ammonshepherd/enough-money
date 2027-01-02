import { describe, expect, it } from "vitest";
import {
  availableToAssign,
  canAssign,
  checkSpend,
  givable,
  goalProgress,
  goalsLeftToAssign,
  laterReserve,
  laterShorts,
  releaseCutsFor,
  computeEnvelopeHistory,
  computeEnvelopeMonth,
  envelopeAsOf,
  canMoveIn,
  envelopeLeft,
  groupLeft,
  isMonth,
  movableFrom,
  savableFrom,
  overAssigned,
  spentFromAmounts,
  buildBudgetMonth,
  envelopeInUse,
  expectedIncomeFor,
  incomeSuggestions,
  isCardCredit,
  isToReview,
  monthPlanView,
  withExpectedIncome,
  planLeft,
  plannedRaiseAllowed,
  type EnvelopeMonthInput,
  type EnvelopeRow,
} from "./budgetMath";
import type { BudgetData, GoalDetails, GoalRepeat, Transaction } from "./types";

/** A plain checking outflow of $10.00 in no envelope: to review. */
const tx = (over: Partial<Transaction> = {}): Transaction => ({
  id: "t",
  accountId: "chk",
  date: "2026-11-05",
  amount: -1_000,
  payee: "Shop",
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
  ...over,
});

describe("computeEnvelopeMonth", () => {
  it("computes Remaining = Assigned + Released − Spent", () => {
    const m = computeEnvelopeMonth(
      { month: "2026-10", assigned: 50_000, released: 2_000, spent: 30_000 },
      10_000,
    );
    expect(m.remaining).toBe(22_000);
    expect(m.shortfall).toBe(0);
  });

  it("moves released money out of Saved without changing envelope money", () => {
    const before = computeEnvelopeMonth(
      { month: "2026-10", assigned: 0, released: 0, spent: 0 },
      10_000,
    );
    const after = computeEnvelopeMonth(
      { month: "2026-10", assigned: 0, released: 4_000, spent: 0 },
      10_000,
    );
    expect(after.saved).toBe(6_000);
    expect(after.remaining).toBe(4_000);
    expect(after.envelopeMoney).toBe(before.envelopeMoney);
  });

  it("computes Saved(M+1) = Saved(M) − Released(M) + Remaining(M)", () => {
    const m = computeEnvelopeMonth(
      { month: "2026-10", assigned: 50_000, released: 2_000, spent: 30_000 },
      10_000,
    );
    expect(m.savedNext).toBe(10_000 - 2_000 + 22_000);
    expect(m.envelopeMoney).toBe(m.saved + m.remaining);
  });

  it("reports an overspend as a shortfall instead of hiding it", () => {
    const m = computeEnvelopeMonth(
      { month: "2026-10", assigned: 10_000, released: 0, spent: 12_500 },
      0,
    );
    expect(m.remaining).toBe(-2_500);
    expect(m.shortfall).toBe(2_500);
  });

  it("reports releasing more than is Saved as a negative Saved instead of throwing", () => {
    const m = computeEnvelopeMonth({ month: "2026-10", assigned: 0, released: 101, spent: 0 }, 100);
    expect(m.saved).toBe(-1);
    expect(m.envelopeMoney).toBe(100);
  });

  it("moves Remaining into Saved with a negative release, ending the month the same", () => {
    const month = { month: "2026-10", assigned: 30_000, spent: 12_000 };
    const waited = computeEnvelopeMonth({ ...month, released: 0 }, 1_000);
    const moved = computeEnvelopeMonth({ ...month, released: -5_000 }, 1_000);
    expect([waited.remaining, waited.saved]).toEqual([18_000, 1_000]);
    expect([moved.remaining, moved.saved]).toEqual([13_000, 6_000]);
    // The envelope holds the same money, and so does every later month.
    expect(moved.envelopeMoney).toBe(waited.envelopeMoney);
    expect(moved.savedNext).toBe(waited.savedNext);
  });

  it("covers later spending from money moved into Saved", () => {
    const now = computeEnvelopeMonth(
      { month: "2026-10", assigned: 10_000, released: -8_000, spent: 0 },
      0,
    );
    expect(checkSpend(now, 5_000)).toMatchObject({
      shortfall: 3_000,
      fromSaved: 3_000,
      stillShort: 0,
    });
  });

  it("rejects amounts that are not whole cents", () => {
    expect(() =>
      computeEnvelopeMonth({ month: "2026-10", assigned: 10.5, released: 0, spent: 0 }, 0),
    ).toThrow(TypeError);
  });
});

describe("computeEnvelopeHistory", () => {
  const groceries: EnvelopeMonthInput[] = [
    // Deliberately out of order: the function sorts by month.
    { month: "2026-10", assigned: 40_000, released: 5_000, spent: 45_000 },
    { month: "2026-08", assigned: 40_000, released: 0, spent: 35_000 },
    { month: "2026-09", assigned: 40_000, released: 0, spent: 38_000 },
  ];

  it("accumulates leftover Remaining into Saved every month", () => {
    const [aug, sep, oct] = computeEnvelopeHistory(groceries);
    expect(aug).toMatchObject({ savedAtStart: 0, remaining: 5_000, savedNext: 5_000 });
    expect(sep).toMatchObject({ savedAtStart: 5_000, remaining: 2_000, savedNext: 7_000 });
    expect(oct).toMatchObject({
      savedAtStart: 7_000,
      saved: 2_000,
      remaining: 0,
      envelopeMoney: 2_000,
      savedNext: 2_000,
    });
  });

  it("keeps envelope money equal to everything assigned minus everything spent", () => {
    const history = computeEnvelopeHistory(groceries);
    const assigned = groceries.reduce((sum, g) => sum + g.assigned, 0);
    const spent = groceries.reduce((sum, g) => sum + g.spent, 0);
    expect(history.at(-1)?.envelopeMoney).toBe(assigned - spent);
  });

  it("rejects duplicate and malformed months", () => {
    const row = { assigned: 0, released: 0, spent: 0 };
    expect(() =>
      computeEnvelopeHistory([
        { month: "2026-10", ...row },
        { month: "2026-10", ...row },
      ]),
    ).toThrow(/more than once/);
    expect(() => computeEnvelopeHistory([{ month: "2026-13", ...row }])).toThrow(/YYYY-MM/);
  });
});

describe("envelopeAsOf", () => {
  const history = computeEnvelopeHistory([
    { month: "2026-08", assigned: 10_000, released: 0, spent: 4_000 },
    { month: "2026-10", assigned: 1_000, released: 0, spent: 0 },
  ]);

  it("returns the month's own row when there is one", () => {
    expect(envelopeAsOf(history, "2026-10")).toBe(history[1]);
  });

  it("carries Saved forward through a month with no activity", () => {
    expect(envelopeAsOf(history, "2026-09")).toMatchObject({
      savedAtStart: 6_000,
      remaining: 0,
      envelopeMoney: 6_000,
    });
  });

  it("starts empty before the first month and stays put after the last", () => {
    expect(envelopeAsOf(history, "2026-01").envelopeMoney).toBe(0);
    expect(envelopeAsOf(history, "2027-01").savedAtStart).toBe(7_000);
  });
});

describe("availableToAssign", () => {
  it("is opening balances + income − assigned", () => {
    expect(
      availableToAssign({ openingBalances: 100_000, income: 300_000, assigned: 250_000 }),
    ).toBe(150_000);
  });

  it("equals budget account balances minus envelope money, plus spending to review", () => {
    // Two envelopes over two months, plus one purchase still to review.
    const rent = computeEnvelopeHistory([
      { month: "2026-09", assigned: 120_000, released: 0, spent: 120_000 },
      { month: "2026-10", assigned: 120_000, released: 0, spent: 120_000 },
    ]);
    const fun = computeEnvelopeHistory([
      { month: "2026-09", assigned: 10_000, released: 0, spent: 3_000 },
      { month: "2026-10", assigned: 5_000, released: 7_000, spent: 9_000 },
    ]);
    const opening = 50_000;
    const income = 400_000;
    const uncategorized = 1_500;
    const categorizedSpent = 120_000 + 120_000 + 3_000 + 9_000;
    const accountBalance = opening + income - categorizedSpent - uncategorized;
    const envelopeMoney =
      envelopeAsOf(rent, "2026-10").envelopeMoney + envelopeAsOf(fun, "2026-10").envelopeMoney;

    const available = availableToAssign({
      openingBalances: opening,
      income,
      assigned: 120_000 + 120_000 + 10_000 + 5_000,
    });
    expect(available).toBe(accountBalance - envelopeMoney + uncategorized);
  });
});

describe("overAssigned and canAssign", () => {
  it("is zero unless Available to Assign is negative", () => {
    expect(overAssigned(500)).toBe(0);
    expect(overAssigned(0)).toBe(0);
    expect(overAssigned(-750)).toBe(750);
  });

  it("blocks assigning more than is available", () => {
    expect(canAssign(1_000, 1_000)).toBe(true);
    expect(canAssign(1_000, 1_001)).toBe(false);
    expect(canAssign(-50, 1)).toBe(false);
  });
});

describe("spentFromAmounts", () => {
  it("turns signed outflows and refunds into a positive Spent", () => {
    expect(spentFromAmounts([-4_000, -1_250, 500])).toBe(4_750);
  });

  it("is zero for no transactions", () => {
    expect(spentFromAmounts([])).toBe(0);
  });
});

describe("checkSpend", () => {
  const current = computeEnvelopeMonth(
    { month: "2026-10", assigned: 5_000, released: 0, spent: 3_000 },
    4_000,
  );

  it("needs no cover when Remaining stays at or above zero", () => {
    expect(checkSpend(current, 2_000)).toEqual({
      remainingAfter: 0,
      shortfall: 0,
      fromSaved: 0,
      stillShort: 0,
      heldBy: null,
    });
  });

  it("covers a shortfall from this envelope's Saved first", () => {
    expect(checkSpend(current, 5_000)).toEqual({
      remainingAfter: -3_000,
      shortfall: 3_000,
      fromSaved: 3_000,
      stillShort: 0,
      heldBy: null,
    });
  });

  it("leaves the rest for another envelope or Available to Assign", () => {
    expect(checkSpend(current, 9_000)).toMatchObject({
      shortfall: 7_000,
      fromSaved: 4_000,
      stillShort: 3_000,
    });
  });

  it("keeps enough over for Saved a later month already released", () => {
    // $20 left this month; November already released $15 of the $20 it carries.
    const later = { month: "2026-11", saved: 500 };
    // Spending $10 fits this month but leaves November $5 short of what it released.
    expect(checkSpend(current, 1_000, later)).toEqual({
      remainingAfter: 1_000,
      shortfall: 500,
      fromSaved: 0,
      stillShort: 500,
      heldBy: "2026-11",
    });
    // Releasing this month's Saved cannot make up for it: that part stays in stillShort.
    expect(checkSpend(current, 5_000, later)).toMatchObject({
      shortfall: 7_500,
      fromSaved: 3_000,
      stillShort: 4_500,
      heldBy: "2026-11",
    });
    // When this month's own shortfall is the larger one, nothing is held for later.
    expect(checkSpend(current, 9_000, { month: "2026-11", saved: 6_000 })).toMatchObject({
      fromSaved: 4_000,
      stillShort: 3_000,
      heldBy: null,
    });
  });
});

describe("laterReserve and givable", () => {
  const history = computeEnvelopeHistory([
    { month: "2026-10", assigned: 5_000, released: 0, spent: 3_000 },
    { month: "2026-11", assigned: 1_000, released: 1_500, spent: 2_500 },
    { month: "2026-12", assigned: 0, released: 0, spent: 0 },
  ]);

  it("is the smallest Saved after releases of any later month", () => {
    // October leaves $20; November releases $15 of it, so $5 is held there.
    expect(laterReserve(history, "2026-10")).toEqual({ month: "2026-11", saved: 500 });
    expect(laterReserve(history, "2026-12")).toBeNull();
  });

  it("lets a month give no more than what is left and what later months can lose", () => {
    expect(givable({ remaining: 2_000, later: { month: "2026-11", saved: 500 } })).toBe(500);
    expect(givable({ remaining: 2_000, later: null })).toBe(2_000);
    expect(givable({ remaining: 2_000, later: { month: "2026-11", saved: -100 } })).toBe(0);
    expect(givable({ remaining: -300, later: null })).toBe(0);
  });
});

describe("isMonth", () => {
  it("accepts YYYY-MM only", () => {
    expect(isMonth("2026-10")).toBe(true);
    expect(isMonth("2026-00")).toBe(false);
    expect(isMonth("2026-1")).toBe(false);
  });
});

describe("envelopeLeft and groupLeft", () => {
  const row = (id: string, money: Partial<EnvelopeRow>): EnvelopeRow => ({
    ...computeEnvelopeMonth({ month: "2026-10", assigned: 0, released: 0, spent: 0 }, 0),
    id,
    name: id,
    planned: 0,
    overPlan: false,
    inUse: true,
    card: null,
    later: null,
    ...money,
  });
  const card = {
    accountId: "c",
    open: true,
    owed: 9_000,
    uncovered: 1_000,
    extraPaid: { month: 0, yearToDate: 0 },
  };

  it("shows Remaining, or Saved + Remaining for a card's payment envelope", () => {
    expect(envelopeLeft(row("food", { remaining: 2_500, envelopeMoney: 4_000 }))).toBe(2_500);
    expect(envelopeLeft(row("pay", { remaining: 2_500, envelopeMoney: 8_000, card }))).toBe(8_000);
  });

  it("moves out no more than is left, and nothing from a card's envelope", () => {
    expect(movableFrom(row("food", { assigned: 10_000, remaining: 4_000 }))).toBe(4_000);
    // $10 assigned + $50 released from Saved: all $60 can move.
    expect(movableFrom(row("gift", { assigned: 1_000, remaining: 6_000 }))).toBe(6_000);
    expect(movableFrom(row("short", { assigned: 1_000, remaining: -500 }))).toBe(0);
    expect(movableFrom(row("pay", { assigned: 5_000, remaining: 5_000, card }))).toBe(0);
  });

  it("lets refunded money move out, even taking Assigned below $0.00", () => {
    const month = (assigned: number, released: number, spent: number, saved = 0) =>
      computeEnvelopeMonth({ month: "2026-10", assigned, released, spent }, saved);
    // Reimbursements beyond the month's spending: −$85 assigned, $107.72 refunded.
    const reimbursed = month(-8_500, 0, -10_772);
    expect(reimbursed.remaining).toBe(2_272);
    expect(movableFrom(row("reimbursed", reimbursed))).toBe(2_272);
    // Only refunds, nothing assigned: all of them can move.
    expect(movableFrom(row("refund", month(0, 0, -3_000)))).toBe(3_000);
    // Refunds plus money released from Saved: both can move.
    expect(movableFrom(row("mixed", month(0, 5_000, -1_000, 5_000)))).toBe(6_000);
    // Only money released from Saved (a new month, nothing assigned yet).
    const released = month(0, 4_000, 1_500, 4_000);
    expect(released.remaining).toBe(2_500);
    expect(movableFrom(row("released", released))).toBe(2_500);
    // Spending that refunds only partly cancel leaves nothing refunded.
    expect(movableFrom(row("partial", month(2_000, 0, 500)))).toBe(1_500);
  });

  it("moves all of Remaining into Saved, whatever later months released", () => {
    const later = { month: "2026-11", saved: 1_000 };
    const food = row("food", { remaining: 4_000, later });
    expect(movableFrom(food)).toBe(1_000);
    expect(savableFrom(food)).toBe(4_000);
    expect(savableFrom(row("short", { remaining: -500 }))).toBe(0);
    expect(savableFrom(row("pay", { remaining: 5_000, card }))).toBe(0);
  });

  it("allows moves only in this month and later", () => {
    expect(canMoveIn("2026-10", "2026-10")).toBe(true);
    expect(canMoveIn("2026-11", "2026-10")).toBe(true);
    expect(canMoveIn("2026-09", "2026-10")).toBe(false);
    expect(canMoveIn("2025-12", "2026-01")).toBe(false);
  });

  it("adds up what each row of a group shows", () => {
    const envelopes = [
      row("food", { remaining: 2_500, envelopeMoney: 4_000 }),
      row("fun", { remaining: 0, envelopeMoney: 1_000 }),
      row("pay", { remaining: 500, envelopeMoney: 8_000, card }),
    ];
    expect(groupLeft({ id: "g", name: "G", cards: false, envelopes })).toBe(10_500);
    expect(groupLeft({ id: "e", name: "Empty", cards: false, envelopes: [] })).toBe(0);
  });
});

describe("laterShorts and releaseCutsFor", () => {
  /** October leaves $100 over; November releases it and spends `novSpent`. */
  const history = (novSpent: number, decReleased = 0) =>
    computeEnvelopeHistory([
      { month: "2026-10", assigned: 10_000, released: 0, spent: 0 },
      { month: "2026-11", assigned: 0, released: 10_000, spent: novSpent },
      { month: "2026-12", assigned: 0, released: decReleased, spent: 0 },
    ]);

  it("says how short each later month would be and what it can give back", () => {
    expect(laterShorts(history(0), "2026-10", 6_000)).toEqual([
      { month: "2026-11", short: 6_000, canGive: 10_000 },
    ]);
    // November spent $50.00 of the $100.00 it released.
    expect(laterShorts(history(5_000), "2026-10", 6_000)).toEqual([
      { month: "2026-11", short: 6_000, canGive: 5_000 },
      // December starts with the $50.00 November left, $10.00 too little.
      { month: "2026-12", short: 1_000, canGive: 0 },
    ]);
  });

  it("counts each later month on its own", () => {
    // November keeps $40 in Saved; December releases what November left over.
    const h = computeEnvelopeHistory([
      { month: "2026-10", assigned: 10_000, released: 0, spent: 0 },
      { month: "2026-11", assigned: 0, released: 6_000, spent: 0 },
      { month: "2026-12", assigned: 0, released: 10_000, spent: 0 },
    ]);
    const later = laterShorts(h, "2026-10", 5_000);
    expect(releaseCutsFor({ later, stillShort: 5_000 }, 5_000)).toEqual([
      { month: "2026-11", amount: 1_000 },
      { month: "2026-12", amount: 5_000 },
    ]);
    // $20.00 from elsewhere helps both months, so each gives back $20.00 less.
    expect(releaseCutsFor({ later, stillShort: 5_000 }, 3_000)).toEqual([
      { month: "2026-12", amount: 3_000 },
    ]);
  });

  it("never gives back money a later month moved into Saved", () => {
    // November moved $30 of its own $30 into Saved; October gives up $120 or $140.
    const h = computeEnvelopeHistory([
      { month: "2026-10", assigned: 10_000, released: 0, spent: 0 },
      { month: "2026-11", assigned: 3_000, released: -3_000, spent: 0 },
    ]);
    expect(laterShorts(h, "2026-10", 12_000)).toEqual([]);
    expect(laterShorts(h, "2026-10", 14_000)).toEqual([
      { month: "2026-11", short: 1_000, canGive: 0 },
    ]);
  });

  it("is empty when no later month needs it", () => {
    expect(laterShorts(history(0), "2026-11", 6_000)).toEqual([]);
    expect(laterShorts(history(0), "2026-12", 6_000)).toEqual([]);
  });
});

const byDate = (
  amount: number,
  date: string,
  repeatMonths: GoalRepeat | null = null,
): GoalDetails => ({ kind: "by_date", amount, date, repeatMonths });

describe("goalProgress", () => {
  const goal = byDate(120_000, "2027-03-31");
  /** The envelope this month: Saved carried in, and its money now. */
  const at = (savedAtStart: number, envelopeMoney = savedAtStart) => ({
    savedAtStart,
    envelopeMoney,
    // Only the goals that come back look at it; nothing is spent here.
    assigned: envelopeMoney - savedAtStart,
  });
  const year = byDate(120_000, "2027-11-30"); // $1,200 over 12 months from December

  it("gives this month a share that stays put while it is assigned", () => {
    const fresh = goalProgress(year, at(0), "2026-12-12");
    expect(fresh.months).toBe(12);
    expect(fresh.thisMonth).toEqual({ month: "2026-12", share: 10_000, done: 0, left: 10_000 });
    expect(fresh.perMonth).toBe(10_000);

    // Assigning the $100: the month is done and later months still need $100.
    const done = goalProgress(year, at(0, 10_000), "2026-12-12");
    expect(done).toMatchObject({ left: 110_000, perMonth: 10_000 });
    expect(done.thisMonth).toMatchObject({ share: 10_000, done: 10_000, left: 0 });
  });

  it("lowers later months when this month gets more, and keeps them when it gets less", () => {
    const more = goalProgress(year, at(0, 15_000), "2026-12-12");
    expect(more.thisMonth.left).toBe(0);
    expect(more.perMonth).toBe(9_546); // $1,050 ÷ 11, rounded up

    const less = goalProgress(year, at(0, 6_000), "2026-12-12");
    expect(less.thisMonth.left).toBe(4_000);
    expect(less.perMonth).toBe(10_000);
  });

  it("starts each month from what was carried in", () => {
    // Three months on track: $300 carried into March, 9 months left.
    const p = goalProgress(year, at(30_000), "2027-03-02");
    expect(p.thisMonth).toMatchObject({ share: 10_000, left: 10_000 });
    expect(p.perMonth).toBe(10_000);
  });

  it("counts spending this month against the share", () => {
    // $100 assigned, $30 spent: $70 gained, $30 still to assign.
    const p = goalProgress(year, at(0, 7_000), "2026-12-12");
    expect(p.thisMonth).toMatchObject({ done: 7_000, left: 3_000 });
  });

  it("asks for all of it in the goal's month", () => {
    const geico = goalProgress(byDate(35_560, "2026-12-27"), at(0), "2026-12-12");
    expect(geico).toMatchObject({ months: 1, days: 15, perMonth: 0 });
    expect(geico.timeLeft).toEqual({ months: 0, days: 15 });
    expect(geico.thisMonth.left).toBe(35_560);
  });

  it("gives the time left once, as calendar months and days", () => {
    expect(goalProgress(goal, at(20_000), "2026-12-12").timeLeft).toEqual({ months: 3, days: 19 });
    expect(goalProgress(goal, at(20_000), "2026-12-31").timeLeft).toEqual({ months: 3, days: 0 });
    expect(goalProgress(goal, at(20_000), "2027-01-31").timeLeft).toEqual({ months: 2, days: 0 });
    expect(goalProgress(goal, at(20_000), "2027-03-01").timeLeft).toEqual({ months: 0, days: 30 });
  });

  it("counts what is to go, the months and the days to the goal", () => {
    const p = goalProgress(goal, at(20_000), "2026-11-19");
    expect(p).toMatchObject({ status: "open", goal: 120_000, have: 20_000, left: 100_000 });
    expect(p.fraction).toBeCloseTo(1 / 6);
    // November (this month) through March; Nov 19 to Mar 31 is 132 days.
    expect([p.months, p.days]).toEqual([5, 132]);
    // $1,000 over 5 months, rounded up: $200 now and $200 each month after.
    expect([p.thisMonth.left, p.perMonth]).toEqual([20_000, 20_000]);
  });

  it("is met once the envelope money reaches the goal, whatever the date", () => {
    for (const today of ["2026-11-19", "2027-05-01"]) {
      const p = goalProgress(goal, at(130_000), today);
      expect(p).toMatchObject({ status: "met", left: 0, fraction: 1, perMonth: 0 });
      expect(p.thisMonth.left).toBe(0);
    }
  });

  it("is past once the date has gone by unmet, with nothing per period", () => {
    expect(goalProgress(goal, at(50_000), "2027-04-01")).toMatchObject({
      status: "past",
      left: 70_000,
      days: 0,
      perMonth: 0,
    });
  });

  it("asks for all of it on the goal date itself", () => {
    const p = goalProgress(goal, at(100_000), "2027-03-31");
    expect(p).toMatchObject({ status: "open", months: 1, days: 0, perMonth: 0 });
    expect(p.thisMonth.left).toBe(20_000);
  });

  it("counts a short envelope as holding nothing", () => {
    expect(goalProgress(goal, at(0, -500), "2026-11-19")).toMatchObject({
      have: 0,
      left: 120_000,
    });
  });
});

describe("Expected income and the plan (v0.55.0)", () => {
  const data = (over: Partial<BudgetData> = {}): BudgetData => ({
    household: { id: "h", name: "Home", setupStep: "done" },
    incomeRules: [],
    statements: [],
    tags: [],
    goals: [],
    payees: [],
    accounts: [
      {
        id: "chk",
        name: "Checking",
        type: "checking",
        openingBalance: 0,
        openingDate: "2026-01-01",
        onBudget: true,
        closedAt: null,
        importFormat: null,
      },
      {
        id: "visa",
        name: "Visa",
        type: "credit_card",
        openingBalance: 0,
        openingDate: "2026-01-01",
        onBudget: true,
        closedAt: null,
        importFormat: null,
      },
    ],
    groups: [
      { id: "cards", name: "Credit card payments", position: 0 },
      { id: "bills", name: "Bills", position: 1 },
    ],
    envelopes: [
      {
        id: "pay",
        groupId: "cards",
        name: "Visa",
        position: 0,
        cardAccountId: "visa",
        due: null,
      },
      {
        id: "rent",
        groupId: "bills",
        name: "Rent",
        position: 0,
        cardAccountId: null,
        due: null,
      },
      {
        id: "food",
        groupId: "bills",
        name: "Food",
        position: 1,
        cardAccountId: null,
        due: null,
      },
    ],
    monthPlans: [{ month: "2026-11", expectedIncome: 300_000 }],
    envelopeMonths: [
      { envelopeId: "rent", month: "2026-11", assigned: 0, released: 0, planned: 150_000 },
      { envelopeId: "food", month: "2026-11", assigned: 0, released: 0, planned: 50_000 },
      // Left out of the plan: card purchases are planned in their own envelopes.
      { envelopeId: "pay", month: "2026-11", assigned: 0, released: 0, planned: 90_000 },
    ],
    transactions: [],
    ...over,
  });
  const income = (id: string, date: string, amount: number, accountId = "chk"): Transaction => ({
    id,
    accountId,
    date,
    amount,
    payee: "Pay",
    memo: "",
    isTransfer: false,
    isIncome: true,
    onCardDebt: false,
    transferId: null,
    voided: false,
    allocations: [],
    importKey: null,
    reconciled: false,
    tagIds: [],
  });

  it("leaves Expected income − Σ Planned to plan, card payment envelopes left out", () => {
    expect(buildBudgetMonth(data(), "2026-11").plan).toEqual({
      expected: 300_000,
      planned: 200_000,
      left: 100_000,
      over: 0,
    });
  });

  it("shows how far a plan is over, and sets no limit without Expected income", () => {
    expect(monthPlanView(150_000, 200_000)).toEqual({
      expected: 150_000,
      planned: 200_000,
      left: -50_000,
      over: 50_000,
    });
    expect(buildBudgetMonth(data(), "2026-12").plan).toEqual({
      expected: null,
      planned: 0,
      left: null,
      over: 0,
    });
    expect(planLeft(null, 5_000)).toBeNull();
  });

  it("does not carry what is left to plan into the next month", () => {
    const next = data({
      monthPlans: [
        { month: "2026-11", expectedIncome: 300_000 },
        { month: "2026-12", expectedIncome: 10_000 },
      ],
    });
    expect(buildBudgetMonth(next, "2026-12").plan.left).toBe(10_000);
  });

  it("allows raising a Planned only within what is left; lowering always", () => {
    const plan = monthPlanView(300_000, 200_000);
    expect(plannedRaiseAllowed(plan, 50_000, 150_000)).toBe(true);
    expect(plannedRaiseAllowed(plan, 50_000, 150_001)).toBe(false);
    expect(plannedRaiseAllowed(plan, 50_000, 0)).toBe(true);
    const over = monthPlanView(100_000, 200_000);
    expect(plannedRaiseAllowed(over, 50_000, 50_001)).toBe(false);
    expect(plannedRaiseAllowed(over, 50_000, 40_000)).toBe(true);
    expect(plannedRaiseAllowed(over, 0, 999_999, true)).toBe(true);
    expect(plannedRaiseAllowed(monthPlanView(null, 200_000), 0, 999_999)).toBe(true);
  });

  it("changes no other number", () => {
    const without = buildBudgetMonth(data({ monthPlans: [] }), "2026-11");
    const withPlan = buildBudgetMonth(data(), "2026-11");
    expect({ ...withPlan, plan: null }).toEqual({ ...without, plan: null });
  });

  it("suggests last month's Expected, last month's income and a three-month average", () => {
    const suggestions = incomeSuggestions(
      data({
        transactions: [
          income("t1", "2026-11-03", 280_000),
          income("t2", "2026-10-03", 260_000),
          income("t3", "2026-09-03", 250_001),
          income("t4", "2026-08-03", 999_999), // four months back: not counted
          income("t5", "2026-11-09", 50_000, "visa"), // never Income on a card
        ],
      }),
      "2026-12",
      "2026-12",
    );
    expect(suggestions).toEqual({
      lastExpected: 300_000,
      lastActual: 280_000,
      average: 263_334,
      averageMonths: ["2026-09", "2026-10", "2026-11"],
    });
    expect(incomeSuggestions(data(), "2026-06", "2026-12")).toEqual({
      lastExpected: null,
      lastActual: null,
      average: null,
      averageMonths: [],
    });
  });

  it("reads a month's Expected income, null when none is set", () => {
    expect(expectedIncomeFor(data(), "2026-11")).toBe(300_000);
    expect(expectedIncomeFor(data(), "2026-12")).toBeNull();
    expect(
      expectedIncomeFor(data({ monthPlans: [{ month: "2026-12", expectedIncome: 0 }] }), "2026-12"),
    ).toBe(0);
  });

  it("sets, replaces and clears one month's Expected income without touching the rest", () => {
    const before = data();
    const set = withExpectedIncome(before, "2026-12", 120_000);
    expect(set.monthPlans).toEqual([
      { month: "2026-11", expectedIncome: 300_000 },
      { month: "2026-12", expectedIncome: 120_000 },
    ]);
    const replaced = withExpectedIncome(set, "2026-12", 90_000);
    expect(replaced.monthPlans).toHaveLength(2);
    expect(expectedIncomeFor(replaced, "2026-12")).toBe(90_000);
    const cleared = withExpectedIncome(replaced, "2026-11", null);
    expect(cleared.monthPlans).toEqual([{ month: "2026-12", expectedIncome: 90_000 }]);
    // A new budget each time: the one passed in is never changed.
    expect(before.monthPlans).toEqual([{ month: "2026-11", expectedIncome: 300_000 }]);
    expect(cleared.envelopeMonths).toBe(before.envelopeMonths);
  });
});

describe("isToReview and isCardCredit", () => {
  it("an outflow in no envelope waits for review until it is decided", () => {
    expect(isToReview(tx(), false)).toBe(true);
    const line = { envelopeId: "food", amount: -1_000 };
    expect(isToReview(tx({ allocations: [line] }), false)).toBe(false);
    expect(isToReview(tx({ isTransfer: true, transferId: "x" }), false)).toBe(false);
    expect(isToReview(tx({ voided: true }), false)).toBe(false);
  });

  it("an inflow waits until it is marked Income, given an envelope or made a transfer", () => {
    expect(isToReview(tx({ amount: 5_000 }), false)).toBe(true);
    expect(isToReview(tx({ amount: 5_000, isIncome: true }), false)).toBe(false);
    const refund = { envelopeId: "food", amount: 5_000 };
    expect(isToReview(tx({ amount: 5_000, allocations: [refund] }), false)).toBe(false);
  });

  it("on a card only purchases wait; one put on card debt is decided", () => {
    expect(isToReview(tx({ accountId: "visa" }), true)).toBe(true);
    expect(isToReview(tx({ accountId: "visa", onCardDebt: true }), true)).toBe(false);
    expect(isToReview(tx({ accountId: "visa", amount: 2_500 }), true)).toBe(false);
  });

  it("a card credit is any inflow on a card that is not a payment", () => {
    expect(isCardCredit(tx({ accountId: "visa", amount: 2_500 }), true)).toBe(true);
    expect(isCardCredit(tx({ accountId: "visa", amount: 2_500, isTransfer: true }), true)).toBe(
      false,
    );
    expect(isCardCredit(tx({ accountId: "visa" }), true)).toBe(false);
    expect(isCardCredit(tx({ amount: 2_500 }), false)).toBe(false);
  });
});

describe("envelopeInUse", () => {
  const quiet = computeEnvelopeMonth({ month: "2026-11", assigned: 0, released: 0, spent: 0 }, 0);
  const used = { hasRecordThisMonth: false, everUsed: true };

  it("hides an envelope used before that holds nothing and saw nothing this month", () => {
    expect(envelopeInUse(quiet, used)).toBe(false);
  });

  it("shows a stored month, even of $0.00, and a never-used envelope", () => {
    expect(envelopeInUse(quiet, { ...used, hasRecordThisMonth: true })).toBe(true);
    expect(envelopeInUse(quiet, { ...used, everUsed: false })).toBe(true);
  });

  it("always shows an open card's payment envelope", () => {
    expect(envelopeInUse(quiet, { ...used, openCardPayment: true })).toBe(true);
  });

  it("never hides money: Saved, Remaining or spending this month shows it", () => {
    const month = (spent: number, savedBefore: number) =>
      computeEnvelopeMonth({ month: "2026-11", assigned: 0, released: 0, spent }, savedBefore);
    expect(envelopeInUse(month(0, 5_000), used)).toBe(true); // Saved
    expect(envelopeInUse(month(-2_000, 0), used)).toBe(true); // a refund left in Remaining
    expect(envelopeInUse({ ...quiet, spent: 1_000, shortfall: 1_000 }, used)).toBe(true);
  });
});

describe("goalProgress for goals that come back", () => {
  /** An envelope in December 2026: Saved carried in, assigned and spent. */
  const month = (carried: number, assigned: number, spent = 0, released = 0) =>
    computeEnvelopeMonth({ month: "2026-12", assigned, released, spent }, carried);
  const TODAY = "2026-12-12";

  describe("set aside monthly", () => {
    const goal: GoalDetails = { kind: "set_aside", amount: 20_000 };
    it("asks for the same amount whatever was left over, spent or released", () => {
      const p = goalProgress(goal, month(90_000, 12_000, 5_000, 1_000), TODAY);
      expect(p).toMatchObject({ status: "open", have: 12_000, left: 8_000, due: null });
      expect(p.thisMonth).toMatchObject({ share: 20_000, done: 12_000, left: 8_000 });
      expect(p.fraction).toBeCloseTo(0.6);
    });
    it("is done once assigned, and asks again for money moved out", () => {
      expect(goalProgress(goal, month(0, 25_000), TODAY).thisMonth.left).toBe(0);
      expect(goalProgress(goal, month(50_000, -3_000), TODAY).thisMonth.left).toBe(20_000);
    });
  });

  describe("refill monthly", () => {
    const goal: GoalDetails = { kind: "refill", amount: 60_000 };
    it("counts what was left over, and spending does not make it ask again", () => {
      const before = goalProgress(goal, month(8_000, 0), TODAY);
      expect(before.thisMonth).toMatchObject({ share: 52_000, left: 52_000 });
      const part = goalProgress(goal, month(8_000, 40_000), TODAY);
      expect(part).toMatchObject({ have: 48_000, carried: 8_000, left: 12_000 });
      const spent = goalProgress(goal, month(8_000, 52_000, 40_000), TODAY);
      expect(spent).toMatchObject({ have: 60_000, left: 0, fraction: 1 });
    });
    it("asks for nothing when more is left over, until some is moved out", () => {
      expect(goalProgress(goal, month(80_000, 0), TODAY).thisMonth.left).toBe(0);
      expect(goalProgress(goal, month(80_000, -30_000), TODAY).thisMonth.left).toBe(10_000);
    });
    it("is not changed by releasing Saved or moving money into it", () => {
      for (const released of [5_000, -5_000]) {
        const p = goalProgress(goal, month(8_000, 40_000, 0, released), TODAY);
        expect(p.thisMonth.left).toBe(12_000);
      }
    });
  });

  describe("by a date, repeating", () => {
    const yearly = byDate(60_000, "2027-03-03", 12);
    it("spreads the bill over the months to it", () => {
      const p = goalProgress(yearly, month(5_000, 10_000), TODAY);
      expect(p).toMatchObject({ due: "2027-03-03", months: 4, left: 45_000, perMonth: 13_750 });
      expect(p.thisMonth).toMatchObject({ share: 13_750, left: 3_750 });
    });
    it("does not ask again once the bill is paid in its month, or after its day", () => {
      for (const today of ["2027-03-02", "2027-03-20"]) {
        const ready = goalProgress(yearly, month(50_000, 10_000), today);
        expect(ready).toMatchObject({ status: "open", left: 0, have: 60_000 });
        const paid = goalProgress(yearly, month(50_000, 10_000, 60_000), today);
        expect(paid).toMatchObject({ status: "open", left: 0, have: 0 });
        expect(paid.thisMonth.left).toBe(0);
      }
    });
    it("starts on the next bill the month after, from what is really there", () => {
      const p = goalProgress(yearly, month(0, 0), "2027-04-01");
      expect(p).toMatchObject({ due: "2028-03-03", months: 12 });
      expect(p.thisMonth.share).toBe(5_000);
      // Not paid yet: the money counts until it goes, then the next month asks.
      expect(goalProgress(yearly, month(60_000, 0, 60_000), "2027-04-05").thisMonth.left).toBe(0);
    });
  });

  it("says what each goal still asks for this month, by envelope", () => {
    const data = {
      envelopes: [{ id: "food" }, { id: "fund" }, { id: "old" }],
      accounts: [],
      transactions: [],
      envelopeMonths: [
        { envelopeId: "food", month: "2026-12", assigned: 40_000, released: 0, planned: 0 },
      ],
      goals: [
        { id: "1", envelopeId: "food", kind: "refill", amount: 60_000, archivedAt: null },
        { id: "2", envelopeId: "fund", kind: "set_aside", amount: 20_000, archivedAt: null },
        { id: "3", envelopeId: "old", kind: "set_aside", amount: 1, archivedAt: "2026-11-01" },
      ],
    } as unknown as BudgetData;
    expect([...goalsLeftToAssign(data, TODAY)]).toEqual([
      ["food", 20_000],
      ["fund", 20_000],
    ]);
  });
});
