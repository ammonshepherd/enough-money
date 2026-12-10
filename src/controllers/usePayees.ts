import { useMemo } from "react";
import {
  applyPayeeMerge,
  cleanPayeeName,
  findPayee,
  payeeKey,
  payeeUseCounts,
  planPayeeMerge,
  sortPayees,
  type Payee,
  type PayeeMerge,
} from "../models/payees";
import type { BudgetData } from "../models/types";
import type { Budget } from "./useBudget";
import { countOf } from "../models/notices";

/** A saved payee with how many transactions carry its name. */
export interface PayeeRow extends Payee {
  uses: number;
}

/** What renaming a payee would do, so the page can ask first when it merges. */
export interface RenamePlan {
  name: string;
  /** The other payee that already has the name (ignoring case): the two merge. */
  mergeInto: PayeeRow | null;
}

/** What merging payees would do, so the page can say it before it is done. */
export interface MergePlan extends PayeeMerge {
  payees: PayeeRow[];
  keep: PayeeRow;
  /** How many transactions will carry the name. */
  uses: number;
}

/** Manage → Payees: the household's saved payees, renamed, merged and deleted. */
export function usePayees(budget: Budget, data: BudgetData) {
  const rows = useMemo(() => {
    const counts = payeeUseCounts(data.transactions);
    return sortPayees(data.payees).map((p): PayeeRow => ({
      ...p,
      uses: counts.get(payeeKey(p.name)) ?? 0,
    }));
  }, [data]);

  return {
    payees: rows,

    /** Payees whose name contains the typed text (ignoring case); all when blank. */
    filter: (typed: string): PayeeRow[] => {
      const query = payeeKey(typed);
      return query ? rows.filter((p) => payeeKey(p.name).includes(query)) : rows;
    },

    /** Checks the new name; throws a message to show when it cannot be used. */
    planRename: (payeeId: string, name: string): RenamePlan => {
      const clean = cleanPayeeName(name);
      const other = findPayee(rows, clean, payeeId) as PayeeRow | undefined;
      return { name: clean, mergeInto: other ?? null };
    },

    /** Renames it on its transactions too; a name in use merges the two payees. */
    renamePayee: async (payeeId: string, name: string) => {
      const clean = cleanPayeeName(name);
      await budget.change(
        (store) => store.renamePayee(payeeId, clean),
        (d) =>
          findPayee(d.payees, clean, payeeId)
            ? d
            : { ...d, payees: d.payees.map((p) => (p.id === payeeId ? { ...p, name: clean } : p)) },
      );
      budget.notify(`Renamed to ${clean}`);
    },

    /**
     * Checks a merge of these payees into `name`; throws a message to show
     * when it cannot be done. `uses` counts every transaction that will take
     * the name (including any already spelled so).
     */
    planMerge: (payeeIds: string[], name: string): MergePlan => {
      const merge = planPayeeMerge(rows, payeeIds, name);
      const keys = new Set([...merge.payees.map((p) => payeeKey(p.name)), payeeKey(merge.name)]);
      const uses = data.transactions.filter((t) => keys.has(payeeKey(t.payee))).length;
      return { ...merge, payees: merge.payees as PayeeRow[], keep: merge.keep as PayeeRow, uses };
    },

    /** Merges the payees into one named `name`, on their transactions too. */
    mergePayees: async (payeeIds: string[], name: string) => {
      const merge = planPayeeMerge(data.payees, payeeIds, name);
      await budget.change(
        (store) => store.mergePayees(payeeIds, merge.name),
        (d) => ({ ...d, ...applyPayeeMerge(merge, d.payees, d.transactions) }),
      );
      budget.notify(`${countOf(payeeIds.length, "payee")} merged into ${merge.name}`);
    },

    /** Takes it off the list only: its transactions keep their payee. */
    deletePayee: async (payeeId: string) => {
      await budget.change(
        (store) => store.deletePayee(payeeId),
        (d) => ({ ...d, payees: d.payees.filter((p) => p.id !== payeeId) }),
      );
      budget.notify("Payee deleted");
    },
  };
}
