/**
 * Changing several ticked transactions at once in an open account
 * (decided in v0.54.0): Delete, Move to another account and Change date;
 * since v0.67.0 also Envelope (one envelope for every row) and Payee (one
 * payee name for every row). Only rows the action can take part. A ticked
 * row that cannot is never skipped quietly: the confirmation lists it with a
 * sentence saying why and offers to untick it. The same rules are checked
 * again by the stores (SQL functions delete_transactions, move_transactions,
 * redate_transactions, set_transactions_envelope and set_transactions_payee,
 * and memoryStore.ts), where a row that breaks one fails the whole batch.
 *
 * What a batch would leave short (an envelope below $0.00, or Over
 * Assigned) is budget math: batchShortfalls in budgetMath.ts.
 */
import type { BatchChange } from "./budgetMath";
import { formatLongDay } from "./month";
import type { Account, BudgetData, IsoDate, Transaction } from "./types";

export type BatchAction =
  | { kind: "delete" }
  | { kind: "move"; accountId: string }
  | { kind: "redate"; date: IsoDate }
  | { kind: "envelope"; envelopeId: string }
  | { kind: "payee"; payee: string };

/**
 * A batch dialog's heading, also its name in a sheet or the desktop panel
 * (v0.68.1).
 */
export const batchHeading = (kind: BatchAction["kind"]): string =>
  ({
    delete: "Delete transactions",
    move: "Move to another account",
    redate: "Change the date",
    envelope: "Put in an envelope",
    payee: "Change the payee",
  })[kind];

/** At most this many transactions in one batch (as the SQL functions check). */
export const MAX_BATCH = 2000;

/** A payee name is at most this long (as `transactions.payee`). */
export const MAX_PAYEE_LENGTH = 200;

/** The stores' refusals (the SQL functions raise the same words). */
export const BATCH_MESSAGES = {
  tooMany: "Change at most 2000 transactions at once",
  notFound: "A selected transaction has changed or is gone. Select them again.",
  notBasic: "Transfers and splits are changed one at a time",
  closed: "Transactions in a closed account cannot be changed",
  moveTarget: "Move to another open account of the same kind",
  imported: "Only transactions typed in (not imported) can move to another account",
  beforeOpening: "A transaction cannot be dated before its account opened",
  envelopeOnly:
    "Income, card credits and purchases on card debt are given an envelope one at a time",
  payeeName: "A payee name is 1 to 200 characters",
} as const;

/** Why a ticked row can't take part, as a sentence (v0.67.0); null when it can. */
export function batchExclusion(
  data: Pick<BudgetData, "accounts">,
  tx: Transaction,
  action: BatchAction,
): string | null {
  // A payee goes on any row: a transfer's side, a split as a whole.
  if (action.kind === "payee") return null;
  if (action.kind === "envelope") {
    if (tx.isTransfer)
      return "Can’t include this transfer because it moves money between your own accounts, so it never takes an envelope.";
    if (tx.allocations.length > 1)
      return "Can’t include this split because its amount is shared across several envelopes. Change it on its own to choose an envelope for each part.";
    const account = data.accounts.find((a) => a.id === tx.accountId);
    if (account?.type === "credit_card" && tx.amount > 0)
      return "Can’t include this card credit because a refund or credit on a card only lowers what the card owes. It never goes in an envelope.";
    if (tx.isIncome)
      return "Can’t include this income because giving it an envelope would take it out of Available to Assign. Change it on its own if it’s really a refund.";
    if (tx.onCardDebt)
      return "Can’t include this purchase because it’s carried as card debt. Open it and turn off Put on card debt first if an envelope should pay for it.";
    return null;
  }
  if (tx.isTransfer)
    return "Can’t include this transfer because it has a matching side in another account. Change it on its own so both sides stay in step.";
  if (tx.allocations.length > 1)
    return "Can’t include this split because its amount is shared across several envelopes. Change it on its own so you can see what happens to each part.";
  if (action.kind === "move") {
    if (tx.importKey !== null)
      return "Can’t include this transaction because it came from the bank’s file. Moved to another account, it would come back here on the next import.";
    const target = data.accounts.find((a) => a.id === action.accountId);
    if (target && tx.date < target.openingDate) return beforeOpening(target);
  }
  if (action.kind === "redate") {
    const account = data.accounts.find((a) => a.id === tx.accountId);
    if (account && action.date < account.openingDate) return beforeOpening(account);
  }
  return null;
}

const beforeOpening = (account: Account) =>
  `Can’t include this transaction because ${account.name} opened on ${formatLongDay(account.openingDate)}, and a transaction can’t be dated before its account opened.`;

/**
 * Accounts ticked rows can move to from `account`: open ones of the same
 * kind (checking, card or tracking), since moving between kinds would change
 * what a transaction means.
 */
export function moveTargets(data: Pick<BudgetData, "accounts">, account: Account): Account[] {
  return data.accounts
    .filter(
      (a) =>
        a.id !== account.id &&
        !a.closedAt &&
        a.type === account.type &&
        a.onBudget === account.onBudget,
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A typed payee as saved: spaces at the ends trimmed. */
export const cleanPayee = (payee: string): string => payee.trim();

/**
 * The transaction as the action leaves it: moved, redated, in the one
 * envelope (the whole amount), with the new payee, or null when deleted.
 */
export function batchChange(tx: Transaction, action: BatchAction): BatchChange {
  switch (action.kind) {
    case "delete":
      return { before: tx, after: null };
    case "move":
      return { before: tx, after: { ...tx, accountId: action.accountId } };
    case "redate":
      return { before: tx, after: { ...tx, date: action.date } };
    case "envelope":
      return {
        before: tx,
        after: { ...tx, allocations: [{ envelopeId: action.envelopeId, amount: tx.amount }] },
      };
    case "payee":
      return { before: tx, after: { ...tx, payee: cleanPayee(action.payee) } };
  }
}

/** Deleted imported rows: their import key goes too, so the next bank file can add them again. */
export function importedCount(transactions: readonly Transaction[]): number {
  return transactions.filter((tx) => tx.importKey !== null).length;
}
