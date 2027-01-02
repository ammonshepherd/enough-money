import { useEffect, useState } from "react";
import { copySetup } from "../models/budgetCopy";
import type { HouseholdMember, NewBudget } from "../models/household";
import { currentMonth } from "../models/month";
import { routeHref } from "../models/routes";
import type { BudgetData, IsoDate } from "../models/types";
import type { Budget } from "./useBudget";

/**
 * Manage → Budgets (v0.77.0): opening, making and deleting budgets. Each
 * ends on the Budget page in today's month, since the page that was open
 * (an account, an envelope) belongs to the budget left behind. `data` is
 * the open budget, null before there is one.
 */
export function useBudgets(budget: Budget, data: BudgetData | null) {
  /** Opens a budget on this device and goes to its Budget page; `notice` says what happened. */
  const open = async (householdId: string, notice: string) => {
    const opened = budget.openBudget(householdId);
    window.location.hash = routeHref("budget", currentMonth());
    await opened;
    window.scrollTo(0, 0);
    budget.notify(notice);
  };
  const create = async (input: NewBudget) => {
    await open(await budget.createBudget(input), `${input.name.trim()} created`);
  };

  return {
    open,

    /** From scratch (the setup steps follow), or from a backup file. */
    create,

    /**
     * From the open budget's setup and its balances the morning of
     * `startsOn` (budgetCopy.ts). Both are read afresh, so a change made on
     * another device meanwhile counts.
     */
    copy: async (input: Omit<NewBudget, "backup" | "toAssign">, startsOn: IsoDate) => {
      if (!data) throw new Error("There is no budget to copy");
      const { id } = data.household;
      const [backup, fresh] = await budget.query((store) =>
        Promise.all([store.exportBackup(id), store.load(id)]),
      );
      await create({
        ...input,
        backup: copySetup(backup, fresh ?? data, startsOn),
        toAssign: true,
      });
    },

    /** Deletes the open budget for everyone; the newest one left opens. */
    remove: async () => {
      if (!data) throw new Error("There is no budget to delete");
      await budget.query((store) => store.deleteBudget(data.household.id));
      window.location.hash = routeHref("budget", currentMonth());
      await budget.reload();
      budget.notify(`${data.household.name} deleted`);
    },
  };
}

/** The open budget's other people, whom a new budget can be shared with; empty until loaded. */
export function useOtherPeople(
  budget: Budget,
  data: BudgetData | null,
  userId: string | null,
): HouseholdMember[] {
  const { query } = budget;
  const householdId = data?.household.id ?? null;
  const [others, setOthers] = useState<HouseholdMember[]>([]);
  useEffect(() => {
    if (householdId === null) return;
    let active = true;
    query((store) => store.loadPeople(householdId)).then(
      ({ members }) => active && setOthers(members.filter((m) => m.userId !== userId)),
      // Not being able to list them must not stand in the way of a new budget.
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [query, householdId, userId]);
  return others;
}
