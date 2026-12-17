/**
 * First-time setup (v0.70.0, `docs/proposals/onboarding.md`): a one-time
 * walk-through for a brand-new budget, shown as an overlay right after the
 * budget is named. Plan first, real money after: Expected income, the
 * envelopes, Planned, then accounts. Where a budget is in it is kept with
 * the household (`Household.setupStep`), so it never shows again once
 * finished or cancelled, on any device. Its screens use the same changes
 * as the rest of the app; nothing here changes budget math.
 */
import type { MonthPlanView } from "./budgetMath";
import type { Cents } from "./money";
import type { BudgetData } from "./types";

/** The overlay's screens, in order. */
export const SETUP_SCREENS = ["income", "envelopes", "plan", "accounts"] as const;
export type SetupScreen = (typeof SETUP_SCREENS)[number];

/** Whether the setup overlay shows: only for a new budget, until finished or cancelled. */
export const showSetup = (data: BudgetData) => data.household.setupStep === "setup";

/**
 * Whether a screen is filled in, so Next (or Finish) can be tapped: no
 * step is left empty. `plan` is this month's plan, card payment envelopes
 * left out (see monthPlanView).
 */
export function screenReady(screen: SetupScreen, data: BudgetData, plan: MonthPlanView): boolean {
  switch (screen) {
    case "income":
      return (plan.expected ?? 0) > 0;
    case "envelopes":
      return data.envelopes.some((e) => e.cardAccountId === null);
    case "plan":
      // An envelope may stay at $0.00; Left to plan must be used up.
      return plan.left === 0;
    case "accounts":
      return data.accounts.some((a) => a.closedAt === null);
  }
}

/** What each screen asks, shared with the help page (Manage → Getting Started). */
export const SETUP_TEXT: Record<SetupScreen, { title: string; what: string }> = {
  income: {
    title: "Expected income",
    what: "How much money do you expect to earn this month? Count every paycheck and any other income.",
  },
  envelopes: {
    title: "Your envelopes",
    what: "Envelopes are what you spend money on. Rename these, delete the ones you don’t need and add your own. Use the arrows to put them in order.",
  },
  plan: {
    title: "Plan where it goes",
    what: "Type how much each envelope needs this month, until Left to plan is $0.00. An envelope you don’t need this month can stay at $0.00.",
  },
  accounts: {
    title: "Your accounts",
    what: "Add your checking account with today’s balance, then any other accounts: savings, credit cards (with what you owe today) or loans to track.",
  },
};

/**
 * Whether the assign notice (after setup) is done with: Available to Assign
 * is used up in today's month. A budget whose setup is finished shows it
 * until then, or until dismissed.
 */
export const assignDone = (availableToAssign: Cents) => availableToAssign === 0;

/** One group and its envelopes, top first, for moving with the arrows. */
export interface GroupOrder {
  id: string;
  envelopeIds: string[];
}

/**
 * Where an envelope goes one step up (-1) or down (1): within its group, or
 * past the group's end into the next one (the bottom of the group above
 * going up, the top of the group below going down). Null at the very top
 * or bottom. Returns the group it ends in and that group's new order.
 */
export function envelopeStep(
  groups: GroupOrder[],
  envelopeId: string,
  direction: -1 | 1,
): { groupId: string; envelopeIds: string[] } | null {
  const at = groups.findIndex((g) => g.envelopeIds.includes(envelopeId));
  if (at < 0) return null;
  const ids = groups[at]!.envelopeIds;
  const index = ids.indexOf(envelopeId);
  const target = index + direction;
  if (target >= 0 && target < ids.length) {
    const next = [...ids];
    next[index] = ids[target]!;
    next[target] = envelopeId;
    return { groupId: groups[at]!.id, envelopeIds: next };
  }
  const neighbour = groups[at + direction];
  if (!neighbour) return null;
  return {
    groupId: neighbour.id,
    envelopeIds:
      direction < 0
        ? [...neighbour.envelopeIds, envelopeId]
        : [envelopeId, ...neighbour.envelopeIds],
  };
}

/** A group one step up (-1) or down (1) in `ids`; null at either end. */
export function groupStep(ids: string[], groupId: string, direction: -1 | 1): string[] | null {
  const index = ids.indexOf(groupId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= ids.length) return null;
  const next = [...ids];
  next[index] = ids[target]!;
  next[target] = groupId;
  return next;
}
