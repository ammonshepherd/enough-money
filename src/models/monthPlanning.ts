/**
 * Planning a month in three steps (v0.74.0,
 * `docs/proposals/monthly-planning.md`): Expected income, which envelopes,
 * then how much for each. What is typed is a draft; nothing is saved until
 * Save plan, except an envelope added on the way. The draft is kept on the
 * device, because a phone may close the app while the user looks at the
 * bank's app. Display only, like Planned: it changes no budget math. The
 * figures beside each envelope are worked out in `planningFigures`
 * (budgetMath.ts).
 */
import {
  expectedIncomeFor,
  monthPlanView,
  planningFigures,
  type IncomeSuggestions,
  type MonthPlanView,
  type PlanningFigures,
  type PlanningGoal,
  type PlanningSpent,
} from "./budgetMath";
import { MAX_EXPECTED_INCOME, type PlannedAmount } from "./envelopePlan";
import { envelopeGroups } from "./groupOrder";
import { centsToInput, formatCents, roundMoney, type Cents } from "./money";
import { countOf } from "./notices";
import { monthName, monthOf, monthRange, type Month } from "./month";
import type { BudgetData, IsoDate } from "./types";

/** The steps, in order. */
export const PLAN_STEPS = ["income", "envelopes", "amounts"] as const;

/** What every amount can be filled in from. */
export type PlanFill = "plan" | "spent" | "average" | "goals" | "blank";

/** What is typed and chosen so far. */
export interface PlanDraft {
  /** The step on screen: an index in PLAN_STEPS. */
  step: number;
  /** Expected income as typed; "" for none (no limit on Planned). */
  income: string;
  /** The ids of the envelopes this month's plan uses. */
  selected: string[];
  /** Each envelope's amount as typed, chosen or not; "" is $0.00. */
  amounts: Record<string, string>;
  /** What the amounts were last filled in from. */
  filledFrom: PlanFill;
  /** An amount was changed since then, so filling in again asks first. */
  typed: boolean;
}

/** One envelope that can be planned. */
export interface PlanEnvelope {
  id: string;
  name: string;
  /** Its Planned in the last planned month. */
  lastPlanned: Cents;
  /** Its Planned already stored for the month being planned (normally $0.00). */
  plannedNow: Cents;
  last: PlanningSpent;
  average: PlanningSpent | null;
  goal: PlanningGoal | null;
  /** Selected when planning starts. */
  suggested: boolean;
}

/** All that planning a month needs to know about the budget. */
export interface MonthToPlan {
  month: Month;
  /** The latest earlier month with a plan, normally last month; null for a first plan. */
  lastPlannedMonth: Month | null;
  /** The month's Expected income already stored, or null. */
  expected: Cents | null;
  figures: Pick<PlanningFigures, "last" | "averageMonths">;
  /** The household's groups and envelopes in order, card payment envelopes left out. */
  groups: { id: string; name: string; envelopes: PlanEnvelope[] }[];
}

/** The latest month before `month` with a Planned above $0.00, or null. */
export function lastPlannedMonth(data: BudgetData, month: Month): Month | null {
  const cards = new Set(data.envelopes.filter((e) => e.cardAccountId !== null).map((e) => e.id));
  return data.envelopeMonths
    .filter((r) => r.month < month && r.planned > 0 && !cards.has(r.envelopeId))
    .reduce<Month | null>((latest, r) => (latest && latest > r.month ? latest : r.month), null);
}

/** Each envelope's stored Planned in `month`, by id. */
function plannedIn(data: BudgetData, month: Month | null): Map<string, Cents> {
  return new Map(
    data.envelopeMonths.filter((r) => r.month === month).map((r) => [r.envelopeId, r.planned]),
  );
}

export function monthToPlan(data: BudgetData, month: Month, today: IsoDate): MonthToPlan {
  const source = lastPlannedMonth(data, month);
  const before = plannedIn(data, source);
  const now = plannedIn(data, month);
  const { last, averageMonths, envelopes: figures } = planningFigures(data, month, today);
  // The last planned month's own spending chooses envelopes; it is not
  // always the month whose spending is shown.
  const spentThen = new Set(
    data.transactions
      .filter((tx) => !tx.voided && source !== null && monthOf(tx.date) === source)
      .flatMap((tx) => tx.allocations.filter((a) => a.amount < 0).map((a) => a.envelopeId)),
  );
  return {
    month,
    lastPlannedMonth: source,
    expected: expectedIncomeFor(data, month),
    figures: { last, averageMonths },
    groups: envelopeGroups(data).map((group) => ({
      id: group.id,
      name: group.name,
      envelopes: data.envelopes
        .filter((e) => e.groupId === group.id && e.cardAccountId === null)
        .toSorted((a, b) => a.position - b.position)
        .map((e) => {
          const lastPlanned = before.get(e.id) ?? 0;
          const plannedNow = now.get(e.id) ?? 0;
          const { goal, ...spending } = figures.get(e.id)!;
          return {
            id: e.id,
            name: e.name,
            lastPlanned,
            plannedNow,
            ...spending,
            goal,
            suggested:
              source === null || // a first plan: nothing to go by, so all of them
              lastPlanned > 0 ||
              plannedNow > 0 ||
              spentThen.has(e.id) ||
              (goal !== null && !goal.reached),
          };
        }),
    })),
  };
}

const allEnvelopes = (plan: MonthToPlan) => plan.groups.flatMap((g) => g.envelopes);

/**
 * An envelope's amount when filled in from `source`. Money that came from
 * Saved is left out of spending: Planned is this month's new money, so a
 * $540.00 bill paid with $450.00 of Saved fills in $90.00.
 */
function fillAmount(envelope: PlanEnvelope, source: Exclude<PlanFill, "goals">): Cents {
  const newMoney = (s: PlanningSpent | null) => (s ? s.spent - s.fromSaved : 0);
  switch (source) {
    case "plan":
      return envelope.lastPlanned;
    case "spent":
      return newMoney(envelope.last);
    case "average":
      return newMoney(envelope.average);
    case "blank":
      return 0;
  }
}

/** Whether planning asks for something for the envelope's goal (not one already reached). */
const asksFor = (envelope: PlanEnvelope): envelope is PlanEnvelope & { goal: PlanningGoal } =>
  envelope.goal !== null && !envelope.goal.reached;

/** Whether any envelope has a goal to fill amounts from. */
export const hasGoalsToPlan = (plan: MonthToPlan): boolean => allEnvelopes(plan).some(asksFor);

const asTyped = (cents: Cents) => (cents === 0 ? "" : centsToInput(cents));

/**
 * Replaces every amount, those of envelopes left out too (they may be
 * selected later). From goals, only the envelopes with a goal change; what
 * was typed for the others stays typed.
 */
export function fillDraft(draft: PlanDraft, plan: MonthToPlan, source: PlanFill): PlanDraft {
  if (source === "goals") {
    const wanted = allEnvelopes(plan).filter(asksFor);
    return {
      ...draft,
      amounts: {
        ...draft.amounts,
        ...Object.fromEntries(wanted.map((e) => [e.id, asTyped(e.goal.perMonth)])),
      },
      filledFrom: source,
    };
  }
  return {
    ...draft,
    amounts: Object.fromEntries(
      allEnvelopes(plan).map((e) => [e.id, asTyped(fillAmount(e, source))]),
    ),
    filledFrom: source,
    typed: false,
  };
}

/**
 * What planning starts with: the last planned month's envelopes and
 * amounts, and any Planned or Expected income the month already has.
 */
export function startDraft(plan: MonthToPlan): PlanDraft {
  const draft = fillDraft(
    {
      step: 0,
      income: plan.expected === null ? "" : centsToInput(plan.expected),
      selected: allEnvelopes(plan)
        .filter((e) => e.suggested)
        .map((e) => e.id),
      amounts: {},
      filledFrom: "plan",
      typed: false,
    },
    plan,
    plan.lastPlannedMonth ? "plan" : "blank",
  );
  for (const e of allEnvelopes(plan)) {
    if (e.plannedNow > 0) {
      draft.amounts[e.id] = asTyped(e.plannedNow);
      draft.typed = true;
    }
  }
  return draft;
}

/** Changes one envelope's amount. */
export const withAmount = (draft: PlanDraft, envelopeId: string, text: string): PlanDraft => ({
  ...draft,
  amounts: { ...draft.amounts, [envelopeId]: text },
  typed: true,
});

/** Selects an envelope or leaves it out. */
export const withSelected = (draft: PlanDraft, envelopeId: string, on: boolean): PlanDraft => ({
  ...draft,
  selected: on
    ? [...new Set([...draft.selected, envelopeId])]
    : draft.selected.filter((id) => id !== envelopeId),
});

/** A typed amount in cents: "" is $0.00; null when it is not an amount, below zero or too large. */
export function plannedTyped(text: string): Cents | null {
  if (text.trim() === "") return 0;
  const cents = roundMoney(text);
  return cents === null || cents < 0 || cents > MAX_EXPECTED_INCOME ? null : cents;
}

/** The typed Expected income: null when left empty, "invalid" when it is not an amount. */
export function incomeTyped(text: string): Cents | null | "invalid" {
  if (text.trim() === "") return null;
  return plannedTyped(text) ?? "invalid";
}

/** The groups with a selected envelope, those envelopes only, and each group's planned total. */
export function chosenGroups(draft: PlanDraft, plan: MonthToPlan) {
  const selected = new Set(draft.selected);
  return plan.groups
    .map((group) => {
      const envelopes = group.envelopes.filter((e) => selected.has(e.id));
      const planned = envelopes.reduce(
        (sum, e) => sum + (plannedTyped(draft.amounts[e.id] ?? "") ?? 0),
        0,
      );
      return { ...group, envelopes, planned };
    })
    .filter((group) => group.envelopes.length > 0);
}

/** The draft against its Expected income, as the plan strip shows a saved plan. */
export function draftTotals(draft: PlanDraft, plan: MonthToPlan): MonthPlanView {
  const income = incomeTyped(draft.income);
  const planned = chosenGroups(draft, plan).reduce((sum, g) => sum + g.planned, 0);
  return monthPlanView(income === "invalid" ? null : income, planned);
}

/**
 * Whether the step on screen is done, so Next (or Save plan) can be tapped.
 * Income may be left empty; the plan needs an envelope, an amount above
 * $0.00 and may not be over its Expected income. Money may be left to plan.
 */
export function stepReady(draft: PlanDraft, plan: MonthToPlan): boolean {
  const chosen = chosenGroups(draft, plan).flatMap((g) => g.envelopes);
  switch (PLAN_STEPS[draft.step]) {
    case "income":
      return incomeTyped(draft.income) !== "invalid";
    case "envelopes":
      return chosen.length > 0;
    default: {
      const { planned, over } = draftTotals(draft, plan);
      const typed = chosen.every((e) => plannedTyped(draft.amounts[e.id] ?? "") !== null);
      return typed && planned > 0 && over === 0;
    }
  }
}

/**
 * The Planned amounts Save plan stores: every selected envelope's (also
 * $0.00, so the month's Budget page shows it), and $0.00 for one left out
 * that already had a Planned.
 */
export function plannedToSave(draft: PlanDraft, plan: MonthToPlan): PlannedAmount[] {
  const selected = new Set(draft.selected);
  return allEnvelopes(plan)
    .filter((e) => selected.has(e.id) || e.plannedNow > 0)
    .map((e) => ({
      envelopeId: e.id,
      planned: selected.has(e.id) ? (plannedTyped(draft.amounts[e.id] ?? "") ?? 0) : 0,
    }));
}

/** After saving: "January planned: $2,505.00 in 10 envelopes". */
export function plannedNotice(draft: PlanDraft, plan: MonthToPlan): string {
  const count = chosenGroups(draft, plan).flatMap((g) => g.envelopes).length;
  const { planned } = draftTotals(draft, plan);
  return `${monthName(plan.month)} planned: ${formatCents(planned)} in ${countOf(count, "envelope")}`;
}

/**
 * Whether the month's plan in `fresh` was changed by someone else since
 * planning began (`opened`): it then differs both from what it was and from
 * what is about to be saved (the second covers a save tried again).
 */
export function plannedByOthers(
  opened: BudgetData,
  fresh: BudgetData,
  month: Month,
  draft: PlanDraft,
  plan: MonthToPlan,
): boolean {
  const income = expectedIncomeFor(fresh, month);
  if (income !== expectedIncomeFor(opened, month) && income !== incomeTyped(draft.income)) {
    return true;
  }
  const before = plannedIn(opened, month);
  const mine = new Map(plannedToSave(draft, plan).map((r) => [r.envelopeId, r.planned]));
  return [...plannedIn(fresh, month)].some(
    ([id, planned]) => planned !== (before.get(id) ?? 0) && planned !== (mine.get(id) ?? 0),
  );
}

/** The Expected income suggestions as buttons, in order; an amount two share shows once. */
export function incomeOptions(
  suggested: IncomeSuggestions,
  previousLabel: string,
): { label: string; amount: Cents }[] {
  const options: { label: string; amount: Cents }[] = [];
  const offer = (label: string, amount: Cents | null) => {
    if (amount !== null && !options.some((o) => o.amount === amount)) {
      options.push({ label, amount });
    }
  };
  offer(`${previousLabel}’s Expected income`, suggested.lastExpected);
  offer(`${previousLabel}’s income`, suggested.lastActual);
  offer(`Average, ${monthRange(suggested.averageMonths)}`, suggested.average);
  return options;
}

/**
 * Whether the steps open by themselves over a month's Budget page: this
 * month or later, no plan yet, and some earlier month had one (so never
 * over a brand-new budget, which has its own setup).
 */
export function opensByItself(data: BudgetData, month: Month, today: Month): boolean {
  if (month < today || lastPlannedMonth(data, month) === null) return false;
  const cards = new Set(data.envelopes.filter((e) => e.cardAccountId !== null).map((e) => e.id));
  return [...plannedIn(data, month)].every(([id, planned]) => planned === 0 || cards.has(id));
}

// What is kept on the device. Any failure means "nothing kept".

const DRAFT_PREFIX = "em.plan.draft.";

export const planDraftKey = (userId: string, householdId: string, month: Month) =>
  `${DRAFT_PREFIX}${userId}.${householdId}.${month}`;

const isText = (value: unknown): value is string => typeof value === "string";

function isDraft(value: unknown): value is PlanDraft {
  if (typeof value !== "object" || value === null) return false;
  const draft = value as Partial<Record<keyof PlanDraft, unknown>>;
  return (
    PLAN_STEPS.some((_, index) => index === draft.step) &&
    isText(draft.income) &&
    Array.isArray(draft.selected) &&
    draft.selected.every(isText) &&
    typeof draft.amounts === "object" &&
    draft.amounts !== null &&
    Object.values(draft.amounts).every(isText) &&
    ["plan", "spent", "average", "goals", "blank"].includes(draft.filledFrom as string) &&
    typeof draft.typed === "boolean"
  );
}

/** The draft left unsaved for this month on this device, or null. */
export function loadPlanDraft(
  storage: Pick<Storage, "getItem"> | null,
  key: string,
): PlanDraft | null {
  try {
    const value: unknown = JSON.parse(storage?.getItem(key) ?? "null");
    return isDraft(value) ? value : null;
  } catch {
    return null;
  }
}

/** Keeps the draft on this device; null forgets it (the plan was saved). */
export function savePlanDraft(
  storage: Pick<Storage, "setItem" | "removeItem"> | null,
  key: string,
  draft: PlanDraft | null,
): void {
  try {
    if (draft) storage?.setItem(key, JSON.stringify(draft));
    else storage?.removeItem(key);
  } catch {
    // Storage full or blocked: the draft lasts until the page closes.
  }
}

/** Forgets every draft on this device (Sign out: they hold amounts). */
export function clearPlanDrafts(
  storage: Pick<Storage, "key" | "length" | "removeItem"> | null,
): void {
  try {
    if (!storage) return;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) if (key?.startsWith(DRAFT_PREFIX)) storage.removeItem(key);
  } catch {
    // Blocked storage holds no drafts.
  }
}

export const planClosedKey = (userId: string, householdId: string) =>
  `em.plan.closed.${userId}.${householdId}`;

/** The months whose steps were closed here (Not now, ×), so they don't open by themselves again. */
export function loadPlanClosed(storage: Pick<Storage, "getItem"> | null, key: string): Month[] {
  try {
    const value: unknown = JSON.parse(storage?.getItem(key) ?? "[]");
    return Array.isArray(value) ? value.filter(isText) : [];
  } catch {
    return [];
  }
}

/** Remembers that `month`'s steps were closed; months before `today`'s are dropped. */
export function savePlanClosed(
  storage: Pick<Storage, "getItem" | "setItem"> | null,
  key: string,
  month: Month,
  today: Month,
): void {
  const months = new Set([...loadPlanClosed(storage, key), month]);
  try {
    storage?.setItem(key, JSON.stringify([...months].filter((m) => m >= today)));
  } catch {
    // Storage full or blocked: the steps may open by themselves again.
  }
}
