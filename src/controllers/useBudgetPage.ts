import { envelopeGroups } from "../models/groupOrder";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildBudgetMonth,
  canMoveIn,
  envelopeAsOf,
  envelopeHistories,
  goalProgress,
  groupLeft,
  givable,
  incomeSuggestions,
  movableFrom,
  plannedRaiseAllowed,
  savableFrom,
  visibleGroups,
  withEnvelopeMonth,
  withExpectedIncome,
  type EnvelopeRow,
} from "../models/budgetMath";
import { evaluateAmount } from "../models/amountEquation";
import { UserFacingError } from "../models/dataStore";
import {
  envelopeActivity,
  monthWatchList,
  planCheck,
  remainingParts,
} from "../models/envelopeDetail";
import { monthHasPlan, planToCopy, type PlanSource } from "../models/envelopePlan";
import { assignDone } from "../models/setup";
import { dueLabel, sameDue, withDue, type DueRule } from "../models/dueDates";
import { formatCents, roundMoney, type Cents } from "../models/money";
import { assignedNotice, countOf, envelopesLeft } from "../models/notices";
import { activeGoal, checkGoalDetails } from "../models/goals";
import { addMonths, currentMonth, formatMonth, todayIso, type Month } from "../models/month";
import { budgetHref } from "../models/routes";
import type { BudgetData } from "../models/types";
import { requireCents, requireName } from "./input";
import { envelopeEdits, nextPosition } from "./envelopeEdits";
import type { Budget } from "./useBudget";
import { cardPaymentForm, type TransactionForm } from "./useTransactionEntry";
import { cardPaymentAmount } from "../models/payCard";

/** A typed Planned or Assigned amount: a number of dollars, zero or more, rounded to the cent. */
function amountTyped(text: string, label: string) {
  const cents = roundMoney(text);
  if (cents === null) throw new UserFacingError(`${label}: enter an amount like 12.34`);
  if (cents < 0) throw new UserFacingError(`${label} cannot be negative.`);
  return cents;
}

/**
 * A typed Assigned: a new total ("250") or an equation on the current one
 * ("120.00 + 50", "+50", "− 20"); zero or more, rounded to the cent.
 */
function assignedTyped(text: string, current: Cents) {
  const cents = evaluateAmount(text, current);
  if (cents === null) throw new UserFacingError("Assigned: enter an amount like 12.34 or + 5.00");
  if (cents < 0) throw new UserFacingError("Assigned cannot be negative.");
  return cents;
}

/** The move dialog's choice that sends money back to Available to Assign. */
export const TO_AVAILABLE = "available-to-assign";
/** The move dialog's choice that puts money in the envelope's own Saved. */
export const TO_SAVED = "own-saved";

/** The Budget page for one month: the numbers to show and what the user can do. */
/** What the Budget page and its parts read and call. */
export type BudgetPageState = ReturnType<typeof useBudgetPage>;

export function useBudgetPage(budget: Budget, data: BudgetData, month: Month) {
  const view = useMemo(() => buildBudgetMonth(data, month), [data, month]);
  const [showUnused, setShowUnused] = useState(false);
  const householdId = data.household.id;
  const previous = addMonths(month, -1);
  // Whether to offer ways to start the plan is decided when the month opens
  // (it has no plan: every Planned at $0.00), not after each edit, so typing
  // the first Planned does not make the page jump under the user's finger.
  const [offer, setOffer] = useState({ month, show: !monthHasPlan(view) });
  if (offer.month !== month) setOffer({ month, show: !monthHasPlan(view) });
  const planStart = useMemo(
    () =>
      offer.show && offer.month === month
        ? {
            previousLabel: formatMonth(previous),
            planned: planToCopy(data, month, "planned"),
            spent: planToCopy(data, month, "spent"),
          }
        : null,
    [data, month, previous, offer],
  );

  const suggestions = useMemo(() => incomeSuggestions(data, month), [data, month]);
  // The plan strip shows with an Expected income, or when the month opened
  // with a plan; typing the first Planned does not make it appear (and push
  // the envelopes down under the user's finger) until the month opens again.
  const [stripAtOpen, setStripAtOpen] = useState({ month, show: monthHasPlan(view) });
  if (stripAtOpen.month !== month) setStripAtOpen({ month, show: monthHasPlan(view) });
  const showPlanStrip =
    view.plan.expected !== null || (stripAtOpen.month === month && stripAtOpen.show);

  const envelope = (id: string): EnvelopeRow => {
    const row = view.groups.flatMap((g) => g.envelopes).find((e) => e.id === id);
    if (!row) throw new UserFacingError("Envelope not found");
    return row;
  };

  /** What these envelopes have left this month after a change, for its notice. */
  const leftIn = (after: BudgetData | null, ...envelopeIds: string[]) =>
    after ? envelopesLeft(after, month, envelopeIds) : null;

  /** Adds to an envelope's Assigned (negative takes back), within what is available and left. */
  const assignBy = async (envelopeId: string, amount: Cents) => {
    if (amount > view.assignable) {
      throw new UserFacingError(
        `Only ${formatCents(Math.max(0, view.assignable))} is available to assign in ${formatMonth(month)}.`,
      );
    }
    const remaining = givable(envelope(envelopeId));
    if (-amount > remaining) {
      throw new UserFacingError(`You can take back at most ${formatCents(remaining)}.`);
    }
    const after = await budget.change(
      (store) => store.adjustEnvelopeMonth(envelopeId, month, { assigned: amount }),
      (current) => withEnvelopeMonth(current, envelopeId, month, { assigned: amount }),
    );
    budget.notify(assignedNotice(envelope(envelopeId).name, amount), leftIn(after, envelopeId));
  };

  /**
   * The envelope's active goal and how it stands today (never on a card's
   * payment envelope): worked out from this month's envelope, whichever
   * month the page shows.
   */
  const goalOf = (row: EnvelopeRow) => {
    const goal = row.card ? null : activeGoal(data.goals, row.id);
    if (!goal) return null;
    const now = envelopeAsOf(envelopeHistories(data).get(row.id) ?? [], currentMonth());
    return { ...goal, progress: goalProgress(goal, now, todayIso()) };
  };

  /** When the envelope is due and how that repeats, or null for none. */
  const dueOf = (envelopeId: string) =>
    data.envelopes.find((e) => e.id === envelopeId)?.due ?? null;

  // Moves only in this month and later: a past move would change later months' Saved.
  const canMove = canMoveIn(month, currentMonth());
  const movable = (envelopeId: string) => (canMove ? movableFrom(envelope(envelopeId)) : 0);
  const savable = (envelopeId: string) => (canMove ? savableFrom(envelope(envelopeId)) : 0);

  /** Moves some of an envelope's Remaining into its own Saved (v0.73.0): a release the other way. */
  const moveToSaved = async (envelopeId: string, text: string) => {
    if (!canMove) {
      throw new UserFacingError("Money can be moved only in this month or a later one.");
    }
    const amount = requireCents(text);
    if (amount <= 0) throw new UserFacingError("Enter an amount above zero.");
    const most = savable(envelopeId);
    if (amount > most) {
      throw new UserFacingError(`You can move at most ${formatCents(most)}.`);
    }
    const after = await budget.change((store) =>
      store.adjustEnvelopeMonth(envelopeId, month, { released: -amount }),
    );
    budget.notify(`Moved ${formatCents(amount)} to Saved`, leftIn(after, envelopeId));
  };

  /** What Pay card fills in for a card's payment envelope; 0 = no Pay card. */
  const payable = (envelopeId: string) =>
    cardPaymentAmount(envelope(envelopeId), month, currentMonth());

  // After setup (v0.70.0): the assign notice shows in today's month until
  // Available to Assign is used up there, or it is dismissed; either way the
  // budget's setup is then done, for good.
  const assigning = data.household.setupStep === "assign" && month === currentMonth();
  const assignClosed = useRef(false);
  const closeAssign = async () => {
    if (assignClosed.current) return;
    assignClosed.current = true;
    await budget.change((store) => store.setSetupStep(householdId, "done"));
  };
  const used = assigning && assignDone(view.availableToAssign);
  useEffect(() => {
    if (used) void closeAssign().catch(() => (assignClosed.current = false));
    // closeAssign changes every render; `used` is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [used]);

  return {
    view,
    /** The month on screen ("YYYY-MM"). */
    month,
    /** The notice after setup to assign until Available to Assign is $0.00. */
    assignNotice: assigning && !used,
    /** Dismisses the assign notice for good. */
    dismissAssignNotice: closeAssign,
    /**
     * Groups and envelopes to show: only those in use this month, unless
     * toggled. `left` is the group's total left (shown when collapsed).
     */
    groups: visibleGroups(view, showUnused).map((group) => ({ ...group, left: groupLeft(group) })),
    /** The desktop month summary's lists: over Planned, Short, card debt not covered. */
    watch: monthWatchList(view),
    showUnused,
    toggleUnused: () => setShowUnused((show) => !show),
    monthLabel: formatMonth(month),
    /** Pay card's amount for a card's payment envelope (0 = no Pay card). */
    payable,
    /**
     * Pay card: the transaction form filled in with a payment to the card
     * (all of Available to pay), or null when there is nothing to pay.
     */
    cardPayment: (envelopeId: string): TransactionForm | null => {
      const row = envelope(envelopeId);
      const amount = payable(envelopeId);
      return row.card && amount > 0 ? cardPaymentForm(data, row.card.accountId, amount) : null;
    },
    previousHref: budgetHref(addMonths(month, -1)),
    nextHref: budgetHref(addMonths(month, 1)),

    /**
     * Ways to start this month's plan, or null if it had one when opened:
     * copy last month's Planned or Spent (empty lists when there is nothing
     * to copy), or upload a plan CSV.
     */
    planStart,
    /**
     * This month's plan against its Expected income (left and over; no limit
     * when not set) and the amounts to offer for it: last month's Expected
     * income, last month's income and the average of the last three months.
     */
    plan: view.plan,
    /** Whether the plan strip shows (see showPlanStrip above). */
    showPlanStrip,
    incomeSuggestions: suggestions,
    previousLabel: formatMonth(previous),

    /**
     * Sets this month's Expected income (typed, rounded to the cent); an
     * empty field clears it, so Planned has no limit. Display only: no other
     * number changes.
     */
    setExpectedIncome: async (text: string) => {
      const amount = text.trim() === "" ? null : amountTyped(text, "Expected income");
      if (amount === view.plan.expected) return;
      await budget.change(
        (store) => store.setExpectedIncome(householdId, month, amount),
        (current) => withExpectedIncome(current, month, amount),
      );
    },
    /** Sets this month's Expected income to one of the suggested amounts. */
    pickExpectedIncome: async (amount: Cents) => {
      await budget.change(
        (store) => store.setExpectedIncome(householdId, month, amount),
        (current) => withExpectedIncome(current, month, amount),
      );
    },

    /** Stops offering ways to start the plan (after an upload). */
    planStarted: () => setOffer({ month, show: false }),

    /** Fills this month's Planned (where still $0.00) from last month's Planned or Spent. */
    copyPlan: async (source: PlanSource) => {
      const rows = planStart?.[source] ?? [];
      if (rows.length === 0)
        throw new UserFacingError(`Nothing to copy from ${formatMonth(previous)}.`);
      await budget.change(
        (store) => store.setPlannedAmounts(householdId, month, rows),
        (current) =>
          rows.reduce(
            (next, row) => withEnvelopeMonth(next, row.envelopeId, month, { planned: row.planned }),
            current,
          ),
      );
      setOffer({ month, show: false });
      budget.notify(`Plan copied to ${countOf(rows.length, "envelope")}`);
    },

    /**
     * What an envelope's row shows for its due date this month ("Due 15th",
     * "Next Jan 15" when not due; soon from 3 days before through the day in
     * the current month), or null.
     */
    due: (envelopeId: string) => dueLabel(dueOf(envelopeId), month, todayIso()),
    dueOf,
    /**
     * Sets when the envelope is due and how that repeats; null clears it.
     * Display only: no other number changes.
     */
    setDue: async (envelopeId: string, due: DueRule | null) => {
      if (sameDue(due, dueOf(envelopeId))) return;
      await budget.change(
        (store) => store.setDue(envelopeId, due),
        (current) => withDue(current, envelopeId, due),
      );
    },

    /** The groups an envelope can move to, in order (never the card group). */
    allGroups: envelopeGroups(data).map(({ id, name }) => ({ id, name })),

    /** What the envelope sheet shows; null once the envelope is gone (deleted). */
    detail: (envelopeId: string) => {
      const group = view.groups.find((g) => g.envelopes.some((e) => e.id === envelopeId));
      const row = group?.envelopes.find((e) => e.id === envelopeId);
      if (!group || !row) return null;
      return {
        row,
        groupId: group.id,
        groupName: group.name,
        plan: planCheck(row),
        parts: remainingParts(row),
        activity: envelopeActivity(data, envelopeId, month),
        goal: goalOf(row),
      };
    },

    /**
     * Sets the envelope's goal: an amount (typed, rounded to the cent) to have
     * by a date (today or later). Display only: no other number changes.
     */
    setGoal: async (envelopeId: string, amountText: string, date: string) => {
      const amount = roundMoney(amountText);
      if (amount === null) throw new UserFacingError("Goal: enter an amount like 1200.00");
      const goal = checkGoalDetails({ amount, date }, todayIso());
      await budget.change((store) => store.setGoal(householdId, envelopeId, goal));
      budget.notify("Goal set");
    },
    /** Archives a met goal: kept, no longer shown. */
    archiveGoal: async (goalId: string) => {
      await budget.change((store) => store.archiveGoal(goalId));
      budget.notify("Goal archived");
    },
    deleteGoal: async (goalId: string) => {
      await budget.change((store) => store.deleteGoal(goalId));
      budget.notify("Goal deleted");
    },

    /**
     * Adds to Assigned (negative takes money back). Used where there is no
     * Assigned cell to edit: a card's payment envelope.
     */
    assign: async (envelopeId: string, text: string) => {
      const amount = requireCents(text);
      if (amount === 0) return;
      await assignBy(envelopeId, amount);
    },

    /**
     * Every envelope (unused ones too, payment envelopes included), in group
     * order, for the Available to Assign dialog's picker.
     */
    assignChoices: view.groups.flatMap((group) =>
      group.envelopes.map((row) => ({ id: row.id, name: row.name, group: group.name, row })),
    ),

    /**
     * From the Available to Assign card: adds an amount (above zero) to an
     * envelope's Assigned, or with `takeBack` returns it to Available to Assign.
     */
    assignFromAvailable: async (envelopeId: string, text: string, takeBack: boolean) => {
      if (!envelopeId) throw new UserFacingError("Choose an envelope.");
      const amount = requireCents(text);
      if (amount <= 0) throw new UserFacingError("Enter an amount above zero.");
      await assignBy(envelopeId, takeBack ? -amount : amount);
    },

    /**
     * How much can be moved out of an envelope this month (tapping what is
     * left opens the move dialog); 0 in past months and for card payment envelopes.
     */
    movable,

    /** How much can be moved into the envelope's own Saved; 0 in past months and for cards. */
    savable,
    moveToSaved,

    /**
     * Where money moved out of an envelope can go: Available to Assign, then
     * every other envelope (payment envelopes included), in group order.
     */
    moveChoices: (fromId: string) =>
      view.groups.flatMap((group) =>
        group.envelopes
          .filter((row) => row.id !== fromId)
          .map((row) => ({ id: row.id, name: row.name, group: group.name, row })),
      ),

    /**
     * Moves an amount out of an envelope by lowering its Assigned, into
     * another envelope's Assigned or back to Available to Assign, or into
     * its own Saved, which leaves Assigned as it is. Never below $0.00 left.
     */
    moveFromEnvelope: async (fromId: string, toId: string, text: string) => {
      if (!canMove) {
        throw new UserFacingError("Money can be moved only in this month or a later one.");
      }
      if (!toId) throw new UserFacingError("Choose where to move it.");
      if (toId === TO_SAVED) return moveToSaved(fromId, text);
      if (toId === fromId) throw new UserFacingError("Choose a different envelope.");
      const amount = requireCents(text);
      if (amount <= 0) throw new UserFacingError("Enter an amount above zero.");
      const most = movable(fromId);
      if (amount > most) {
        throw new UserFacingError(`You can move at most ${formatCents(most)}.`);
      }
      if (toId === TO_AVAILABLE) {
        const after = await budget.change(
          (store) => store.adjustEnvelopeMonth(fromId, month, { assigned: -amount }),
          (current) => withEnvelopeMonth(current, fromId, month, { assigned: -amount }),
        );
        budget.notify(`Moved ${formatCents(amount)} to Available to Assign`, leftIn(after, fromId));
        return;
      }
      envelope(toId);
      const after = await budget.change(
        (store) => store.moveBetweenEnvelopes(fromId, toId, month, amount),
        (current) =>
          withEnvelopeMonth(
            withEnvelopeMonth(current, fromId, month, { assigned: -amount }),
            toId,
            month,
            { assigned: amount },
          ),
      );
      budget.notify(
        `Moved ${formatCents(amount)} to ${envelope(toId).name}`,
        leftIn(after, fromId, toId),
      );
    },

    /** Moves money from this envelope's Saved into Remaining. */
    release: async (envelopeId: string, text: string) => {
      const amount = requireCents(text);
      const saved = Math.max(0, envelope(envelopeId).saved);
      if (amount <= 0) throw new UserFacingError("Enter an amount above zero to release.");
      if (amount > saved) throw new UserFacingError(`Only ${formatCents(saved)} is saved.`);
      const after = await budget.change((store) =>
        store.adjustEnvelopeMonth(envelopeId, month, { released: amount }),
      );
      budget.notify(`Released ${formatCents(amount)} from Saved`, leftIn(after, envelopeId));
    },

    /**
     * Sets this month's Planned (typed in the row; rounded to the cent).
     * Planned is a forecast only: nothing else changes. With an Expected
     * income set, raising it may use at most what is left to plan.
     */
    setPlanned: async (envelopeId: string, text: string) => {
      const planned = amountTyped(text, "Planned");
      const row = envelope(envelopeId);
      if (planned === row.planned) return;
      if (!plannedRaiseAllowed(view.plan, row.planned, planned, row.card !== null)) {
        throw new UserFacingError(
          `Only ${formatCents(Math.max(0, view.plan.left ?? 0))} left to plan in ${formatMonth(month)}.`,
        );
      }
      await budget.change(
        (store) => store.setPlanned(householdId, envelopeId, month, planned),
        (current) => withEnvelopeMonth(current, envelopeId, month, { planned }),
      );
    },

    /**
     * Sets this month's Assigned to a new total, typed or worked out on the
     * number pad ("250", or "120.00 + 50" to add). The difference comes
     * from, or goes back to, Available to Assign.
     */
    setAssigned: async (envelopeId: string, text: string, announce = false) => {
      const row = envelope(envelopeId);
      const change = assignedTyped(text, row.assigned) - row.assigned;
      if (change === 0) return;
      if (change > view.assignable) {
        throw new UserFacingError(
          `Only ${formatCents(Math.max(0, view.assignable))} available to assign.`,
        );
      }
      // Remaining = Assigned + Released − Spent may not drop below zero, nor
      // below what a later month already released from Saved (see givable).
      if (row.remaining + change < 0 || -change > givable(row)) {
        const lowest = formatCents(Math.max(0, row.assigned - givable(row)));
        const reason =
          row.later && givable(row) < Math.max(0, row.remaining)
            ? `${formatMonth(row.later.month)} already released some of it from Saved`
            : row.released < 0
              ? "Some is already spent or moved to Saved"
              : "Some is already spent";
        throw new UserFacingError(`${reason}: Assigned can go no lower than ${lowest}.`);
      }
      const after = await budget.change(
        (store) => store.adjustEnvelopeMonth(envelopeId, month, { assigned: change }),
        (current) => withEnvelopeMonth(current, envelopeId, month, { assigned: change }),
      );
      if (announce) budget.notify(assignedNotice(row.name, change), leftIn(after, envelopeId));
    },

    addEnvelope: async (groupId: string, name: string) => {
      const envelopeName = requireName(name, "Envelope name");
      const siblings = data.envelopes.filter((e) => e.groupId === groupId);
      await budget.change((store) =>
        store.addEnvelope(householdId, groupId, envelopeName, nextPosition(siblings)),
      );
      budget.notify(`Added ${envelopeName}`);
    },

    ...envelopeEdits(budget, data),

    deleteEnvelope: async (envelopeId: string) => {
      const name = data.envelopes.find((e) => e.id === envelopeId)?.name ?? "Envelope";
      await budget.change((store) => store.deleteEnvelope(envelopeId));
      budget.notify(`Deleted ${name}`);
    },

    /** A transaction tapped in an envelope sheet, to edit; undefined once it is gone. */
    transaction: (id: string) => data.transactions.find((tx) => tx.id === id),
  };
}
