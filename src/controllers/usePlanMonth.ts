import { useEffect, useMemo, useState } from "react";
import { incomeSuggestions } from "../models/budgetMath";
import { browserStorage } from "../models/collapsedGroups";
import { UserFacingError } from "../models/dataStore";
import { addMonths, currentMonth, formatMonth, todayIso, type Month } from "../models/month";
import {
  PLAN_STEPS,
  chosenGroups,
  draftTotals,
  fillDraft,
  incomeOptions,
  incomeTyped,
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
  type PlanFill,
} from "../models/monthPlanning";
import { showSetup } from "../models/setup";
import type { BudgetData } from "../models/types";
import type { Budget } from "./useBudget";
import { nextPosition } from "./envelopeEdits";
import { requireName } from "./input";

export interface PlanMonthOpen {
  open: boolean;
  start: () => void;
  /** Closes the steps; they don't open by themselves again for this month on this device. */
  close: () => void;
}

/**
 * Whether the planning steps are open over the Budget page (v0.74.0).
 * `month` is the Budget page's month, or null on other pages. Like the "No
 * plan yet" card, opening by itself is decided when a month comes on screen,
 * not after each edit, so clearing the last Planned never brings it up.
 */
export function usePlanMonthOpen(
  data: BudgetData | null,
  month: Month | null,
  userId: string,
): PlanMonthOpen {
  const shown = data && !showSetup(data) ? month : null;
  const [state, setState] = useState<{ month: Month | null; open: boolean }>({
    month: null,
    open: false,
  });
  const closedKey = planClosedKey(userId, data?.household.id ?? "");
  if (state.month !== shown) {
    const open =
      data !== null &&
      shown !== null &&
      opensByItself(data, shown, currentMonth()) &&
      !loadPlanClosed(browserStorage(), closedKey).includes(shown);
    setState({ month: shown, open });
  }
  return {
    open: state.open && state.month === shown,
    start: () => setState({ month: shown, open: true }),
    close: () => {
      if (shown) savePlanClosed(browserStorage(), closedKey, shown, currentMonth());
      setState({ month: shown, open: false });
    },
  };
}

/**
 * The planning steps for one month (see monthPlanning.ts): the draft, what
 * each step shows, and Save plan. Only adding an envelope saves before that.
 */
export function usePlanMonth(budget: Budget, data: BudgetData, month: Month, userId: string) {
  const householdId = data.household.id;
  const key = planDraftKey(userId, householdId, month);
  const plan = useMemo(() => monthToPlan(data, month, todayIso()), [data, month]);
  // The budget as it was when planning began, to notice another person's plan.
  const [opened] = useState(data);
  const [first] = useState(() => loadPlanDraft(browserStorage(), key) ?? startDraft(plan));
  const [draft, setDraft] = useState(first);
  useEffect(() => {
    if (draft !== first) savePlanDraft(browserStorage(), key, draft);
  }, [draft, first, key]);

  return {
    plan,
    draft,
    step: PLAN_STEPS[draft.step]!,
    count: PLAN_STEPS.length,
    ready: stepReady(draft, plan),
    totals: draftTotals(draft, plan),
    /** The chosen envelopes by group, for the last step. */
    chosen: chosenGroups(draft, plan),
    incomeOptions: incomeOptions(incomeSuggestions(data, month), formatMonth(addMonths(month, -1))),

    back: () => setDraft((d) => ({ ...d, step: Math.max(0, d.step - 1) })),
    next: () => setDraft((d) => ({ ...d, step: Math.min(PLAN_STEPS.length - 1, d.step + 1) })),
    setIncome: (income: string) => setDraft((d) => ({ ...d, income })),
    select: (envelopeId: string, on: boolean) => setDraft((d) => withSelected(d, envelopeId, on)),
    selectAll: () =>
      setDraft((d) => ({
        ...d,
        selected: plan.groups.flatMap((g) => g.envelopes.map((e) => e.id)),
      })),
    setAmount: (envelopeId: string, text: string) =>
      setDraft((d) => withAmount(d, envelopeId, text)),
    fill: (source: PlanFill) => setDraft((d) => fillDraft(d, plan, source)),

    /** A real envelope at once, as the Budget page's + makes, selected for this month. */
    addEnvelope: async (groupId: string, name: string) => {
      const envelopeName = requireName(name, "Envelope name");
      const siblings = data.envelopes.filter((e) => e.groupId === groupId);
      const before = new Set(data.envelopes.map((e) => e.id));
      const after = await budget.change((store) =>
        store.addEnvelope(householdId, groupId, envelopeName, nextPosition(siblings)),
      );
      const added = after?.envelopes.find((e) => e.groupId === groupId && !before.has(e.id));
      if (added) setDraft((d) => withSelected(d, added.id, true));
      budget.notify(`Added ${envelopeName}`);
    },

    /**
     * Saves the plan: Expected income and every chosen envelope's Planned.
     * Returns false, saving nothing, when someone else planned the month
     * meanwhile and `replace` is not set. A failed save leaves the draft as
     * it is: the writes don't go through `budget.change`, whose reload
     * could take the steps off the screen, and saving again is harmless.
     */
    save: async (replace: boolean): Promise<boolean> => {
      const fresh = await budget.query((store) => store.load(householdId));
      if (!fresh) throw new UserFacingError("Budget not found");
      if (!replace && plannedByOthers(opened, fresh, month, draft, plan)) return false;
      const income = incomeTyped(draft.income);
      if (income === "invalid") {
        throw new UserFacingError("Expected income: enter an amount like 12.34");
      }
      const current = monthToPlan(fresh, month, todayIso());
      const rows = plannedToSave(draft, current);
      await budget.query(async (store) => {
        await store.setExpectedIncome(householdId, month, income);
        await store.setPlannedAmounts(householdId, month, rows);
      });
      savePlanDraft(browserStorage(), key, null);
      await budget.reload();
      budget.notify(plannedNotice(draft, current));
      return true;
    },
  };
}

export type PlanMonth = ReturnType<typeof usePlanMonth>;
