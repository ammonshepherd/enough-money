/**
 * Envelope goals (v0.44.0): an amount to have in an envelope (Saved +
 * Remaining) by a date, once or, since v0.75.0, again every few months or
 * every year; or, since v0.75.0, an amount every month, set aside or refilled
 * to. Display only, like Planned: a goal changes no other number. Each
 * envelope has at most one active goal; one that doesn't repeat can be
 * archived once met (kept, no longer shown) and a new one set. A card's
 * payment envelope never has one. How an envelope stands against its goal is
 * `goalProgress` in budgetMath.ts.
 */
import { UserFacingError } from "./dataStore";
import { dueDayIn, upcomingDue, type DueRule } from "./dueDates";
import type { Cents } from "./money";
import { addMonths, monthOf, type Month } from "./month";
import type { Envelope, EnvelopeGoal, GoalDetails, GoalRepeat, IsoDate } from "./types";

/** How often a goal by a date can repeat, in the form's order (the periods due dates use). */
export const GOAL_REPEATS: { months: GoalRepeat; label: string }[] = [
  { months: 2, label: "Every 2 months" },
  { months: 3, label: "Every 3 months" },
  { months: 4, label: "Every 4 months" },
  { months: 6, label: "Every 6 months" },
  { months: 12, label: "Every year" },
];

/** The kinds of goal in the form, in order, with a line on what each asks for. */
export const GOAL_KINDS: { kind: GoalDetails["kind"]; label: string; about: string }[] = [
  {
    kind: "by_date",
    label: "By a date",
    about: "Have this much in the envelope by a date.",
  },
  {
    kind: "set_aside",
    label: "Set aside monthly",
    about: "Assign this much every month. What is left over builds up.",
  },
  {
    kind: "refill",
    label: "Refill monthly",
    about: "Bring the envelope back up to this much every month. What is left over counts.",
  },
];

/** "every year", "every 3 months": how a goal repeats, for the middle of a sentence. */
export const repeatText = (months: GoalRepeat): string =>
  months === 12 ? "every year" : `every ${months} months`;

/** Largest amount the database accepts (its check on envelope_goals). */
export const MAX_GOAL = 999_999_999_999;

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** The envelope's goal that is not archived, if any. */
export function activeGoal(goals: readonly EnvelopeGoal[], envelopeId: string) {
  return goals.find((g) => g.envelopeId === envelopeId && g.archivedAt === null) ?? null;
}

export const CARD_GOAL = "A card's payment envelope cannot have a goal";

/**
 * Throws a message to show when the goal cannot be saved as typed. With
 * `today`, the date may not be earlier (the app's check; the database takes
 * any date, since every goal date passes in time). One that repeats may be
 * any date this month: the month belongs to that bill even after its day.
 * Returns only the fields its kind has.
 */
export function checkGoalDetails(goal: GoalDetails, today?: IsoDate): GoalDetails {
  const { amount } = goal;
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new UserFacingError("A goal needs an amount above $0.00.");
  }
  if (amount > MAX_GOAL) throw new UserFacingError("That goal amount is too large.");
  switch (goal.kind) {
    case "set_aside":
    case "refill":
      return { kind: goal.kind, amount };
    case "by_date": {
      const { date, repeatMonths } = goal;
      if (!DATE.test(date)) throw new UserFacingError("Pick the date to reach the goal by.");
      if (repeatMonths !== null && !isGoalRepeat(repeatMonths)) {
        throw new UserFacingError("A goal can repeat every 2, 3, 4 or 6 months, or every year.");
      }
      if (today !== undefined && date < today) {
        if (repeatMonths === null) throw new UserFacingError("Pick a goal date from today on.");
        if (monthOf(date) < monthOf(today)) {
          throw new UserFacingError("Pick a goal date from this month on.");
        }
      }
      return { kind: "by_date", amount, date, repeatMonths };
    }
    default:
      throw new UserFacingError("That is not a kind of goal.");
  }
}

const isGoalRepeat = (months: number): months is GoalRepeat =>
  GOAL_REPEATS.some((r) => r.months === months);

/**
 * The date a goal works toward in `month`: its own date or, when it repeats,
 * the first of its dates in that month or later. So the whole month of a
 * bill belongs to that bill, and the next month saves for the next one. A
 * day past a short month's end falls on its last day.
 */
export function goalDateFor(
  goal: { date: IsoDate; repeatMonths: GoalRepeat | null },
  month: Month,
): IsoDate {
  if (goal.repeatMonths === null) return goal.date;
  let due = monthOf(goal.date);
  while (due < month) due = addMonths(due, goal.repeatMonths);
  return dateIn(due, Number(goal.date.slice(8)));
}

/** The repeating goal's date after `date` (one of its dates). */
export function goalDateAfter(
  goal: { date: IsoDate; repeatMonths: GoalRepeat },
  date: IsoDate,
): IsoDate {
  return goalDateFor(goal, addMonths(monthOf(date), 1));
}

const dateIn = (month: Month, day: number): IsoDate =>
  `${month}-${String(dueDayIn(day, month)).padStart(2, "0")}`;

/**
 * The date and repeat a new goal starts with: those of the envelope's due
 * date when it comes every few months or every year, else nothing.
 */
export function goalFromDue(
  due: DueRule | null,
  today: IsoDate,
): { date: IsoDate; repeatMonths: GoalRepeat } | null {
  if (due?.repeat !== "months" && due?.repeat !== "year") return null;
  const date = upcomingDue(due, today, 1)[0];
  return date ? { date, repeatMonths: due.repeat === "year" ? 12 : due.every } : null;
}

/** The columns of `envelope_goals` a goal is stored in (and a backup file's fields). */
export interface GoalColumns {
  kind: string;
  amount: Cents;
  goal_date: string | null;
  repeat_months: number | null;
}

export const goalColumns = (goal: GoalDetails): GoalColumns => ({
  kind: goal.kind,
  amount: goal.amount,
  goal_date: goal.kind === "by_date" ? goal.date : null,
  repeat_months: goal.kind === "by_date" ? goal.repeatMonths : null,
});

/**
 * The goal stored in `columns`. Backup files from before v0.75.0 have no
 * kind: those goals are by a date. Throws on columns that don't fit together
 * (the database refuses them; a backup file is checked with this).
 */
export function goalFrom(
  columns: Pick<GoalColumns, "amount" | "goal_date"> & {
    kind?: string | null;
    repeat_months?: number | null;
  },
): GoalDetails {
  const kind = columns.kind ?? "by_date";
  const date = columns.goal_date ?? null;
  const repeatMonths = columns.repeat_months ?? null;
  if (kind !== "by_date" && (date !== null || repeatMonths !== null)) {
    throw new UserFacingError("Those goal details don’t fit together.");
  }
  return checkGoalDetails({
    kind,
    amount: columns.amount,
    date: date ?? "",
    repeatMonths,
  } as GoalDetails);
}

/** Throws when the envelope cannot have a goal (missing, or a card's payment envelope). */
export function checkGoalEnvelope(envelopes: readonly Envelope[], envelopeId: string): void {
  const envelope = envelopes.find((e) => e.id === envelopeId);
  if (!envelope) throw new UserFacingError("Envelope not found");
  if (envelope.cardAccountId !== null) throw new UserFacingError(CARD_GOAL);
}
