import { useMemo, useState } from "react";
import {
  accountFigures,
  accountHistory,
  activityBalance,
  activityMonth,
  activityRow,
  allAccountsHistory,
  daysByMonth,
  firstRows,
  selectionTotal,
} from "../models/activity";
import {
  batchChange,
  batchExclusion,
  cleanPayee,
  importedCount,
  moveTargets,
  type BatchAction,
} from "../models/batchEdits";
import {
  batchShortfalls,
  buildBudgetMonth,
  isToReview,
  transactionsToReview,
  type BatchShortfall,
} from "../models/budgetMath";
import { inflowsMatchingRules } from "../models/incomeRules";
import type { PickerOption } from "../models/envelopeSearch";
import { addMonths, formatMonth, monthOf, todayIso, type Month } from "../models/month";
import { formatCents, type Cents } from "../models/money";
import { batchEnvelopesLeft, countOf } from "../models/notices";
import { payeeUseCounts, suggestPayees } from "../models/payees";
import { accountsHref } from "../models/routes";
import { changesStatement, statementNote, statementWarning } from "../models/statements";
import { sortTags } from "../models/tags";
import {
  addFilter,
  filterFromValue,
  filterLabel,
  filterValue,
  findRows,
  foundTotal,
  regroupDays,
  searchChoices,
  DEFAULT_SORT,
  SORT_KEYS,
  sortBy,
  sortRows,
  sortsByDate,
  type SearchFilter,
  type Sort,
  type SortDirection,
  type SortKey,
} from "../models/transactionSearch";
import { mergeChanges, planMerge, voidedCopy } from "../models/transactionMerge";
import type { BudgetData, Transaction } from "../models/types";
import type { Budget } from "./useBudget";
import { addNamedTag } from "./useTags";

const NOTHING: ReadonlySet<string> = new Set();

/** What a batch action would do to the ticked rows, shown before it is confirmed. */
export interface BatchPlan {
  /** The rows it would change (the basic ones). */
  ready: Transaction[];
  /** Their amounts added up, signed. */
  total: Cents;
  /** Ticked rows that are not basic for this action, and why. */
  excluded: { tx: Transaction; reason: string }[];
  /** What it would leave short (budgetMath.ts batchShortfalls), named. */
  shortfalls: {
    /** The envelope's name, or "Available to Assign". */
    name: string;
    month: Month;
    short: Cents;
    /** The ready rows taking that money; unticking them fixes it. */
    transactionIds: string[];
  }[];
  /** Delete: ready rows from a bank file, which the next import will not add again. */
  imported: number;
  /** Set when a finished bank statement covers some ready rows (statements.ts statementNote). */
  statementNote: string | null;
}

/** What merging the ticked rows would do (transactionMerge.ts), shown before it is confirmed. */
export type MergeView =
  | { ok: false; reason: string }
  | {
      ok: true;
      /** The transaction kept, as it is now and after the merge. */
      keep: Transaction;
      merged: Transaction;
      /** What the kept one will be given, as its row shows it ("Groceries", "Income", "Uncategorized"…). */
      mergedCategory: string;
      /** The others, which the merge voids. */
      voided: Transaction[];
      /** What it would leave short (as for a batch); the merge waits until it is fixed. */
      shortfalls: { name: string; month: Month; short: Cents }[];
      /** Set when a finished bank statement covers some of the rows merged. */
      statementNote: string | null;
    };

interface SearchState {
  /** What is open: an account's id, or "all" for All accounts. */
  view: string;
  text: string;
  /** The chips, "what" first (see addFilter). */
  filters: SearchFilter[];
  sort: Sort;
}
const NO_SEARCH: Omit<SearchState, "view"> = { text: "", filters: [], sort: DEFAULT_SORT };

/** Rows shown at first, and added by each "Show more". */
export const ROWS_PER_PAGE = 100;

/**
 * What the Accounts page shows with something open: All accounts (every
 * budget account) or one account. Either way: every transaction, any
 * month, by day under month dividers; the info pane's figures for the month
 * picked (All accounts: its money in and out, and today's balance); the
 * transactions still to review (from any month), "Mark as Income", rows
 * shown 100 at a time, and ticking rows to mark them reconciled with the
 * bank. Adding and editing go through useTransactionEntry. The list can be
 * searched and sorted (transactionSearch.ts); that starts over when
 * another account (or All accounts) opens, and stays when the month changes.
 */
export function useAccountView(
  budget: Budget,
  data: BudgetData,
  month: Month,
  /** The open account's id; null for All accounts. */
  accountId: string | null,
) {
  const account = data.accounts.find((a) => a.id === accountId) ?? null;
  const accountNames = useMemo(() => new Map(data.accounts.map((a) => [a.id, a.name])), [data]);
  const cards = new Set(data.accounts.filter((a) => a.type === "credit_card").map((a) => a.id));
  const reviewRow = (tx: Transaction) => ({
    tx,
    accountName: accountNames.get(tx.accountId) ?? "Unknown account",
    /** An inflow outside a credit card: one tap can mark it Income. */
    canBeIncome: tx.amount > 0 && !cards.has(tx.accountId) && isToReview(tx, false),
  });

  // Every month, under month dividers; only the info pane follows the month.
  const allDays = useMemo(
    () => (accountId === null ? allAccountsHistory(data) : accountHistory(data, accountId)),
    [data, accountId],
  );
  const monthTotals = useMemo(() => activityMonth(data, month).totals, [data, month]);
  const balance = useMemo(() => activityBalance(data, null, todayIso()), [data]);
  const figures = useMemo(
    () => (account ? accountFigures(data, account.id, month) : null),
    [data, account, month],
  );
  const review = transactionsToReview(data, accountId);

  // Rows shown: 100, then 100 more each time. Edits keep what is loaded.
  const [limit, setLimit] = useState(ROWS_PER_PAGE);

  // What is open. Search, sort and ticked rows belong to it: opening
  // something else starts them over, so nothing ticked is ever out of sight.
  const view = accountId ?? "all";

  // Search and sort.
  const [searchState, setSearchState] = useState<SearchState>({ ...NO_SEARCH, view });
  const search = searchState.view === view ? searchState : NO_SEARCH;
  const updateSearch = (change: Partial<Omit<SearchState, "view">>) => {
    setSearchState({ ...search, ...change, view });
    setLimit(ROWS_PER_PAGE);
  };
  const searching = search.text.trim() !== "" || search.filters.length > 0;
  const choices = useMemo(
    () => searchChoices(allDays, data, search.filters),
    [allDays, data, search.filters],
  );
  const found = useMemo(
    () =>
      searching || !(sortsByDate(search.sort) && search.sort.direction === "desc")
        ? sortRows(findRows(allDays, search.filters, search.text), search.sort)
        : null,
    [allDays, searching, search.filters, search.text, search.sort],
  );
  /** Sorted other than by date: one list, each row with its date. */
  const flat = found && !sortsByDate(search.sort) ? found : null;
  const listDays = useMemo(
    () => (found && !flat ? regroupDays(found) : allDays),
    [found, flat, allDays],
  );
  const page = useMemo(() => firstRows(listDays, limit), [listDays, limit]);
  const flatRows = flat ? flat.slice(0, limit) : null;

  // Ticked rows, by transaction id.
  const [ticked, setTicked] = useState({ view, ids: NOTHING });
  const rows = flatRows ? flatRows.map((f) => f.row) : page.days.flatMap((day) => day.rows);
  const selected = new Set(
    ticked.view === view ? rows.filter((r) => ticked.ids.has(r.tx.id)).map((r) => r.tx.id) : [],
  );
  const selectedRows = rows.filter((r) => selected.has(r.tx.id));
  const clearSelection = () => setTicked({ view, ids: NOTHING });

  // Batch actions on ticked rows: in an open account only (batchEdits.ts).
  const envelopeNames = new Map(data.envelopes.map((e) => [e.id, e.name]));
  const named = (s: BatchShortfall) => ({
    name:
      s.envelopeId === null
        ? "Available to Assign"
        : (envelopeNames.get(s.envelopeId) ?? "An envelope"),
    month: s.month,
    short: s.short,
    transactionIds: s.transactionIds,
  });
  const byId = useMemo(() => new Map(data.transactions.map((t) => [t.id, t])), [data]);
  const payeeUses = useMemo(() => payeeUseCounts(data.transactions), [data]);
  const planBatch = (action: BatchAction): BatchPlan => {
    const excluded: BatchPlan["excluded"] = [];
    const ready: Transaction[] = [];
    // A payee goes on this account's own side of a transfer, never the other.
    const ticked =
      action.kind === "payee"
        ? selectedRows.flatMap((r) => r.sideIds.flatMap((id) => byId.get(id) ?? []))
        : selectedRows.map((r) => r.tx);
    for (const tx of ticked) {
      const reason = batchExclusion(data, tx, action);
      if (reason) excluded.push({ tx, reason });
      else ready.push(tx);
    }
    return {
      ready,
      total: ready.reduce((sum, tx) => sum + tx.amount, 0),
      excluded,
      shortfalls: batchShortfalls(
        data,
        ready.map((tx) => batchChange(tx, action)),
      ).map(named),
      imported: action.kind === "delete" ? importedCount(ready) : 0,
      statementNote: statementNote(
        data,
        ready.filter((tx) => {
          const after = batchChange(tx, action).after;
          return changesStatement(tx, after);
        }),
      ),
    };
  };
  // Merging: the ticked rows' own transactions (a transfer's side in this account).
  const planMergeView = (): MergeView => {
    const ids = new Set(selectedRows.flatMap((r) => r.sideIds));
    const plan = planMerge(
      data.accounts,
      data.transactions.filter((t) => ids.has(t.id)),
    );
    if (!plan.ok) return plan;
    const row = activityRow(data, plan.merged, plan.merged.accountId);
    return {
      ...plan,
      mergedCategory: row.portions.length > 0 ? `Split (${row.portions.length})` : row.category,
      shortfalls: batchShortfalls(data, mergeChanges(plan)).map(named),
      statementNote: statementNote(data, [plan.keep, ...plan.voided]),
    };
  };
  const batch =
    account && !account.closedAt
      ? {
          /** Accounts the ticked rows can move to: open, of the same kind. */
          moveTargets: moveTargets(data, account),
          /** Envelope is offered (never on a tracking account). */
          canEnvelope: account.onBudget,
          /**
           * Envelope choices by group, each with what it has this month (as
           * every EnvelopePicker); never a card's payment envelope.
           */
          envelopeOptions: (): PickerOption[] => {
            const view = buildBudgetMonth(data, monthOf(todayIso()));
            const has = new Map(
              view.groups.flatMap((g) => g.envelopes).map((e) => [e.id, e.remaining]),
            );
            return data.groups
              .toSorted((a, b) => a.position - b.position)
              .flatMap((g) =>
                data.envelopes
                  .filter((e) => e.groupId === g.id && !e.cardAccountId)
                  .sort((a, b) => a.position - b.position)
                  .map((e) => {
                    const left = has.get(e.id);
                    return {
                      value: e.id,
                      label: e.name,
                      group: g.name,
                      detail: left === undefined ? undefined : `has ${formatCents(left)}`,
                    };
                  }),
              );
          },
          /** Saved payees matching what is typed (as the transaction form's). */
          suggestPayees: (typed: string) => suggestPayees(data.payees, payeeUses, typed),
          plan: planBatch,
          /** Unticks these rows (those a batch cannot change). */
          untick: (ids: readonly string[]) => {
            const next = new Set(selected);
            ids.forEach((id) => next.delete(id));
            setTicked({ view, ids: next });
          },
          /**
           * Saves the action on the ready rows, all or nothing, then unticks
           * everything. Refused while the plan leaves something out or short.
           */
          run: async (action: BatchAction) => {
            const plan = planBatch(action);
            if (plan.excluded.length > 0 || plan.shortfalls.length > 0 || plan.ready.length === 0) {
              throw new Error("Deselect the rows listed first");
            }
            const ids = plan.ready.map((tx) => tx.id);
            const changed = new Map(
              plan.ready.map((tx) => [tx.id, batchChange(tx, action).after] as const),
            );
            const after = await budget.change(
              async (store) => {
                if (action.kind === "delete") await store.deleteTransactions(ids);
                else if (action.kind === "move")
                  await store.moveTransactions(ids, action.accountId);
                else if (action.kind === "envelope")
                  await store.setTransactionsEnvelope(ids, action.envelopeId);
                else if (action.kind === "payee")
                  await store.setTransactionsPayee(ids, action.payee);
                else await store.redateTransactions(ids, action.date);
              },
              (d) => ({
                ...d,
                transactions: d.transactions.flatMap((t) =>
                  changed.has(t.id) ? (changed.get(t.id) ? [changed.get(t.id)!] : []) : [t],
                ),
              }),
            );
            clearSelection();
            const rowsText = countOf(ids.length, "row");
            const envelopeName =
              action.kind === "envelope" ? (envelopeNames.get(action.envelopeId) ?? "") : "";
            budget.notify(
              action.kind === "delete"
                ? `${rowsText} deleted`
                : action.kind === "move"
                  ? `${rowsText} moved`
                  : action.kind === "envelope"
                    ? `${rowsText} put in ${envelopeName}`
                    : action.kind === "payee"
                      ? `Payee set to ${cleanPayee(action.payee)} on ${rowsText}`
                      : `Date changed on ${rowsText}`,
              after && (action.kind === "delete" || action.kind === "envelope")
                ? batchEnvelopesLeft(
                    after,
                    plan.ready,
                    action.kind === "envelope" ? action.envelopeId : undefined,
                  )
                : null,
            );
          },
          /** What merging the ticked rows would do, or why they cannot merge. */
          planMerge: planMergeView,
          /** Merges the ticked rows, then unticks everything. Refused while the plan is. */
          merge: async () => {
            const plan = planMergeView();
            if (!plan.ok) throw new Error(plan.reason);
            if (plan.shortfalls.length > 0) throw new Error("Fix what it would leave short first");
            const after = new Map<string, Transaction>([
              [plan.keep.id, plan.merged],
              ...plan.voided.map((tx) => [tx.id, voidedCopy(tx)] as const),
            ]);
            await budget.change(
              async (store) => {
                await store.mergeTransactions([plan.keep.id, ...plan.voided.map((t) => t.id)]);
              },
              (d) => ({
                ...d,
                transactions: d.transactions.map((t) => after.get(t.id) ?? t),
              }),
            );
            clearSelection();
            budget.notify(`${countOf(after.size, "row")} merged into one`);
          },
        }
      : null;

  return {
    monthLabel: formatMonth(month),
    previousHref: accountsHref(accountId ?? "all", addMonths(month, -1)),
    nextHref: accountsHref(accountId ?? "all", addMonths(month, 1)),
    /** The open account (null: All accounts). */
    account,
    /** All accounts: the month's money in and out, and today's balance (display only). */
    totals: monthTotals,
    balance,
    /** An open account's info pane figures; the month ones follow the month picked. */
    figures,
    /** The rows shown so far, by day (and by month), newest first. */
    days: page.days,
    months: daysByMonth(page.days),
    /** Sorted other than by date: the rows shown so far, each with its date (else null). */
    flatRows,
    shownCount: flatRows ? flatRows.length : page.shown,
    /** Rows not shown yet. */
    leftCount: flat ? flat.length - flatRows!.length : page.total - page.shown,
    showMore: () => setLimit((n) => n + ROWS_PER_PAGE),
    /** Uncategorized transactions from any month: they count toward nothing until decided. */
    toReview: review.list.map(reviewRow),
    toReviewIn: review.inflow,
    toReviewOut: review.outflow,
    /** Inflows to review that an income rule matches (see Manage → Income rules). */
    ruleMatches: inflowsMatchingRules(data)
      .filter((tx) => accountId === null || tx.accountId === accountId)
      .map((tx) => tx.id),
    hasOpenAccounts: data.accounts.some((a) => !a.closedAt),

    /** Searching the list: what is typed, the chosen envelope or kind, and the order. */
    search: {
      text: search.text,
      /** The chips: each choice's drop-down value and name. */
      chips: search.filters.map((f) => ({ value: filterValue(f), label: filterLabel(f, data) })),
      /** The envelope chosen, so a split's matching part can stand out. */
      envelopeId:
        search.filters.flatMap((f) => ("envelopeId" in f ? [f.envelopeId] : []))[0] ?? null,
      /** The order: what the rows are sorted by, and which way. */
      sort: search.sort,
      /** False in a tracking account: no envelopes to pick or sort by. */
      hasEnvelopes: account?.onBudget !== false,
      /** The sorts this account offers (no Envelope in a tracking account). */
      sortKeys:
        account?.onBudget === false ? SORT_KEYS.filter((k) => k.value !== "envelope") : SORT_KEYS,
      /** Envelopes and kinds the list has, with counts. */
      choices,
      /** Something typed or chosen: To review steps aside and the matches add up. */
      searching,
      matchCount: found?.length ?? 0,
      /** The matches added up, signed; a split counts only the chosen envelope's part. */
      matchTotal: found ? foundTotal(found) : 0,
      setText: (text: string) => updateSearch({ text }),
      /** Adds a chip (by drop-down value), replacing one of its group. */
      choose: (value: string) => {
        const filter = filterFromValue(value);
        if (filter) updateSearch({ filters: addFilter(search.filters, filter), text: "" });
      },
      /** Removes a chip (by drop-down value). */
      remove: (value: string) =>
        updateSearch({ filters: search.filters.filter((f) => filterValue(f) !== value) }),
      /** Sorts by this, in its own starting direction (Name A–Z, Amount largest first). */
      setSortKey: (key: SortKey) => updateSearch({ sort: sortBy(key) }),
      setSortDirection: (direction: SortDirection) =>
        updateSearch({ sort: { ...search.sort, direction } }),
      clear: () => updateSearch({ text: "", filters: [] }),
    },

    /** Ticked rows (by transaction id), their count and their total, signed. */
    selected: selected as ReadonlySet<string>,
    selectedCount: selectedRows.length,
    selectedTotal: selectionTotal(rows, selected),
    /** Whether some ticked row is not reconciled yet / already is. */
    canReconcile: selectedRows.some((r) => !r.reconciled),
    canUnreconcile: selectedRows.some((r) => r.reconciled),
    toggleSelected: (id: string) => {
      const ids = new Set(selected);
      if (!ids.delete(id)) ids.add(id);
      setTicked({ view, ids });
    },
    clearSelection,
    /** Delete, Move, Change date and Merge for ticked rows; null unless an open account is shown. */
    batch,
    /**
     * The question to ask before marking the ticked rows unreconciled when a
     * finished bank statement covers some of them; null otherwise.
     */
    unreconcileWarning: (): string | null => {
      const ids = new Set(selectedRows.flatMap((r) => r.sideIds));
      return statementWarning(
        data,
        data.transactions.filter((t) => ids.has(t.id)),
        "Unreconcile",
      );
    },
    /** Marks the ticked rows reconciled with the bank (or not), then unticks them. */
    setReconciled: async (reconciled: boolean) => {
      const ids = selectedRows.flatMap((r) => r.sideIds);
      const marked = new Set(ids);
      await budget.change(
        async (store) => {
          await store.setReconciled(ids, reconciled);
        },
        (d) => ({
          ...d,
          transactions: d.transactions.map((t) => (marked.has(t.id) ? { ...t, reconciled } : t)),
        }),
      );
      clearSelection();
      const rowsText = countOf(selectedRows.length, "row");
      budget.notify(reconciled ? `${rowsText} reconciled` : `${rowsText} marked unreconciled`);
    },

    /**
     * Each tag, and whether all, some or none of the ticked rows carry it
     * (a transfer's ticked sides count apart).
     */
    selectionTags: (() => {
      const sides = selectedRows.flatMap((r) => r.sideIds);
      const tagIdsOf = new Map(data.transactions.map((t) => [t.id, t.tagIds]));
      return sortTags(data.tags).map((tag) => {
        const n = sides.filter((id) => tagIdsOf.get(id)?.includes(tag.id)).length;
        const state = n === 0 ? "none" : n === sides.length ? "all" : "some";
        return { tag, state: state as "all" | "some" | "none" };
      });
    })(),
    /** Adds a tag to every ticked row, or takes it off them; they stay ticked. */
    tagSelected: async (tagId: string, on: boolean) => {
      const ids = selectedRows.flatMap((r) => r.sideIds);
      const marked = new Set(ids);
      await budget.change(
        async (store) => {
          await store.tagTransactions(ids, tagId, on);
        },
        (d) => ({
          ...d,
          transactions: d.transactions.map((t) =>
            !marked.has(t.id) || t.tagIds.includes(tagId) === on
              ? t
              : { ...t, tagIds: on ? [...t.tagIds, tagId] : t.tagIds.filter((x) => x !== tagId) },
          ),
        }),
      );
      const tag = data.tags.find((t) => t.id === tagId)?.name ?? "Tag";
      const rowsText = countOf(selectedRows.length, "row");
      budget.notify(on ? `${tag} added to ${rowsText}` : `${tag} taken off ${rowsText}`);
    },
    /** Adds a new tag by name and puts it on every ticked row. */
    tagSelectedWithNew: async (name: string) => {
      const ids = selectedRows.flatMap((r) => r.sideIds);
      await addNamedTag(budget, data, name, (store, tagId) =>
        store.tagTransactions(ids, tagId, true),
      );
      budget.notify(`${name.trim()} added to ${countOf(selectedRows.length, "row")}`);
    },

    /** Marks these inflows as Income, so they count toward Available to Assign. */
    markIncome: async (ids: string[]) => {
      await budget.change(async (store) => {
        await store.markIncome(ids);
      });
      budget.notify(
        ids.length === 1 ? "Marked as Income" : `${countOf(ids.length, "row")} marked as Income`,
      );
    },
  };
}
