/**
 * Merging duplicates (decided in v0.63.0): ticked transactions in one open
 * account that are the same transaction recorded more than once (typed in
 * and imported, or imported twice) become one. One of them is kept; the
 * others are voided, so they count toward nothing and are no longer listed,
 * but they keep their import keys and the bank rows behind them never come
 * back on the next import.
 *
 * The rules, also checked by the stores (SQL merge_transactions, and
 * memoryStore.ts through planMerge):
 *
 * - Two or more transactions, all in one open account, all with exactly
 *   the same amount; at most one of them a transfer.
 * - The one kept: a transfer, else an imported row, else a typed one; among
 *   equals the latest date, then the smallest id (`mergeOrder`). It keeps its
 *   date, amount, import key and transfer link.
 * - From the others it takes:
 *   - its envelope, split, Income mark or card debt mark, when it has none
 *     of its own. Rows that have one must agree (the same envelopes and
 *     amounts, or all Income, or all on card debt); a transfer agrees only
 *     with rows that have none.
 *   - payee and memo from a typed row when the one kept was imported (the
 *     names typed in are the household's own); a transfer keeps its own.
 *   - every tag (at most 20 in all), and the reconciled mark if any had it.
 *
 * What a merge would leave short is checked as for any batch
 * (`batchShortfalls` in budgetMath.ts, with `mergeChanges`).
 */
import type { BatchChange } from "./budgetMath";
import type { Account, Transaction } from "./types";

/** At most this many tags on one transaction (as save_transaction checks). */
const MAX_TAGS = 20;

/** The stores' refusals (the SQL function raises the same words). */
export const MERGE_MESSAGES = {
  tooFew: "Select two or more transactions to merge",
  notFound: "A selected transaction has changed or is gone. Select them again.",
  oneAccount: "Only transactions in one account can merge",
  closed: "Transactions in a closed account cannot be changed",
  sameAmount: "Only transactions with the same amount can merge",
  oneTransfer: "Only one transfer can be in a merge",
  disagree:
    "These transactions have different envelopes, Income or card debt. Make them the same, or leave all but one Uncategorized.",
  tooManyTags: "Together they have more than 20 tags",
} as const;

/** What a transaction was given: an envelope or split, Income, card debt or a transfer. */
function decision(tx: Transaction): string | null {
  if (tx.isTransfer) return "transfer";
  if (tx.isIncome) return "income";
  if (tx.onCardDebt) return "card-debt";
  if (tx.allocations.length === 0) return null;
  return tx.allocations
    .map((a) => `${a.envelopeId}:${a.amount}`)
    .sort()
    .join(",");
}

/** Which row is kept first: a transfer, then imported, then typed; latest date, then smallest id. */
export function mergeOrder(a: Transaction, b: Transaction): number {
  const rank = (t: Transaction) => (t.isTransfer ? 0 : t.importKey !== null ? 1 : 2);
  return (
    rank(a) - rank(b) || b.date.localeCompare(a.date) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export type MergePlan =
  | {
      ok: true;
      /** The transaction kept, as it is now. */
      keep: Transaction;
      /** The kept transaction after the merge. */
      merged: Transaction;
      /** The others, as they are now; the merge voids them. */
      voided: Transaction[];
    }
  | { ok: false; reason: string };

/**
 * How `txs` would merge, or why they cannot. `accounts` finds whether their
 * account is open.
 */
export function planMerge(
  accounts: readonly Pick<Account, "id" | "closedAt">[],
  txs: readonly Transaction[],
): MergePlan {
  const refuse = (reason: string): MergePlan => ({ ok: false, reason });
  const unique = [...new Map(txs.map((t) => [t.id, t])).values()];
  if (unique.length < 2) return refuse(MERGE_MESSAGES.tooFew);
  if (unique.some((t) => t.voided)) return refuse(MERGE_MESSAGES.notFound);
  if (new Set(unique.map((t) => t.accountId)).size > 1) return refuse(MERGE_MESSAGES.oneAccount);
  const account = accounts.find((a) => a.id === unique[0]!.accountId);
  if (!account || account.closedAt) return refuse(MERGE_MESSAGES.closed);
  if (new Set(unique.map((t) => t.amount)).size > 1) return refuse(MERGE_MESSAGES.sameAmount);
  if (unique.filter((t) => t.isTransfer).length > 1) return refuse(MERGE_MESSAGES.oneTransfer);
  if (new Set(unique.map(decision).filter((d) => d !== null)).size > 1) {
    return refuse(MERGE_MESSAGES.disagree);
  }
  const tagIds = [...new Set(unique.flatMap((t) => t.tagIds))];
  if (tagIds.length > MAX_TAGS) return refuse(MERGE_MESSAGES.tooManyTags);

  const [keep, ...others] = unique.toSorted(mergeOrder) as [Transaction, ...Transaction[]];
  const decided = [keep, ...others].find((t) => decision(t) !== null);
  // Names typed in win over a bank's description; a transfer keeps its own.
  const typed =
    keep.isTransfer || keep.importKey === null
      ? keep
      : (others.find((t) => t.importKey === null) ?? keep);
  const merged: Transaction = {
    ...keep,
    payee: typed.payee || keep.payee,
    memo: typed.memo || keep.memo,
    isIncome: decided?.isIncome ?? false,
    onCardDebt: decided?.onCardDebt ?? false,
    allocations: decided && !decided.isTransfer ? decided.allocations.map((a) => ({ ...a })) : [],
    reconciled: unique.some((t) => t.reconciled),
    tagIds,
  };
  return { ok: true, keep, merged, voided: others };
}

/** A transaction as merging leaves it when it is not kept: voided, with nothing given. */
export function voidedCopy(tx: Transaction): Transaction {
  return {
    ...tx,
    voided: true,
    allocations: [],
    isIncome: false,
    onCardDebt: false,
    tagIds: [],
  };
}

/** The merge as batch changes, for batchShortfalls. */
export function mergeChanges(plan: Extract<MergePlan, { ok: true }>): BatchChange[] {
  return [
    { before: plan.keep, after: plan.merged },
    ...plan.voided.map((tx) => ({ before: tx, after: voidedCopy(tx) })),
  ];
}
