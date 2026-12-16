import { useState } from "react";
import { UserFacingError } from "../models/dataStore";
import { currentMonth } from "../models/month";
import {
  SETUP_SCREENS,
  envelopeStep,
  groupStep,
  screenReady,
  type GroupOrder,
} from "../models/setup";
import type { BudgetData } from "../models/types";
import type { Budget } from "./useBudget";
import { useAccountsPage } from "./useAccountsPage";
import { useBudgetPage } from "./useBudgetPage";
import { useEnvelopeGroups } from "./useEnvelopeGroups";

/**
 * The setup overlay (v0.70.0, see setup.ts): which screen shows, Back and
 * Next, and the changes each screen makes, saved as they are made (so Back
 * shows them filled in). It works in today's month and reuses the Budget
 * page's, Manage → Envelopes' and Accounts' own changes.
 */
export function useSetup(budget: Budget, data: BudgetData) {
  const month = currentMonth();
  const page = useBudgetPage(budget, data, month);
  const groupsPage = useEnvelopeGroups(budget, data);
  const accounts = useAccountsPage(budget, data, month);
  const [index, setIndex] = useState(0);
  const screen = SETUP_SCREENS[index]!;
  const householdId = data.household.id;

  // The user's own groups and envelopes: a card's payment envelopes (added
  // on the last screen, seen after going Back) stay out of the plan.
  const groups = groupsPage.groups.filter((g) => g.id !== groupsPage.cardGroupId);
  const order: GroupOrder[] = groups.map((g) => ({
    id: g.id,
    envelopeIds: g.envelopes.map((e) => e.id),
  }));

  return {
    month,
    screen,
    index,
    count: SETUP_SCREENS.length,
    /** No screen may be left empty (screenReady). */
    ready: screenReady(screen, data, page.view.plan),
    plan: page.view.plan,
    groups,
    /** This month's rows, by group, for the plan screen (no card payment envelopes). */
    planGroups: page.view.groups.filter((g) => !g.cards),
    accounts,

    back: () => setIndex((i) => Math.max(0, i - 1)),
    next: () => setIndex((i) => Math.min(SETUP_SCREENS.length - 1, i + 1)),
    /** The last screen's Finish: on to the Budget page and its assign notice. */
    finish: async () => {
      await budget.change((store) => store.setSetupStep(householdId, "assign"));
      budget.notify("Your budget is set up");
    },
    /** Cancel setup (first screen only): the Budget page as any month starts, never again. */
    cancel: async () => {
      await budget.change((store) => store.setSetupStep(householdId, "done"));
    },

    setExpectedIncome: page.setExpectedIncome,
    setPlanned: page.setPlanned,

    addGroup: groupsPage.addGroup,
    renameGroup: groupsPage.renameGroup,
    addEnvelope: page.addEnvelope,
    renameEnvelope: page.renameEnvelope,
    deleteEnvelope: page.deleteEnvelope,

    /** Takes back an account added by mistake (only during setup). */
    removeAccount: async (accountId: string) => {
      const name = data.accounts.find((a) => a.id === accountId)?.name ?? "Account";
      await budget.change((store) => store.removeSetupAccount(accountId));
      budget.notify(`Removed ${name}`);
    },

    /** Deletes a group with its envelopes (a new budget's have no history). */
    deleteGroup: async (groupId: string) => {
      const group = groups.find((g) => g.id === groupId);
      if (!group) throw new UserFacingError("Group not found");
      await budget.change(async (store) => {
        for (const envelope of group.envelopes) await store.deleteEnvelope(envelope.id);
        await store.deleteGroup(groupId);
      });
      budget.notify(`Deleted ${group.name}`);
    },

    /** Moves a group one place up (-1) or down (1). */
    moveGroup: async (groupId: string, direction: -1 | 1) => {
      const ids = groupStep(
        groups.map((g) => g.id),
        groupId,
        direction,
      );
      if (ids) await groupsPage.reorderGroups(ids);
    },

    /** Moves an envelope one place up or down, on into the next group at a group's end. */
    moveEnvelope: async (envelopeId: string, direction: -1 | 1) => {
      const step = envelopeStep(order, envelopeId, direction);
      if (!step) return;
      const envelope = data.envelopes.find((e) => e.id === envelopeId);
      if (envelope && envelope.groupId !== step.groupId) {
        await budget.change(async (store) => {
          await store.moveEnvelope(envelopeId, step.groupId, step.envelopeIds.length);
          await store.reorderEnvelopes(step.groupId, step.envelopeIds);
        });
      } else {
        await groupsPage.reorderEnvelopes(step.groupId, step.envelopeIds);
      }
    },
  };
}

export type Setup = ReturnType<typeof useSetup>;
