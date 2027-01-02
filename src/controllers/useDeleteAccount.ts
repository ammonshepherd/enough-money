import { useCallback, useEffect, useState } from "react";
import { browserStorage } from "../models/collapsedGroups";
import type { DataStore } from "../models/dataStore";
import {
  backupsGoneBy,
  budgetChoices,
  forgetPerson,
  startingPlan,
  type AccountBudget,
  type BudgetChoice,
  type BudgetPlan,
} from "../models/deleteAccount";
import { messageOf } from "./errors";
import type { Budget } from "./useBudget";

/** Deletes the signed-in person's account; rejects, with nothing changed, when it can't. */
export type DeleteAccount = (password: string, choices: BudgetChoice[]) => Promise<void>;

/**
 * Deleting the account (v0.79.0), kept by the app's frame since the pages
 * are gone once it succeeds. `backupsBy` is then the day the backup copies
 * are gone by, for the last screen, until it is dismissed.
 */
export function useAccountDeletion(store: DataStore) {
  const [backupsBy, setBackupsBy] = useState<string | null>(null);
  const deleteAccount = useCallback(
    async (userId: string, password: string, choices: BudgetChoice[]) => {
      // Set first: signing out shows the next screen before this resolves.
      setBackupsBy(backupsGoneBy());
      try {
        await store.deleteAccount(password, choices);
      } catch (error) {
        setBackupsBy(null);
        throw error;
      }
      forgetPerson(browserStorage(), userId);
    },
    [store],
  );
  const dismiss = useCallback(() => setBackupsBy(null), []);
  return { backupsBy, deleteAccount, dismiss };
}

/**
 * Signs out and cleans this device when the account turns out to be deleted
 * on another one. Asked only when the person has no budget, as they would
 * then seem to.
 */
export function useAccountGone(store: DataStore, userId: string, noBudget: boolean): void {
  useEffect(() => {
    if (!noBudget) return;
    store
      .accountGone()
      .then(async (gone) => {
        if (!gone) return;
        await store.signOut();
        forgetPerson(browserStorage(), userId);
      })
      // Offline, say: the page to name a budget stays.
      .catch(() => undefined);
  }, [store, userId, noBudget]);
}

/** The Delete account page: the person's budgets, and what is to happen to each. */
export function useDeleteAccountPage(budget: Budget) {
  const { query } = budget;
  const [budgets, setBudgets] = useState<AccountBudget[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState<Record<string, BudgetPlan>>({});

  // Read afresh: someone may have joined since the app loaded.
  useEffect(() => {
    let active = true;
    query(async (store) => {
      const userId = (await store.getSession())?.userId;
      const mine = await store.listBudgets();
      return Promise.all(
        mine.map(async ({ id, name, role, people }) => ({
          id,
          name,
          role,
          others:
            people > 1
              ? (await store.loadPeople(id)).members.filter((m) => m.userId !== userId)
              : [],
        })),
      );
    }).then(
      (loaded) => active && setBudgets(loaded),
      (problem: unknown) => active && setError(messageOf(problem)),
    );
    return () => {
      active = false;
    };
  }, [query]);

  return {
    /** Null until loaded. */
    budgets,
    error,
    planOf: (b: AccountBudget): BudgetPlan => plans[b.id] ?? startingPlan(b),
    setPlan: (b: AccountBudget, change: Partial<BudgetPlan>) =>
      setPlans((all) => ({ ...all, [b.id]: { ...(all[b.id] ?? startingPlan(b)), ...change } })),
    /** What to send, or null while a budget still needs its choice or its name. */
    choices: budgets && budgetChoices(budgets, plans),
  };
}
