import { describe, expect, it } from "vitest";
import {
  activeGoal,
  checkGoalDetails,
  checkGoalEnvelope,
  goalColumns,
  goalDateAfter,
  goalDateFor,
  goalFrom,
  goalFromDue,
} from "./goals";
import type { GoalDetails, GoalRepeat } from "./types";

const byDate = (
  amount: number,
  date: string,
  repeatMonths: GoalRepeat | null = null,
): GoalDetails => ({ kind: "by_date", amount, date, repeatMonths });

describe("activeGoal", () => {
  it("finds the envelope's goal that is not archived", () => {
    const goals = [
      {
        id: "old",
        envelopeId: "e",
        amount: 1,
        kind: "by_date" as const,
        repeatMonths: null,
        date: "2026-01-31",
        archivedAt: "2026-02-01",
      },
      {
        id: "new",
        envelopeId: "e",
        amount: 2,
        kind: "by_date" as const,
        repeatMonths: null,
        date: "2027-01-31",
        archivedAt: null,
      },
      {
        id: "other",
        envelopeId: "f",
        amount: 3,
        kind: "by_date" as const,
        repeatMonths: null,
        date: "2027-01-31",
        archivedAt: null,
      },
    ];
    expect(activeGoal(goals, "e")?.id).toBe("new");
    expect(activeGoal(goals.slice(0, 1), "e")).toBeNull();
  });
});

describe("checkGoalDetails", () => {
  it("needs an amount above zero and a date from today on", () => {
    expect(checkGoalDetails(byDate(500, "2026-11-19"), "2026-11-19")).toEqual(
      byDate(500, "2026-11-19"),
    );
    expect(() => checkGoalDetails(byDate(0, "2027-01-01"))).toThrow("above $0.00");
    expect(() => checkGoalDetails(byDate(1.5, "2027-01-01"))).toThrow("above $0.00");
    expect(() => checkGoalDetails(byDate(500, ""))).toThrow("Pick the date");
    expect(() => checkGoalDetails(byDate(500, "2026-11-18"), "2026-11-19")).toThrow(
      "from today on",
    );
    // Without today (the stores), any date: goals pass their dates in time.
    expect(() => checkGoalDetails(byDate(500, "2020-01-01"))).not.toThrow();
  });
});

describe("goals that come back", () => {
  it("lets a repeating goal keep any date of this month, and no earlier one", () => {
    const today = "2027-03-10";
    expect(() => checkGoalDetails(byDate(500, "2027-03-03", 12), today)).not.toThrow();
    expect(() => checkGoalDetails(byDate(500, "2027-02-28", 12), today)).toThrow(
      "from this month on",
    );
    expect(() => checkGoalDetails(byDate(500, "2027-03-03", 5 as GoalRepeat))).toThrow(
      "every 2, 3, 4 or 6",
    );
  });

  it("keeps only an amount for a monthly goal", () => {
    const typed = { ...byDate(500, "2027-03-03"), kind: "refill" } as GoalDetails;
    expect(checkGoalDetails(typed)).toEqual({ kind: "refill", amount: 500 });
  });

  it("finds the date a month works toward", () => {
    const yearly = { date: "2027-03-03", repeatMonths: 12 as const };
    expect(goalDateFor(yearly, "2026-12")).toBe("2027-03-03");
    expect(goalDateFor(yearly, "2027-03")).toBe("2027-03-03");
    expect(goalDateFor(yearly, "2027-04")).toBe("2028-03-03");
    expect(goalDateAfter(yearly, "2028-03-03")).toBe("2029-03-03");
    expect(goalDateFor({ date: "2027-03-03", repeatMonths: null }, "2027-04")).toBe("2027-03-03");
    // A short month uses its last day, and later months go back to the 31st.
    const ends = { date: "2026-12-31", repeatMonths: 2 as const };
    expect(goalDateFor(ends, "2027-01")).toBe("2027-02-28");
    expect(goalDateFor(ends, "2027-07")).toBe("2027-08-31");
  });

  it("starts from a due date that comes every few months or every year", () => {
    const today = "2027-01-10";
    expect(goalFromDue({ repeat: "year", on: "2000-03-03" }, today)).toEqual({
      date: "2027-03-03",
      repeatMonths: 12,
    });
    expect(goalFromDue({ repeat: "months", every: 3, day: 5, start: "2027-01" }, today)).toEqual({
      date: "2027-04-05",
      repeatMonths: 3,
    });
    expect(goalFromDue({ repeat: "month", day: 5 }, today)).toBeNull();
    expect(goalFromDue(null, today)).toBeNull();
  });

  it("reads back what it stores, and goals from before there were kinds", () => {
    const goals: GoalDetails[] = [
      byDate(500, "2027-03-03"),
      byDate(500, "2027-03-03", 6),
      { kind: "set_aside", amount: 500 },
      { kind: "refill", amount: 500 },
    ];
    for (const goal of goals) expect(goalFrom(goalColumns(goal))).toEqual(goal);
    expect(goalFrom({ amount: 500, goal_date: "2027-03-03" })).toEqual(byDate(500, "2027-03-03"));
    const refuse = (c: Parameters<typeof goalFrom>[0]) => expect(() => goalFrom(c)).toThrow();
    refuse({ kind: "refill", amount: 500, goal_date: "2027-03-03" });
    refuse({ kind: "set_aside", amount: 500, goal_date: null, repeat_months: 2 });
    refuse({ kind: "by_date", amount: 500, goal_date: null });
    refuse({ kind: "weekly", amount: 500, goal_date: null });
  });
});

describe("checkGoalEnvelope", () => {
  const envelopes = [
    { id: "e", groupId: "g", name: "Trip", position: 0, cardAccountId: null, due: null },
    {
      id: "p",
      groupId: "c",
      name: "Visa payment",
      position: 0,
      cardAccountId: "visa",
      due: null,
    },
  ];
  it("refuses a card's payment envelope or a missing one", () => {
    expect(() => checkGoalEnvelope(envelopes, "e")).not.toThrow();
    expect(() => checkGoalEnvelope(envelopes, "p")).toThrow("cannot have a goal");
    expect(() => checkGoalEnvelope(envelopes, "x")).toThrow("not found");
  });
});
