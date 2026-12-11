/**
 * Statement reconciliation (decided in v0.66.0, docs/proposals/statement-reconciliation.md):
 * an account is matched to a bank statement by its end date and ending
 * balance. The reconciled balance on that date (opening balance plus the
 * reconciled transactions dated on or before it) must equal the statement's
 * balance exactly; then a statement record is saved. No adjustment
 * transaction is ever made: the missing or wrong row has to be found.
 *
 * Display only, like the reconciled mark: statements change no envelope or
 * Available to Assign number. Nothing is locked; a change to a transaction a
 * finished statement covers asks first, and a statement an edit has broken
 * is kept and shown as no longer matching. Only an account's latest
 * statement can be undone (its rows keep their reconciled mark).
 */
import { formatLongDay } from "./month";
import { formatCents, type Cents } from "./money";
import type { Account, AccountStatement, BudgetData, IsoDate, Transaction } from "./types";

/** Same messages as the finish_statement / undo_statement SQL functions. */
export const STATEMENT_MESSAGES = {
  accountNotFound: "Account not found",
  closed: "A closed account can't be reconciled",
  badDate: "Enter the statement's end date",
  beforeOpening: "The statement can't end before the account opened",
  notAfterLatest: "A statement must end after the account's latest statement",
  tooMany: "Reconcile at most 2000 transactions at once",
  rowNotInStatement:
    "A selected transaction is not in this account on or before the statement date",
  notFound: "Statement not found",
  notLatest: "Only the account's latest statement can be undone",
  mismatch: "The reconciled balance doesn't match the statement yet",
} as const;

const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Opening balance plus every reconciled (or `extra`) transaction of the account dated on or before `date`. */
export function reconciledBalanceOn(
  account: Pick<Account, "id" | "openingBalance">,
  transactions: readonly Transaction[],
  date: IsoDate,
  extra: ReadonlySet<string> = new Set(),
): Cents {
  return transactions.reduce(
    (sum, t) =>
      t.accountId === account.id && !t.voided && t.date <= date && (t.reconciled || extra.has(t.id))
        ? sum + t.amount
        : sum,
    account.openingBalance,
  );
}

/** The account's statements, oldest first. */
export function statementsOf(data: BudgetData, accountId: string): AccountStatement[] {
  return data.statements
    .filter((s) => s.accountId === accountId)
    .sort((a, b) => a.endDate.localeCompare(b.endDate));
}

/** The account's latest statement, or null. */
export function latestStatement(data: BudgetData, accountId: string): AccountStatement | null {
  return statementsOf(data, accountId).at(-1) ?? null;
}

export interface StatementStatus {
  statement: AccountStatement;
  /** Whether the reconciled balance on its date still equals its balance. */
  matches: boolean;
  /** Reconciled balance on its date − the statement's balance (0 when it matches). */
  difference: Cents;
}

/** How the account's latest statement stands today (null: never reconciled to one). */
export function statementStatus(data: BudgetData, accountId: string): StatementStatus | null {
  const statement = latestStatement(data, accountId);
  const account = data.accounts.find((a) => a.id === accountId);
  if (!statement || !account) return null;
  const difference =
    reconciledBalanceOn(account, data.transactions, statement.endDate) - statement.balance;
  return { statement, matches: difference === 0, difference };
}

/**
 * The finished statement a transaction was matched in: it is reconciled and
 * dated on or before a statement of its account (the earliest such one).
 * Null when none covers it.
 */
export function coveringStatement(
  data: Pick<BudgetData, "statements">,
  tx: Pick<Transaction, "accountId" | "date" | "reconciled" | "voided">,
): AccountStatement | null {
  if (!tx.reconciled || tx.voided) return null;
  let found: AccountStatement | null = null;
  for (const s of data.statements) {
    if (s.accountId === tx.accountId && s.endDate >= tx.date) {
      if (!found || s.endDate < found.endDate) found = s;
    }
  }
  return found;
}

/** "the statement of Oct 31, 2026" */
export function statementName(statement: Pick<AccountStatement, "endDate">): string {
  return `the statement of ${formatLongDay(statement.endDate)}`;
}

/** The fields of a transaction a statement depends on. */
export type StatementFields = Pick<Transaction, "accountId" | "date" | "amount" | "reconciled">;

/**
 * Whether changing a transaction from `before` to `after` (null: deleted or
 * voided) changes what a statement covering it was matched with. Payee,
 * memo, envelope and tags never do.
 */
export function changesStatement(before: StatementFields, after: StatementFields | null): boolean {
  return (
    after === null ||
    after.accountId !== before.accountId ||
    after.date !== before.date ||
    after.amount !== before.amount ||
    after.reconciled !== before.reconciled
  );
}

/**
 * The question asked before a change to transactions a finished statement
 * covers ("This was reconciled with the statement of Oct 31, 2026. Change it
 * anyway?"); null when none of `changed` is covered.
 */
export function statementWarning(
  data: Pick<BudgetData, "statements">,
  changed: readonly Transaction[],
  verb: "Change" | "Delete" | "Unreconcile" | "Match" = "Change",
): string | null {
  const covered = coveredBy(data, changed);
  if (!covered) return null;
  return `${covered}. ${verb} ${changed.length === 1 ? "it" : "them"} anyway?`;
}

/**
 * The note a batch dialog shows when a finished statement covers some of
 * its rows ("2 of these were reconciled with the statement of Oct 31, 2026,
 * which will no longer match."); null when none.
 */
export function statementNote(
  data: Pick<BudgetData, "statements">,
  txs: readonly Transaction[],
): string | null {
  const covered = coveredBy(data, txs);
  return covered && `${covered}, which will no longer match.`;
}

/** "This was reconciled with the statement of Oct 31, 2026" / "2 of these were reconciled with …". */
function coveredBy(
  data: Pick<BudgetData, "statements">,
  txs: readonly Transaction[],
): string | null {
  const covering = txs.flatMap((tx) => coveringStatement(data, tx) ?? []);
  if (covering.length === 0) return null;
  const names = [...new Set(covering.map(statementName))];
  const subject =
    txs.length === 1
      ? "This was"
      : covering.length === 1
        ? "One of these was"
        : `${covering.length} of these were`;
  return `${subject} reconciled with ${names.length === 1 ? names[0] : "finished statements"}`;
}

/** The rows a reconciliation offers to tick: not reconciled, not voided, dated on or before the end date. Newest first. */
export function rowsToReconcile(
  data: BudgetData,
  accountId: string,
  endDate: IsoDate,
): Transaction[] {
  return data.transactions
    .filter((t) => t.accountId === accountId && !t.voided && !t.reconciled && t.date <= endDate)
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

/**
 * Checks a statement can start: an open account, a real end date, not
 * before the account opened and after its latest statement. Returns the
 * reason it cannot, or null.
 */
export function statementStartProblem(
  data: Pick<BudgetData, "accounts" | "statements">,
  accountId: string,
  endDate: string,
): string | null {
  const account = data.accounts.find((a) => a.id === accountId);
  if (!account) return STATEMENT_MESSAGES.accountNotFound;
  if (account.closedAt) return STATEMENT_MESSAGES.closed;
  if (!ISO_DATE.test(endDate)) return STATEMENT_MESSAGES.badDate;
  if (endDate < account.openingDate) return STATEMENT_MESSAGES.beforeOpening;
  if (data.statements.some((s) => s.accountId === accountId && s.endDate >= endDate)) {
    return STATEMENT_MESSAGES.notAfterLatest;
  }
  return null;
}

/**
 * Checks a finish the way finish_statement does: the start is valid, every
 * ticked id is a transaction of the account (not voided) dated on or before
 * the end date, and with them the reconciled balance equals the statement.
 * Returns the reason it cannot finish, or null.
 */
export function finishProblem(
  data: Pick<BudgetData, "accounts" | "statements" | "transactions">,
  accountId: string,
  endDate: string,
  balance: Cents,
  transactionIds: readonly string[],
): string | null {
  const start = statementStartProblem(data, accountId, endDate);
  if (start) return start;
  if (transactionIds.length > 2000) return STATEMENT_MESSAGES.tooMany;
  const ids = new Set(transactionIds);
  const found = data.transactions.filter((t) => ids.has(t.id));
  if (
    found.length !== ids.size ||
    found.some((t) => t.accountId !== accountId || t.voided || t.date > endDate)
  ) {
    return STATEMENT_MESSAGES.rowNotInStatement;
  }
  const account = data.accounts.find((a) => a.id === accountId)!;
  return reconciledBalanceOn(account, data.transactions, endDate, ids) === balance
    ? null
    : STATEMENT_MESSAGES.mismatch;
}

/** The info pane's line: "Matched the bank at $1,204.18 on Nov 30, 2026", or how far off it is now. */
export function statementLine(status: StatementStatus, isCard: boolean): string {
  const { statement, matches, difference } = status;
  const shown = isCard ? -statement.balance : statement.balance;
  const amount = `${formatCents(shown)}${isCard ? " owed" : ""}`;
  return matches
    ? `Matched the bank at ${amount} on ${formatLongDay(statement.endDate)}`
    : `No longer matches ${statementName(statement)} (${amount}): off by ${formatCents(Math.abs(difference))}`;
}
