import { useMemo, useState } from "react";
import { openingBalanceFromEntry } from "../models/accounts";
import { UserFacingError } from "../models/dataStore";
import { parseCents, type Cents } from "../models/money";
import { todayIso } from "../models/month";
import {
  finishProblem,
  latestStatement,
  reconciledBalanceOn,
  rowsToReconcile,
  statementHints,
  statementName,
  statementStartProblem,
  statementStatus,
} from "../models/statements";
import { countOf } from "../models/notices";
import type { BudgetData } from "../models/types";
import type { Budget } from "./useBudget";

/**
 * Reconciling one account to a bank statement (statements.ts), in one
 * sheet (the desktop panel): the statement's end date and ending balance
 * (a card's as the amount owed, as the account form takes it), the rows not
 * reconciled yet up to that date to tick, and the difference, updated as
 * rows are ticked. Finish saves the ticks and the statement together, only
 * at a $0.00 difference; Cancel saves nothing. The latest statement can be
 * undone here too.
 */
export function useStatementReconcile(budget: Budget, data: BudgetData, accountId: string) {
  const account = data.accounts.find((a) => a.id === accountId) ?? null;
  const isCard = account?.type === "credit_card";
  const [endDate, setEndDate] = useState(todayIso);
  const [balanceText, setBalanceText] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  const startProblem = statementStartProblem(data, accountId, endDate);
  const rows = useMemo(
    () => (startProblem ? [] : rowsToReconcile(data, accountId, endDate)),
    [data, accountId, endDate, startProblem],
  );
  // Ticks on rows the date no longer shows don't count (they come back with it).
  const tickedShown = useMemo(() => {
    const shownIds = new Set(rows.map((r) => r.id));
    return new Set([...ticked].filter((id) => shownIds.has(id)));
  }, [ticked, rows]);

  const entered = balanceText.trim() === "" ? null : parseCents(balanceText);
  /** The statement's balance, signed like the account's (null until typed). */
  const balance: Cents | null =
    entered === null || !account ? null : openingBalanceFromEntry(account.type, entered);
  const reconciled =
    account && !startProblem
      ? reconciledBalanceOn(account, data.transactions, endDate, tickedShown)
      : null;
  /** Statement − reconciled, as entered (a card's in amount owed); null until both are known. */
  const difference =
    balance === null || reconciled === null
      ? null
      : isCard
        ? reconciled - balance
        : balance - reconciled;

  const latest = latestStatement(data, accountId);
  const hints = useMemo(
    () =>
      startProblem
        ? null
        : statementHints(
            data,
            accountId,
            endDate,
            balance === null || reconciled === null ? null : balance - reconciled,
            tickedShown,
          ),
    [data, accountId, endDate, startProblem, balance, reconciled, tickedShown],
  );

  return {
    account,
    isCard,
    endDate,
    setEndDate,
    balanceText,
    setBalanceText,
    /** Why the date cannot start a statement (before the account opened, not after the latest one…). */
    startProblem,
    /** The balance typed is not an amount. */
    badBalance: balanceText.trim() !== "" && entered === null,
    rows,
    ticked: tickedShown as ReadonlySet<string>,
    toggle: (id: string) =>
      setTicked((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    tickAll: () => setTicked(new Set(rows.map((r) => r.id))),
    untickAll: () => setTicked(new Set()),
    /** The statement's balance as entered (a card's as owed); null until typed. */
    statement: balance === null ? null : entered,
    /** The reconciled balance on the end date with the ticked rows, as entered (a card's as owed). */
    reconciled: reconciled === null ? null : isCard ? -reconciled : reconciled,
    difference,
    canFinish: difference === 0 && startProblem === null,
    /** Why the numbers may not match, and rows that would make them (v0.68.0); null while the date can't start a statement. */
    hints,
    /** Ticks the rows a suggestion names. */
    tickRows: (ids: readonly string[]) => setTicked((current) => new Set([...current, ...ids])),
    /** Takes the reconciled mark off rows a suggestion names (ones no finished statement matched). */
    unreconcile: async (ids: readonly string[]) => {
      const marked = new Set(ids);
      await budget.change(
        async (store) => {
          await store.setReconciled([...ids], false);
        },
        (d) => ({
          ...d,
          transactions: d.transactions.map((t) =>
            marked.has(t.id) ? { ...t, reconciled: false } : t,
          ),
        }),
      );
      budget.notify(`${countOf(ids.length, "row")} marked unreconciled`);
    },
    /** Marks the ticked rows reconciled and saves the statement, all or nothing. */
    finish: async () => {
      if (balance === null) throw new UserFacingError("Enter the statement's ending balance");
      const ids = [...tickedShown];
      const problem = finishProblem(data, accountId, endDate, balance, ids);
      if (problem) throw new UserFacingError(problem);
      const marked = new Set(ids);
      await budget.change(
        async (store) => {
          await store.finishStatement(accountId, endDate, balance, ids);
        },
        (d) => ({
          ...d,
          transactions: d.transactions.map((t) =>
            marked.has(t.id) ? { ...t, reconciled: true } : t,
          ),
          statements: [...d.statements, { id: "pending", accountId, endDate, balance }],
        }),
      );
      budget.notify(`Matched ${statementName({ endDate })}`);
    },

    /** The account's latest statement and whether it still matches (null: none yet). */
    latest: statementStatus(data, accountId),
    /** Removes the latest statement; its rows keep their reconciled mark. */
    undoLatest: async () => {
      if (!latest) return;
      await budget.change(
        async (store) => {
          await store.undoStatement(latest.id);
        },
        (d) => ({ ...d, statements: d.statements.filter((s) => s.id !== latest.id) }),
      );
      budget.notify(`Undid ${statementName(latest)}`);
    },
  };
}
