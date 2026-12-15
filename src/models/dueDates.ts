/**
 * Envelope due dates: when an envelope's bill is due. A day of the month
 * every month came in v0.57.0; v0.69.0 added other ways to repeat (every
 * few months, weekly or every 2 weeks, twice a month, yearly, once). Display
 * only, like Planned: a due date changes no other number, and nothing tracks
 * whether the bill was paid. A day past the end of a short month falls on
 * its last day (the 31st is the 30th in November, the 28th or 29th in
 * February).
 */
import { UserFacingError } from "./dataStore";
import { addMonths, formatShortDay, type Month } from "./month";
import type { BudgetData, IsoDate } from "./types";

/**
 * How an envelope's due date repeats. A union of shapes told apart by
 * `repeat`, so each kind carries only the fields it needs.
 */
export type DueRule =
  /** The same day every month (the only kind before v0.69.0). */
  | { repeat: "month"; day: number }
  /** Every 2, 3, 4 or 6 months on `day`; `start` is a month it is due in. */
  | { repeat: "months"; every: MonthsEvery; day: number; start: Month }
  /** Every week or every 2 weeks; `on` is a date it is due (its weekday and which weeks). */
  | { repeat: "week"; every: 1 | 2; on: IsoDate }
  /** Two days every month, `day` before `day2`. */
  | { repeat: "twice_month"; day: number; day2: number }
  /** Once a year; only the month and day of `on` count. */
  | { repeat: "year"; on: IsoDate }
  /** One date, never again. */
  | { repeat: "once"; on: IsoDate };

export type DueRepeat = DueRule["repeat"];

/** How many months apart "Every few months" may be (12 is Yearly). */
export const MONTHS_EVERY = [2, 3, 4, 6] as const;
export type MonthsEvery = (typeof MONTHS_EVERY)[number];

/** The repeat choices in the envelope sheet, in order. */
export const DUE_REPEATS: { repeat: DueRepeat; label: string }[] = [
  { repeat: "month", label: "Monthly" },
  { repeat: "months", label: "Every few months" },
  { repeat: "week", label: "Weekly" },
  { repeat: "twice_month", label: "Twice a month" },
  { repeat: "year", label: "Yearly" },
  { repeat: "once", label: "Once" },
];

/**
 * The year a Yearly rule is stored with. Only its month and day count; a
 * leap year, so Feb 29 can be kept (it falls on Feb 28 in other years).
 */
export const YEARLY_YEAR = 2000;

/** How many days before a due date it is shown as near (and on the day itself). */
export const DUE_SOON_DAYS = 3;

/** True for a whole number from 1 to 31. */
export function isDueDay(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 31;
}

const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** True for a real "YYYY-MM-DD" date (not Feb 30). */
function isDate(value: unknown): value is IsoDate {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const [year, mon, day] = value.split("-").map(Number) as [number, number, number];
  return day <= daysIn(`${year}-${String(mon).padStart(2, "0")}`);
}

/** Why `rule` cannot be stored, or null when it can. */
function ruleProblem(rule: DueRule): string | null {
  switch (rule.repeat) {
    case "month":
      return isDueDay(rule.day) ? null : "A due day is a day of the month from 1 to 31.";
    case "months":
      if (!MONTHS_EVERY.includes(rule.every)) return "Every few months is 2, 3, 4 or 6 months.";
      if (!isDueDay(rule.day)) return "A due day is a day of the month from 1 to 31.";
      return isDate(`${rule.start}-01`) ? null : "Pick the month it is next due.";
    case "week":
      if (rule.every !== 1 && rule.every !== 2) return "Weekly is every week or every 2 weeks.";
      return isDate(rule.on) ? null : "Pick the day it is due.";
    case "twice_month":
      if (!isDueDay(rule.day) || !isDueDay(rule.day2)) {
        return "A due day is a day of the month from 1 to 31.";
      }
      return rule.day < rule.day2 ? null : "The second day comes after the first.";
    case "year":
    case "once":
      return isDate(rule.on) ? null : "Pick the date it is due.";
    default:
      return "That is not a way a due date can repeat.";
  }
}

/** Checks a due date to store: null (none) or a rule that makes sense. */
export function checkDueRule(rule: DueRule | null): DueRule | null {
  if (rule === null) return null;
  const problem = ruleProblem(rule);
  if (problem) throw new UserFacingError(problem);
  return rule;
}

/**
 * The columns of `categories` a due date is stored in (v0.69.0). A monthly
 * day keeps `due_repeat` null, as every due day was before, so the stored
 * rows did not change.
 */
export interface DueColumns {
  due_repeat: "months" | "week" | "twice_month" | "year" | "once" | null;
  due_every: number | null;
  due_day: number | null;
  due_day2: number | null;
  due_on: string | null;
}

/** The columns that store `rule` (all null for none). */
export function dueColumns(rule: DueRule | null): DueColumns {
  const none: DueColumns = {
    due_repeat: null,
    due_every: null,
    due_day: null,
    due_day2: null,
    due_on: null,
  };
  if (rule === null) return none;
  switch (rule.repeat) {
    case "month":
      return { ...none, due_day: rule.day };
    case "months":
      return {
        ...none,
        due_repeat: "months",
        due_every: rule.every,
        due_day: rule.day,
        due_on: `${rule.start}-01`,
      };
    case "week":
      return { ...none, due_repeat: "week", due_every: rule.every, due_on: rule.on };
    case "twice_month":
      return { ...none, due_repeat: "twice_month", due_day: rule.day, due_day2: rule.day2 };
    case "year":
    case "once":
      return { ...none, due_repeat: rule.repeat, due_on: rule.on };
  }
}

/**
 * The rule stored in `columns`, or null for none. Throws on columns that
 * don't fit together (the database refuses them; a backup file is checked
 * with this).
 */
export function dueRuleFrom(columns: {
  [K in keyof DueColumns]?: (K extends "due_repeat" ? string : DueColumns[K]) | null;
}): DueRule | null {
  const repeat = columns.due_repeat ?? null;
  const every = columns.due_every ?? null;
  const day = columns.due_day ?? null;
  const day2 = columns.due_day2 ?? null;
  const on = columns.due_on ?? null;
  const bad = () => new UserFacingError("Those due date details don’t fit together.");
  let rule: DueRule | null;
  switch (repeat) {
    case null:
      if (every !== null || day2 !== null || on !== null) throw bad();
      rule = day === null ? null : { repeat: "month", day };
      break;
    case "months":
      if (day2 !== null || on === null || !on.endsWith("-01")) throw bad();
      rule = { repeat, every: every as MonthsEvery, day: day as number, start: on.slice(0, 7) };
      break;
    case "week":
      if (day !== null || day2 !== null || on === null) throw bad();
      rule = { repeat, every: every as 1 | 2, on };
      break;
    case "twice_month":
      if (every !== null || on !== null) throw bad();
      rule = { repeat, day: day as number, day2: day2 as number };
      break;
    case "year":
    case "once":
      if (every !== null || day !== null || day2 !== null || on === null) throw bad();
      rule = { repeat, on };
      break;
    default:
      throw bad();
  }
  return checkDueRule(rule);
}

/** How many days `month` ("YYYY-MM") has. */
export function daysIn(month: Month): number {
  const [year, mon] = month.split("-").map(Number) as [number, number];
  return new Date(year, mon, 0).getDate();
}

/** The day of `month` a due day falls on: the day, or the month's last day if shorter. */
export function dueDayIn(dueDay: number, month: Month): number {
  return Math.min(dueDay, daysIn(month));
}

/** Days since 1970-01-01 for a date, so dates can be subtracted. */
function dayNumber(date: IsoDate): number {
  const [year, mon, day] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(year, mon - 1, day) / 86_400_000;
}

/** Months from `from` to `to` (negative when `to` is earlier). */
function monthsBetween(from: Month, to: Month): number {
  const index = (m: Month) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  return index(to) - index(from);
}

/** `n` mod `m`, never negative. */
const mod = (n: number, m: number) => ((n % m) + m) % m;

const dateIn = (month: Month, day: number): IsoDate => `${month}-${String(day).padStart(2, "0")}`;

/** The days of `month` the envelope is due, in order (none when it is not due that month). */
export function dueDaysIn(rule: DueRule, month: Month): number[] {
  switch (rule.repeat) {
    case "month":
      return [dueDayIn(rule.day, month)];
    case "months":
      return mod(monthsBetween(rule.start, month), rule.every) === 0
        ? [dueDayIn(rule.day, month)]
        : [];
    case "week": {
      // The first day of the month that is a whole number of periods from `on`.
      const period = 7 * rule.every;
      const first = mod(dayNumber(rule.on) - dayNumber(dateIn(month, 1)), period) + 1;
      const days: number[] = [];
      for (let day = first; day <= daysIn(month); day += period) days.push(day);
      return days;
    }
    case "twice_month": {
      const days = [dueDayIn(rule.day, month), dueDayIn(rule.day2, month)];
      // The 30th and 31st both fall on Feb 28: due once that day.
      return days[0] === days[1] ? [days[0]!] : days;
    }
    case "year":
      return rule.on.slice(5, 7) === month.slice(5, 7)
        ? [dueDayIn(Number(rule.on.slice(8, 10)), month)]
        : [];
    case "once":
      return rule.on.slice(0, 7) === month ? [Number(rule.on.slice(8, 10))] : [];
  }
}

/**
 * The first `count` dates the envelope is due on or after `from`, in order
 * (fewer for Once, which has one date).
 */
export function upcomingDue(rule: DueRule, from: IsoDate, count: number): IsoDate[] {
  const dates: IsoDate[] = [];
  // Every kind but Once is due at least once a year, so 13 months find the next.
  for (let i = 0; i < 13 * count && dates.length < count; i++) {
    const month = addMonths(from.slice(0, 7), i);
    for (const day of dueDaysIn(rule, month)) {
      const date = dateIn(month, day);
      if (date >= from && dates.length < count) dates.push(date);
    }
  }
  return dates;
}

/** 1 → "1st", 2 → "2nd", 11 → "11th", 22 → "22nd". */
export function ordinalDay(day: number): string {
  const teen = day % 100 >= 11 && day % 100 <= 13;
  const suffix = teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[day % 10] ?? "th");
  return `${day}${suffix}`;
}

/** "2026-12-18" → "Fri". */
export function weekdayOf(date: IsoDate): string {
  const [year, mon, day] = date.split("-").map(Number) as [number, number, number];
  return new Date(year, mon - 1, day).toLocaleDateString("en-US", { weekday: "short" });
}

/** "2026-12-18" → "Friday". */
function longWeekdayOf(date: IsoDate): string {
  const [year, mon, day] = date.split("-").map(Number) as [number, number, number];
  return new Date(year, mon - 1, day).toLocaleDateString("en-US", { weekday: "long" });
}

export interface DueLabel {
  /** "Due 15th", "Due 14th, 28th", "Due Fri 18th", or "Next Jan 15" when not due this month. */
  text: string;
  /** In the current month, from DUE_SOON_DAYS days before a due day through the day itself. */
  soon: boolean;
  /** Not due in the month: the text names the next date after it (shown muted). */
  next: boolean;
}

/**
 * What an envelope's row shows for its due date in `month`, seen on
 * `today`; null when it has none (or a Once date has passed).
 */
export function dueLabel(rule: DueRule | null, month: Month, today: IsoDate): DueLabel | null {
  if (rule === null) return null;
  const days = dueDaysIn(rule, month);
  if (days.length === 0) {
    const [next] = upcomingDue(rule, dateIn(addMonths(month, 1), 1), 1);
    return next ? { text: `Next ${formatShortDay(next)}`, soon: false, next: true } : null;
  }
  const thisMonth = today.slice(0, 7) === month;
  const todayDay = Number(today.slice(8, 10));
  const soon =
    thisMonth && days.some((day) => day - todayDay >= 0 && day - todayDay <= DUE_SOON_DAYS);
  if (rule.repeat === "week" && rule.every === 1) {
    // Every week is 4 or 5 dates; one keeps the row short: the next one this
    // month (the last once all have passed), or another month's first.
    const day = thisMonth ? (days.find((d) => d >= todayDay) ?? days.at(-1)!) : days[0]!;
    return { text: `Due ${weekdayOf(dateIn(month, day))} ${ordinalDay(day)}`, soon, next: false };
  }
  return { text: `Due ${days.map(ordinalDay).join(", ")}`, soon, next: false };
}

/**
 * One line under the envelope sheet's due date picker saying what was
 * picked, with the next dates where they help: "Every 2 months on the 15th:
 * Jan 15, Mar 15, May 15…".
 */
export function dueSummary(rule: DueRule, today: IsoDate): string {
  const upcoming = (count: number) =>
    upcomingDue(rule, today, count).map(formatShortDay).join(", ") + "…";
  switch (rule.repeat) {
    case "month":
      return `The ${ordinalDay(rule.day)} of every month.`;
    case "months":
      return `Every ${rule.every} months on the ${ordinalDay(rule.day)}: ${upcoming(3)}`;
    case "week":
      return rule.every === 1
        ? `Every ${longWeekdayOf(rule.on)}.`
        : `Every other ${longWeekdayOf(rule.on)}: ${upcoming(3)}`;
    case "twice_month":
      return `The ${ordinalDay(rule.day)} and ${ordinalDay(rule.day2)} of every month.`;
    case "year":
      return `Every year on ${formatShortDay(rule.on)}.`;
    case "once": {
      const year = rule.on.slice(0, 4);
      return rule.on < today
        ? `Was due ${formatShortDay(rule.on)}, ${year}.`
        : `Once, on ${formatShortDay(rule.on)}, ${year}.`;
    }
  }
}

/**
 * A new rule of kind `repeat`, carrying over what it can from `from` (the
 * day, the date) and otherwise starting from `today`. Picking a repeat
 * choice saves this at once, so it is always a rule that can be stored.
 */
export function startRule(repeat: DueRepeat, from: DueRule | null, today: IsoDate): DueRule {
  const todayDay = Number(today.slice(8, 10));
  const day = from && "day" in from ? from.day : todayDay;
  const on = from && "on" in from && from.repeat !== "year" ? from.on : today;
  switch (repeat) {
    case "month":
      return { repeat, day };
    case "months":
      return { repeat, every: 2, day, start: today.slice(0, 7) };
    case "week":
      return { repeat, every: 1, on: on < today ? today : on };
    case "twice_month":
      return day < 31
        ? { repeat, day, day2: Math.min(31, day + 14) }
        : { repeat, day: 15, day2: 31 };
    case "year":
      return { repeat, on: `${YEARLY_YEAR}${on.slice(4)}` };
    case "once":
      return { repeat, on: on < today ? today : on };
  }
}

/** The choices for a day-of-the-month picker: 1st to 31st. */
export const DUE_DAY_CHOICES: { day: number; label: string }[] = Array.from(
  { length: 31 },
  (_, i) => ({ day: i + 1, label: ordinalDay(i + 1) }),
);

/** The weekdays, Sunday first, as the weekday buttons show them. */
export const WEEKDAYS = [
  { short: "S", name: "Sunday" },
  { short: "M", name: "Monday" },
  { short: "T", name: "Tuesday" },
  { short: "W", name: "Wednesday" },
  { short: "T", name: "Thursday" },
  { short: "F", name: "Friday" },
  { short: "S", name: "Saturday" },
] as const;

/** 0 (Sunday) to 6 (Saturday). */
export function weekdayIndex(date: IsoDate): number {
  return mod(dayNumber(date) + 4, 7); // 1970-01-01 was a Thursday.
}

/** The first date on or after `from` that falls on `weekday` (0 = Sunday). */
export function nextWeekday(from: IsoDate, weekday: number): IsoDate {
  const ms = (dayNumber(from) + mod(weekday - weekdayIndex(from), 7)) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** The date `days` after `date`. */
export function addDays(date: IsoDate, days: number): IsoDate {
  return new Date((dayNumber(date) + days) * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The weeks of `month` for the envelope sheet's calendar, Sunday first:
 * each a row of seven day numbers, null before the 1st and after the end.
 */
export function monthWeeks(month: Month): (number | null)[][] {
  const lead = weekdayIndex(dateIn(month, 1));
  const cells: (number | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= daysIn(month); day++) cells.push(day);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The budget with one envelope's due date changed (shown before the store confirms it). */
export function withDue(data: BudgetData, envelopeId: string, due: DueRule | null): BudgetData {
  return {
    ...data,
    envelopes: data.envelopes.map((e) => (e.id === envelopeId ? { ...e, due } : e)),
  };
}

/** True when two rules are the same (null for none). */
export function sameDue(a: DueRule | null, b: DueRule | null): boolean {
  return JSON.stringify(dueColumns(a)) === JSON.stringify(dueColumns(b));
}

/**
 * The months "Every few months" offers as the next one it is due in: this
 * month and the ones before the period comes round again.
 */
export function monthsStartChoices(today: IsoDate, every: MonthsEvery): Month[] {
  return Array.from({ length: every }, (_, i) => addMonths(today.slice(0, 7), i));
}

/** The month a rule is next due in, counting from the start of this month (for the picker). */
export function nextDueMonth(rule: DueRule, today: IsoDate): Month | null {
  return upcomingDue(rule, `${today.slice(0, 7)}-01`, 1)[0]?.slice(0, 7) ?? null;
}

/** The dates "every 2 weeks" offers as the next one: the next `weekday` and the week after. */
export function weekStartChoices(today: IsoDate, weekday: number): IsoDate[] {
  const first = nextWeekday(today, weekday);
  return [first, addDays(first, 7)];
}
