import { describe, expect, it } from "vitest";
import {
  checkDueRule,
  DUE_DAY_CHOICES,
  dueColumns,
  dueDayIn,
  dueDaysIn,
  dueLabel,
  dueRuleFrom,
  dueSummary,
  monthWeeks,
  nextWeekday,
  ordinalDay,
  sameDue,
  startRule,
  upcomingDue,
  weekdayIndex,
  withDue,
  type DueRule,
} from "./dueDates";
import type { BudgetData } from "./types";

const monthly = (day: number): DueRule => ({ repeat: "month", day });

describe("ordinalDay", () => {
  it("adds st, nd, rd and th, with th for the teens", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 30, 31].map(ordinalDay)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "23rd",
      "30th",
      "31st",
    ]);
  });
});

describe("checkDueRule", () => {
  it("takes none and every kind that makes sense", () => {
    expect(checkDueRule(null)).toBeNull();
    const rules: DueRule[] = [
      monthly(31),
      { repeat: "months", every: 6, day: 1, start: "2027-01" },
      { repeat: "week", every: 2, on: "2026-12-14" },
      { repeat: "twice_month", day: 1, day2: 31 },
      { repeat: "year", on: "2000-02-29" },
      { repeat: "once", on: "2027-03-03" },
    ];
    for (const rule of rules) expect(checkDueRule(rule)).toBe(rule);
  });

  it("refuses days, periods and dates that don't exist", () => {
    expect(() => checkDueRule(monthly(0))).toThrow("from 1 to 31");
    expect(() => checkDueRule(monthly(32))).toThrow("from 1 to 31");
    expect(() =>
      checkDueRule({ repeat: "months", every: 12 as 2, day: 1, start: "2027-01" }),
    ).toThrow("2, 3, 4 or 6");
    expect(() => checkDueRule({ repeat: "months", every: 2, day: 1, start: "2027-13" })).toThrow(
      "next due",
    );
    expect(() => checkDueRule({ repeat: "week", every: 3 as 1, on: "2026-12-14" })).toThrow(
      "2 weeks",
    );
    expect(() => checkDueRule({ repeat: "twice_month", day: 20, day2: 5 })).toThrow("after");
    expect(() => checkDueRule({ repeat: "year", on: "2001-02-29" })).toThrow("date it is due");
    expect(() => checkDueRule({ repeat: "once", on: "tomorrow" })).toThrow("date it is due");
  });
});

describe("dueColumns and dueRuleFrom", () => {
  it("keeps a monthly day as due_day alone, as before v0.69.0", () => {
    expect(dueColumns(monthly(15))).toEqual({
      due_repeat: null,
      due_every: null,
      due_day: 15,
      due_day2: null,
      due_on: null,
    });
    expect(dueRuleFrom({ due_day: 15 })).toEqual(monthly(15));
    expect(dueRuleFrom({})).toBeNull();
    expect(dueColumns(null)).toEqual(dueColumns(dueRuleFrom({})));
  });

  it("round-trips every kind", () => {
    const rules: DueRule[] = [
      { repeat: "months", every: 3, day: 31, start: "2027-02" },
      { repeat: "week", every: 1, on: "2026-12-18" },
      { repeat: "twice_month", day: 1, day2: 15 },
      { repeat: "year", on: "2000-03-03" },
      { repeat: "once", on: "2027-03-03" },
    ];
    for (const rule of rules) expect(dueRuleFrom(dueColumns(rule))).toEqual(rule);
    expect(dueColumns(rules[0]!).due_on).toBe("2027-02-01");
  });

  it("refuses columns that don't fit together", () => {
    expect(() => dueRuleFrom({ due_day: 5, due_on: "2027-01-01" })).toThrow("fit together");
    expect(() => dueRuleFrom({ due_repeat: "week", due_every: 1 })).toThrow("fit together");
    expect(() => dueRuleFrom({ due_repeat: "fortnight", due_on: "2027-01-01" })).toThrow(
      "fit together",
    );
    expect(() =>
      dueRuleFrom({ due_repeat: "months", due_every: 2, due_day: 5, due_on: "2027-01-15" }),
    ).toThrow("fit together");
    expect(() => dueRuleFrom({ due_repeat: "twice_month", due_day: 9, due_day2: 3 })).toThrow(
      "after",
    );
  });
});

describe("dueDayIn", () => {
  it("falls on the last day of a shorter month", () => {
    expect(dueDayIn(31, "2026-11")).toBe(30);
    expect(dueDayIn(31, "2026-02")).toBe(28);
    expect(dueDayIn(30, "2028-02")).toBe(29);
    expect(dueDayIn(31, "2026-12")).toBe(31);
    expect(dueDayIn(15, "2026-02")).toBe(15);
  });
});

describe("dueDaysIn", () => {
  it("monthly: the day, or the month's last", () => {
    expect(dueDaysIn(monthly(31), "2026-11")).toEqual([30]);
  });

  it("every few months: only in months a whole number of periods from the start", () => {
    const rule: DueRule = { repeat: "months", every: 2, day: 15, start: "2027-01" };
    expect(dueDaysIn(rule, "2027-01")).toEqual([15]);
    expect(dueDaysIn(rule, "2027-02")).toEqual([]);
    expect(dueDaysIn(rule, "2027-03")).toEqual([15]);
    // Before the start month too.
    expect(dueDaysIn(rule, "2026-11")).toEqual([15]);
    expect(dueDaysIn(rule, "2026-12")).toEqual([]);
    const quarterly: DueRule = { repeat: "months", every: 3, day: 31, start: "2027-02" };
    expect(dueDaysIn(quarterly, "2027-02")).toEqual([28]);
    expect(dueDaysIn(quarterly, "2027-05")).toEqual([31]);
    expect(dueDaysIn(quarterly, "2027-04")).toEqual([]);
  });

  it("weekly: every matching weekday; every 2 weeks: every other one", () => {
    // December 2026: Fridays are the 4th, 11th, 18th and 25th.
    expect(dueDaysIn({ repeat: "week", every: 1, on: "2026-12-18" }, "2026-12")).toEqual([
      4, 11, 18, 25,
    ]);
    // A date long before or after the month sets the weekday just the same.
    expect(dueDaysIn({ repeat: "week", every: 1, on: "2020-01-03" }, "2026-12")).toEqual([
      4, 11, 18, 25,
    ]);
    // Mondays: 7th, 14th, 21st, 28th; every 2 weeks from the 14th.
    const babysitter: DueRule = { repeat: "week", every: 2, on: "2026-12-14" };
    expect(dueDaysIn(babysitter, "2026-12")).toEqual([14, 28]);
    expect(dueDaysIn(babysitter, "2027-01")).toEqual([11, 25]);
    expect(dueDaysIn(babysitter, "2026-11")).toEqual([2, 16, 30]);
  });

  it("twice a month: both days, once when a short month folds them together", () => {
    expect(dueDaysIn({ repeat: "twice_month", day: 1, day2: 15 }, "2026-12")).toEqual([1, 15]);
    expect(dueDaysIn({ repeat: "twice_month", day: 30, day2: 31 }, "2026-02")).toEqual([28]);
  });

  it("yearly: only in its month, any year; Feb 29 is Feb 28 in other years", () => {
    const rule: DueRule = { repeat: "year", on: "2000-03-03" };
    expect(dueDaysIn(rule, "2027-03")).toEqual([3]);
    expect(dueDaysIn(rule, "2031-03")).toEqual([3]);
    expect(dueDaysIn(rule, "2027-04")).toEqual([]);
    const leap: DueRule = { repeat: "year", on: "2000-02-29" };
    expect(dueDaysIn(leap, "2027-02")).toEqual([28]);
    expect(dueDaysIn(leap, "2028-02")).toEqual([29]);
  });

  it("once: only in that month of that year", () => {
    const rule: DueRule = { repeat: "once", on: "2027-03-03" };
    expect(dueDaysIn(rule, "2027-03")).toEqual([3]);
    expect(dueDaysIn(rule, "2028-03")).toEqual([]);
  });
});

describe("upcomingDue", () => {
  it("lists the next dates from a day on, that day included", () => {
    const rule: DueRule = { repeat: "months", every: 2, day: 15, start: "2027-01" };
    expect(upcomingDue(rule, "2026-12-12", 3)).toEqual(["2027-01-15", "2027-03-15", "2027-05-15"]);
    expect(upcomingDue(monthly(12), "2026-12-12", 2)).toEqual(["2026-12-12", "2027-01-12"]);
    expect(upcomingDue({ repeat: "year", on: "2000-03-03" }, "2026-12-12", 1)).toEqual([
      "2027-03-03",
    ]);
  });

  it("finds nothing after a Once date", () => {
    expect(upcomingDue({ repeat: "once", on: "2026-12-01" }, "2026-12-12", 1)).toEqual([]);
  });
});

describe("dueLabel", () => {
  it("is null without a due date", () => {
    expect(dueLabel(null, "2026-11", "2026-11-27")).toBeNull();
  });

  it("shows the day it falls on in the month", () => {
    expect(dueLabel(monthly(15), "2026-11", "2026-11-01")).toEqual({
      text: "Due 15th",
      soon: false,
      next: false,
    });
    expect(dueLabel(monthly(31), "2026-02", "2026-01-01")?.text).toBe("Due 28th");
  });

  it("is soon from 3 days before through the day, only in the current month", () => {
    expect(dueLabel(monthly(15), "2026-11", "2026-11-11")?.soon).toBe(false);
    expect(dueLabel(monthly(15), "2026-11", "2026-11-12")?.soon).toBe(true);
    expect(dueLabel(monthly(15), "2026-11", "2026-11-15")?.soon).toBe(true);
    expect(dueLabel(monthly(15), "2026-11", "2026-11-16")?.soon).toBe(false);
    // Another month's page never shows it as soon.
    expect(dueLabel(monthly(15), "2026-12", "2026-11-14")?.soon).toBe(false);
    expect(dueLabel(monthly(2), "2026-12", "2026-11-30")?.soon).toBe(false);
    // Measured to the day it falls on (the 30th in November).
    expect(dueLabel(monthly(31), "2026-11", "2026-11-27")?.soon).toBe(true);
  });

  it("lists every day when due more than once, soon when any is near", () => {
    const babysitter: DueRule = { repeat: "week", every: 2, on: "2026-12-14" };
    const twice: DueRule = { repeat: "twice_month", day: 1, day2: 15 };
    expect(dueLabel(twice, "2026-12", "2026-12-12")).toEqual({
      text: "Due 1st, 15th",
      soon: true,
      next: false,
    });
    expect(dueLabel(babysitter, "2026-11", "2026-12-12")?.text).toBe("Due 2nd, 16th, 30th");
  });

  it("weekly every week: only the next date this month (else the last), another month's first", () => {
    const groceries: DueRule = { repeat: "week", every: 1, on: "2026-12-18" };
    expect(dueLabel(groceries, "2026-12", "2026-12-12")).toEqual({
      text: "Due Fri 18th",
      soon: false,
      next: false,
    });
    expect(dueLabel(groceries, "2026-12", "2026-12-16")?.soon).toBe(true);
    expect(dueLabel(groceries, "2026-12", "2026-12-28")?.text).toBe("Due Fri 25th");
    expect(dueLabel(groceries, "2027-01", "2026-12-12")?.text).toBe("Due Fri 1st");
  });

  it("names the next date, muted, in a month it is not due", () => {
    const water: DueRule = { repeat: "months", every: 2, day: 15, start: "2027-01" };
    expect(dueLabel(water, "2026-12", "2026-12-12")).toEqual({
      text: "Next Jan 15",
      soon: false,
      next: true,
    });
    expect(dueLabel({ repeat: "year", on: "2000-03-03" }, "2026-12", "2026-12-12")?.text).toBe(
      "Next Mar 3",
    );
    // A Once date that has passed shows nothing; one to come shows next.
    const once: DueRule = { repeat: "once", on: "2026-11-20" };
    expect(dueLabel(once, "2026-12", "2026-12-12")).toBeNull();
    expect(dueLabel(once, "2026-11", "2026-12-12")?.text).toBe("Due 20th");
    expect(dueLabel(once, "2026-10", "2026-12-12")?.text).toBe("Next Nov 20");
  });
});

describe("dueSummary", () => {
  const today = "2026-12-12";
  it("says what was picked, with the next dates where they help", () => {
    expect(dueSummary(monthly(15), today)).toBe("The 15th of every month.");
    expect(dueSummary({ repeat: "months", every: 2, day: 15, start: "2027-01" }, today)).toBe(
      "Every 2 months on the 15th: Jan 15, Mar 15, May 15…",
    );
    expect(dueSummary({ repeat: "week", every: 1, on: "2026-12-18" }, today)).toBe("Every Friday.");
    expect(dueSummary({ repeat: "week", every: 2, on: "2026-12-14" }, today)).toBe(
      "Every other Monday: Dec 14, Dec 28, Jan 11…",
    );
    expect(dueSummary({ repeat: "twice_month", day: 1, day2: 15 }, today)).toBe(
      "The 1st and 15th of every month.",
    );
    expect(dueSummary({ repeat: "year", on: "2000-03-03" }, today)).toBe("Every year on Mar 3.");
    expect(dueSummary({ repeat: "once", on: "2027-03-03" }, today)).toBe("Once, on Mar 3, 2027.");
    expect(dueSummary({ repeat: "once", on: "2026-11-20" }, today)).toBe("Was due Nov 20, 2026.");
  });
});

describe("startRule", () => {
  const today = "2026-12-12";
  it("starts each kind from today", () => {
    expect(startRule("month", null, today)).toEqual(monthly(12));
    expect(startRule("months", null, today)).toEqual({
      repeat: "months",
      every: 2,
      day: 12,
      start: "2026-12",
    });
    expect(startRule("week", null, today)).toEqual({ repeat: "week", every: 1, on: today });
    expect(startRule("twice_month", null, today)).toEqual({
      repeat: "twice_month",
      day: 12,
      day2: 26,
    });
    expect(startRule("year", null, today)).toEqual({ repeat: "year", on: "2000-12-12" });
    expect(startRule("once", null, today)).toEqual({ repeat: "once", on: today });
  });

  it("carries over the day or the date it can", () => {
    expect(startRule("months", monthly(31), today)).toMatchObject({ day: 31 });
    expect(startRule("twice_month", monthly(31), today)).toEqual({
      repeat: "twice_month",
      day: 15,
      day2: 31,
    });
    expect(startRule("twice_month", monthly(20), today)).toMatchObject({ day: 20, day2: 31 });
    expect(startRule("year", { repeat: "once", on: "2027-03-03" }, today)).toEqual({
      repeat: "year",
      on: "2000-03-03",
    });
    // A Yearly date's year 2000 is never carried into a real date.
    expect(startRule("once", { repeat: "year", on: "2000-03-03" }, today)).toEqual({
      repeat: "once",
      on: today,
    });
    expect(startRule("week", { repeat: "once", on: "2026-12-01" }, today)).toMatchObject({
      on: today,
    });
  });
});

describe("weekdays", () => {
  it("knows the weekday of a date and the next one on a weekday", () => {
    expect(weekdayIndex("2026-12-12")).toBe(6); // Saturday
    expect(weekdayIndex("2026-12-13")).toBe(0); // Sunday
    expect(nextWeekday("2026-12-12", 5)).toBe("2026-12-18");
    expect(nextWeekday("2026-12-12", 6)).toBe("2026-12-12");
    expect(nextWeekday("2026-12-30", 1)).toBe("2027-01-04");
  });
});

describe("monthWeeks", () => {
  it("lays out a month Sunday first, blank before the 1st and after the end", () => {
    const weeks = monthWeeks("2026-12");
    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual([null, null, 1, 2, 3, 4, 5]);
    expect(weeks[4]).toEqual([27, 28, 29, 30, 31, null, null]);
    // February 2026 starts on a Sunday and fills four weeks exactly.
    expect(monthWeeks("2026-02")).toHaveLength(4);
  });
});

describe("DUE_DAY_CHOICES", () => {
  it("offers the 1st to the 31st", () => {
    expect(DUE_DAY_CHOICES).toHaveLength(31);
    expect(DUE_DAY_CHOICES[0]).toEqual({ day: 1, label: "1st" });
    expect(DUE_DAY_CHOICES[30]).toEqual({ day: 31, label: "31st" });
  });
});

describe("withDue and sameDue", () => {
  it("changes one envelope's due date without touching the data it came from", () => {
    const data = {
      envelopes: [
        { id: "a", groupId: "g", name: "A", position: 0, cardAccountId: null, due: null },
        { id: "b", groupId: "g", name: "B", position: 1, cardAccountId: null, due: null },
      ],
    } as unknown as BudgetData;
    const next = withDue(data, "a", monthly(15));
    expect(next.envelopes.map((e) => e.due)).toEqual([monthly(15), null]);
    expect(data.envelopes[0]!.due).toBeNull();
  });

  it("compares rules by what they store", () => {
    expect(sameDue(null, null)).toBe(true);
    expect(sameDue(monthly(5), { day: 5, repeat: "month" })).toBe(true);
    expect(sameDue(monthly(5), monthly(6))).toBe(false);
    expect(sameDue(monthly(5), null)).toBe(false);
  });
});
