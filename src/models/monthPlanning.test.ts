import { describe, expect, it } from "vitest";
import {
  envelopeAsOf,
  envelopeHistories,
  finishedMonthsBefore,
  goalProgress,
  incomeSuggestions,
  planningFigures,
} from "./budgetMath";
import {
  clearPlanDrafts,
  draftTotals,
  fillDraft,
  hasGoalsToPlan,
  incomeOptions,
  lastPlannedMonth,
  loadPlanClosed,
  loadPlanDraft,
  monthToPlan,
  opensByItself,
  planClosedKey,
  planDraftKey,
  plannedByOthers,
  plannedNotice,
  plannedToSave,
  savePlanClosed,
  savePlanDraft,
  startDraft,
  stepReady,
  withAmount,
  withSelected,
} from "./monthPlanning";
import type { BudgetData, Envelope, EnvelopeGoal, GoalDetails, Transaction } from "./types";

const TODAY = "2026-12-29";

const envelope = (id: string, groupId: string, cardAccountId: string | null = null): Envelope => ({
  id,
  groupId,
  name: id,
  position: 0,
  cardAccountId,
  due: null,
});

let nextId = 0;
const tx = (date: string, amount: number, envelopeId?: string): Transaction => ({
  id: `t${nextId++}`,
  accountId: "checking",
  date,
  amount,
  payee: "",
  memo: "",
  isTransfer: false,
  isIncome: envelopeId === undefined,
  onCardDebt: false,
  transferId: null,
  voided: false,
  allocations: envelopeId ? [{ envelopeId, amount }] : [],
  importKey: null,
  reconciled: false,
  tagIds: [],
});

const stored = (envelopeId: string, month: string, planned = 0, assigned = 0, released = 0) => ({
  envelopeId,
  month,
  planned,
  assigned,
  released,
});

const goal = (envelopeId: string, amount: number, date: string): EnvelopeGoal => ({
  kind: "by_date",
  repeatMonths: null,
  id: `goal-${envelopeId}`,
  envelopeId,
  amount,
  date,
  archivedAt: null,
});

/** Used since September; December is planned and still going on. */
function household(partial: Partial<BudgetData> = {}): BudgetData {
  return {
    household: { id: "h", name: "Home", setupStep: "done" },
    incomeRules: [],
    tags: [],
    goals: [],
    payees: [],
    accounts: [
      {
        id: "checking",
        name: "Checking",
        type: "checking",
        openingBalance: 1_000_000,
        openingDate: "2026-09-01",
        onBudget: true,
        closedAt: null,
        importFormat: null,
      },
    ],
    groups: [
      { id: "bills", name: "Bills", position: 0 },
      { id: "cards", name: "Credit card payments", position: 1 },
    ],
    envelopes: [
      { ...envelope("rent", "bills"), position: 0 },
      { ...envelope("car", "bills"), position: 1 },
      { ...envelope("trip", "bills"), position: 2 },
      envelope("visa-pay", "cards", "visa"),
    ],
    envelopeMonths: [
      stored("rent", "2026-09", 100_000, 100_000),
      stored("rent", "2026-12", 100_000, 100_000),
      stored("car", "2026-10", 0, 60_000),
      // $540.00 bill in December: $90.00 new money, $450.00 from Saved.
      stored("car", "2026-12", 9_000, 9_000, 45_000),
    ],
    transactions: [
      tx("2026-09-02", -100_000, "rent"),
      tx("2026-12-02", -100_000, "rent"),
      tx("2026-12-10", -54_000, "car"),
    ],
    monthPlans: [],
    statements: [],
    ...partial,
  } as BudgetData;
}

const figures = (data: BudgetData, month = "2027-01", today = TODAY) =>
  planningFigures(data, month, today);

describe("the figures beside each envelope", () => {
  it("shows a month still going on as so far, and leaves it out of the average", () => {
    const { last, averageMonths, envelopes } = figures(household());
    expect(last).toEqual({ month: "2026-12", soFar: true });
    expect(averageMonths).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(envelopes.get("rent")).toMatchObject({
      last: { spent: 100_000, fromSaved: 0 },
      average: { spent: 33_333, fromSaved: 0 },
    });
    expect(envelopes.has("visa-pay")).toBe(false);
  });

  it("uses the month before when planning today's month, now over", () => {
    const { last, averageMonths } = figures(household(), "2027-01", "2027-01-03");
    expect(last).toEqual({ month: "2026-12", soFar: false });
    expect(averageMonths).toEqual(["2026-10", "2026-11", "2026-12"]);
  });

  it("uses today's month when the month before has not begun", () => {
    const { last, averageMonths } = figures(household(), "2027-02");
    expect(last).toEqual({ month: "2026-12", soFar: true });
    expect(averageMonths).toEqual(["2026-09", "2026-10", "2026-11"]);
  });

  it("averages fewer months in a newer budget, and none in a brand-new one", () => {
    const newer = household({
      envelopeMonths: [stored("rent", "2026-11", 100_000)],
      transactions: [tx("2026-11-02", -80_000, "rent"), tx("2026-12-02", -100_000, "rent")],
    });
    expect(figures(newer).averageMonths).toEqual(["2026-11"]);
    expect(figures(newer).envelopes.get("rent")?.average?.spent).toBe(80_000);
    const brandNew = household({ envelopeMonths: [], transactions: [] });
    expect(figures(brandNew).averageMonths).toEqual([]);
    expect(figures(brandNew).envelopes.get("rent")?.average).toBeNull();
    expect(finishedMonthsBefore(brandNew, "2027-01", "2026-12")).toEqual([]);
  });

  it("splits off what Saved paid, and nothing in a month that moved money into Saved", () => {
    expect(figures(household()).envelopes.get("car")?.last).toEqual({
      spent: 54_000,
      fromSaved: 45_000,
    });
    const movedIn = household({
      envelopeMonths: [stored("rent", "2026-12", 0, 150_000, -20_000)],
      transactions: [tx("2026-12-02", -100_000, "rent")],
    });
    expect(figures(movedIn).envelopes.get("rent")?.last.fromSaved).toBe(0);
    // More released than spent: only what was spent came from Saved.
    const more = household({
      envelopeMonths: [stored("car", "2026-11", 0, 50_000), stored("car", "2026-12", 0, 0, 50_000)],
      transactions: [tx("2026-12-02", -30_000, "car")],
    });
    expect(figures(more).envelopes.get("car")?.last).toEqual({ spent: 30_000, fromSaved: 30_000 });
  });

  it("takes refunds off, never below $0.00", () => {
    const refunds = household({
      transactions: [
        tx("2026-12-02", -10_000, "rent"),
        tx("2026-12-03", 4_000, "rent"),
        tx("2026-12-03", 4_000, "car"),
      ],
    });
    expect(figures(refunds).envelopes.get("rent")?.last.spent).toBe(6_000);
    expect(figures(refunds).envelopes.get("car")?.last.spent).toBe(0);
  });
});

describe("what a goal needs", () => {
  const withGoal = (date: string, months: BudgetData["envelopeMonths"], amount = 50_000) =>
    household({ goals: [goal("trip", amount, date)], envelopeMonths: months, transactions: [] });
  const trip = (data: BudgetData, month?: string, today?: string) =>
    figures(data, month, today).envelopes.get("trip")?.goal;

  it("spreads what is missing over the months through the goal's, rounded up", () => {
    const data = withGoal("2027-05-15", [stored("trip", "2026-11", 0, 20_000)]);
    expect(trip(data)).toEqual({
      goal: data.goals[0],
      due: "2027-05-15",
      reached: false,
      perMonth: 6_000,
    });
    expect(trip(withGoal("2027-03-31", []))?.perMonth).toBe(16_667);
  });

  it("asks for all of it in the goal's own month", () => {
    expect(trip(withGoal("2027-01-31", []))?.perMonth).toBe(50_000);
  });

  it("counts what unfinished months plan but have not assigned", () => {
    // December: $100.00 planned, $40.00 of it assigned. January: $60.00 planned.
    const data = withGoal("2027-02-28", [
      stored("trip", "2026-12", 10_000, 4_000),
      stored("trip", "2027-01", 6_000),
    ]);
    expect(trip(data, "2027-02")?.perMonth).toBe(34_000);
    // A finished month's plan no longer counts.
    const past = withGoal("2027-01-31", [stored("trip", "2026-11", 10_000)]);
    expect(trip(past)?.perMonth).toBe(50_000);
  });

  it("is the envelope sheet's share in today's month, whatever is assigned already", () => {
    const data = withGoal("2027-03-31", [
      stored("trip", "2026-11", 0, 12_345),
      stored("trip", "2026-12", 0, 7_000),
    ]);
    const now = envelopeAsOf(envelopeHistories(data).get("trip")!, "2026-12");
    const { share } = goalProgress(data.goals[0]!, now, TODAY).thisMonth;
    expect(trip(data, "2026-12")?.perMonth).toBe(share);
    expect(share).toBeGreaterThan(0);
  });

  it("says a goal is reached, and leaves out one dated before the month or past", () => {
    const reached = withGoal("2027-05-15", [stored("trip", "2026-11", 0, 50_000)]);
    expect(trip(reached)).toMatchObject({ reached: true, perMonth: 0 });
    expect(trip(withGoal("2026-12-31", []))).toBeNull();
    expect(trip(withGoal("2026-12-10", []), "2026-12")).toBeNull();
  });

  it("needs nothing more once the plans before it are enough", () => {
    const data = withGoal("2027-01-31", [stored("trip", "2026-12", 50_000)]);
    expect(trip(data)).toMatchObject({ reached: false, perMonth: 0 });
  });
});

describe("what a goal that comes back needs", () => {
  const withGoal = (details: GoalDetails, months: BudgetData["envelopeMonths"] = []) =>
    household({
      goals: [{ ...details, id: "g", envelopeId: "trip", archivedAt: null }],
      envelopeMonths: months,
      transactions: [],
    });
  const trip = (data: BudgetData, month?: string) =>
    figures(data, month).envelopes.get("trip")?.goal;
  const yearly = (date: string): GoalDetails => ({
    kind: "by_date",
    amount: 60_000,
    date,
    repeatMonths: 12,
  });

  it("is always the amount to set aside", () => {
    const data = withGoal({ kind: "set_aside", amount: 20_000 }, [
      stored("trip", "2026-11", 0, 90_000),
    ]);
    expect(trip(data)).toMatchObject({ due: null, reached: false, perMonth: 20_000 });
  });

  it("refills from Saved only, as what Remains may still be spent", () => {
    // $80.00 carried into December, $10.00 of it released, $500.00 assigned.
    const data = withGoal({ kind: "refill", amount: 60_000 }, [
      stored("trip", "2026-11", 0, 8_000),
      stored("trip", "2026-12", 50_000, 50_000, 1_000),
    ]);
    expect(trip(data)?.perMonth).toBe(53_000);
    // In today's month it is the sheet's share: what was carried in.
    expect(trip(data, "2026-12")?.perMonth).toBe(52_000);
    const full = withGoal({ kind: "refill", amount: 5_000 }, [stored("trip", "2026-11", 0, 8_000)]);
    expect(trip(full)).toMatchObject({ reached: false, perMonth: 0 });
  });

  it("works toward the first bill from the planned month on", () => {
    const data = withGoal(yearly("2027-03-03"), [stored("trip", "2026-12", 10_000, 15_000)]);
    expect(trip(data)).toMatchObject({ due: "2027-03-03", perMonth: 15_000 });
    expect(trip(withGoal(yearly("2026-03-03")))?.due).toBe("2027-03-03");
  });

  it("counts a bill due before the planned month as paid", () => {
    // $610.00 held for a $600.00 bill on December 28: $10.00 is left for the next.
    const data = withGoal(yearly("2026-12-28"), [stored("trip", "2026-11", 0, 61_000)]);
    expect(trip(data)).toMatchObject({ due: "2027-12-28", perMonth: Math.ceil(59_000 / 12) });
    // January's own plan then counts toward the next bill too.
    const later = withGoal(yearly("2026-12-28"), [
      stored("trip", "2026-11", 0, 60_000),
      stored("trip", "2027-01", 5_000),
    ]);
    expect(trip(later, "2027-02")?.perMonth).toBe(5_000);
  });

  it("fills in only the envelopes with a goal, keeping what was typed for the others", () => {
    const data = household({
      goals: [{ kind: "set_aside", amount: 7_500, id: "g", envelopeId: "trip", archivedAt: null }],
    });
    const plan = monthToPlan(data, "2027-01", TODAY);
    expect(hasGoalsToPlan(plan)).toBe(true);
    expect(hasGoalsToPlan(monthToPlan(household(), "2027-01", TODAY))).toBe(false);
    const typed = withAmount(startDraft(plan), "rent", "1234.00");
    expect(fillDraft(typed, plan, "goals")).toMatchObject({
      amounts: { rent: "1234.00", car: "90.00", trip: "75.00" },
      filledFrom: "goals",
      typed: true,
    });
  });
});

describe("the income suggestions", () => {
  it("averages finished months only, and names them", () => {
    const data = household({
      transactions: [
        tx("2026-10-01", 200_000),
        tx("2026-11-01", 300_000),
        tx("2026-12-01", 100_000),
      ],
      envelopeMonths: [],
    });
    const suggested = incomeSuggestions(data, "2027-01", "2026-12");
    expect(suggested).toMatchObject({ average: 250_000, averageMonths: ["2026-10", "2026-11"] });
    expect(incomeOptions(suggested, "December 2026")).toEqual([
      { label: "December 2026’s income", amount: 100_000 },
      { label: "Average, Oct–Nov", amount: 250_000 },
    ]);
  });
});

describe("the draft", () => {
  const plan = (data = household(), month = "2027-01") => monthToPlan(data, month, TODAY);

  it("starts with the last planned month's envelopes and amounts, and those with a goal", () => {
    const start = startDraft(plan());
    expect(plan().lastPlannedMonth).toBe("2026-12");
    expect(start).toMatchObject({
      step: 0,
      income: "",
      selected: ["rent", "car"],
      amounts: { rent: "1000.00", car: "90.00", trip: "" },
      filledFrom: "plan",
      typed: false,
    });
    const saving = household({ goals: [goal("trip", 50_000, "2027-05-15")] });
    expect(startDraft(plan(saving)).selected).toContain("trip");
  });

  it("goes back past a month with no plan, and selects everything for a first plan", () => {
    expect(lastPlannedMonth(household(), "2026-12")).toBe("2026-09");
    const none = household({ envelopeMonths: [], transactions: [] });
    expect(plan(none).lastPlannedMonth).toBeNull();
    expect(startDraft(plan(none))).toMatchObject({
      selected: ["rent", "car", "trip"],
      filledFrom: "blank",
    });
  });

  it("selects an envelope only spent from in the last planned month", () => {
    const data = household();
    data.transactions.push(tx("2026-12-20", -500, "trip"));
    expect(startDraft(plan(data)).selected).toContain("trip");
  });

  it("starts from what the month already has", () => {
    const data = household({ monthPlans: [{ month: "2027-01", expectedIncome: 250_000 }] });
    data.envelopeMonths.push(stored("trip", "2027-01", 7_500));
    expect(startDraft(plan(data))).toMatchObject({
      income: "2500.00",
      selected: ["rent", "car", "trip"],
      amounts: { trip: "75.00" },
      typed: true,
    });
  });

  it("fills in spending and the average without the part from Saved", () => {
    const start = withAmount(startDraft(plan()), "rent", "1.00");
    expect(start.typed).toBe(true);
    const spent = fillDraft(start, plan(), "spent");
    expect(spent).toMatchObject({ amounts: { rent: "1000.00", car: "90.00" }, typed: false });
    expect(fillDraft(start, plan(), "average").amounts).toEqual({
      rent: "333.33",
      car: "",
      trip: "",
    });
    expect(fillDraft(start, plan(), "blank").amounts).toEqual({ rent: "", car: "", trip: "" });
  });

  it("lets each step go on only when it is done", () => {
    const at = (step: number, change: Partial<ReturnType<typeof startDraft>> = {}) =>
      stepReady({ ...startDraft(plan()), step, ...change }, plan());
    expect(at(0)).toBe(true); // no Expected income: no limit
    expect(at(0, { income: "1,2,x" })).toBe(false);
    expect(at(1)).toBe(true);
    expect(at(1, { selected: ["gone"] })).toBe(false);
    expect(at(2)).toBe(true);
    expect(at(2, { income: "1090.00" })).toBe(true);
    expect(at(2, { income: "2000.00" })).toBe(true); // money may be left to plan
    expect(at(2, { income: "1089.99" })).toBe(false);
    expect(at(2, { amounts: {} })).toBe(false);
    expect(at(2, { amounts: { rent: "5", car: "-1" } })).toBe(false);
  });

  it("saves every chosen envelope, and clears one left out that had a Planned", () => {
    const data = household();
    data.envelopeMonths.push(stored("trip", "2027-01", 7_500));
    let draft = withSelected(startDraft(plan(data)), "trip", false);
    draft = withAmount(draft, "car", "");
    expect(plannedToSave(draft, plan(data))).toEqual([
      { envelopeId: "rent", planned: 100_000 },
      { envelopeId: "car", planned: 0 },
      { envelopeId: "trip", planned: 0 },
    ]);
    expect(draftTotals(draft, plan(data)).planned).toBe(100_000);
    expect(plannedNotice(draft, plan(data))).toBe("January planned: $1,000.00 in 2 envelopes");
  });

  it("notices another person's plan, but not its own save tried again", () => {
    const opened = household();
    const draft = { ...startDraft(plan()), income: "2000.00" };
    const later = (planned: number, expectedIncome: number) => ({
      ...opened,
      envelopeMonths: [...opened.envelopeMonths, stored("rent", "2027-01", planned)],
      monthPlans: [{ month: "2027-01", expectedIncome }],
    });
    const byOthers = (fresh: BudgetData) =>
      plannedByOthers(opened, fresh, "2027-01", draft, plan());
    expect(byOthers(opened)).toBe(false);
    expect(byOthers(later(100_000, 200_000))).toBe(false);
    expect(byOthers(later(90_000, 200_000))).toBe(true);
    expect(byOthers(later(100_000, 150_000))).toBe(true);
  });
});

describe("opening by itself", () => {
  it("opens for this month or later with no plan, once an earlier month had one", () => {
    const data = household();
    expect(opensByItself(data, "2027-01", "2026-12")).toBe(true);
    expect(opensByItself(data, "2026-12", "2026-12")).toBe(false); // has a plan
    expect(opensByItself(data, "2026-11", "2026-12")).toBe(false); // over
    expect(opensByItself(household({ envelopeMonths: [] }), "2027-01", "2026-12")).toBe(false);
  });
});

describe("what is kept on the device", () => {
  class FakeStorage {
    values = new Map<string, string>();
    get length() {
      return this.values.size;
    }
    key = (index: number) => [...this.values.keys()][index] ?? null;
    getItem = (key: string) => this.values.get(key) ?? null;
    setItem = (key: string, value: string) => void this.values.set(key, value);
    removeItem = (key: string) => void this.values.delete(key);
  }

  it("keeps a draft until it is saved or signed out", () => {
    const storage = new FakeStorage();
    const key = planDraftKey("u", "h", "2027-01");
    const draft = { ...startDraft(monthToPlan(household(), "2027-01", TODAY)), step: 2 };
    expect(loadPlanDraft(storage, key)).toBeNull();
    savePlanDraft(storage, key, draft);
    expect(loadPlanDraft(storage, key)).toEqual(draft);
    savePlanDraft(storage, key, null);
    expect(loadPlanDraft(storage, key)).toBeNull();

    savePlanDraft(storage, key, draft);
    savePlanDraft(storage, planDraftKey("u", "h", "2027-02"), draft);
    storage.setItem("em.other", "1");
    clearPlanDrafts(storage);
    expect([...storage.values.keys()]).toEqual(["em.other"]);
  });

  it("ignores a draft it cannot read, and storage that is blocked", () => {
    const storage = new FakeStorage();
    for (const bad of ["{", "null", '{"step":9}', '{"step":1,"income":"","selected":[1]}']) {
      storage.setItem("k", bad);
      expect(loadPlanDraft(storage, "k")).toBeNull();
    }
    expect(loadPlanDraft(null, "k")).toBeNull();
    clearPlanDrafts(null);
  });

  it("remembers the months closed, dropping past ones", () => {
    const storage = new FakeStorage();
    const key = planClosedKey("u", "h");
    savePlanClosed(storage, key, "2026-12", "2026-12");
    savePlanClosed(storage, key, "2027-01", "2027-01");
    expect(loadPlanClosed(storage, key)).toEqual(["2027-01"]);
    expect(loadPlanClosed(null, key)).toEqual([]);
  });
});
