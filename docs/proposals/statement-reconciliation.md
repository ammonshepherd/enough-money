# Proposal: reconciling an account against a bank statement

Status: **decided 2026-11-01 and 2026-12-10, shipped in v0.66.0.** Written
2026-11-01 against v0.39.0. The owner picked this option (and the choices
below) when discussing how to mark "October is done and matches the bank".

Today `transactions.reconciled` is only a mark (decided in v0.27.0): selected
rows on Accounts can be marked reconciled, and the info pane shows a
"Reconciled $X" balance, but nothing checks it against the bank.

## What it does

Per account (statements end on different days, so this is not by calendar
month):

1. Start from the account's info pane ("Reconcile…").
2. Enter the statement's end date and ending balance (for a card, the
   amount owed, as the account form takes it).
3. The app shows the reconciled balance as of that date (opening balance
   plus reconciled transactions on or before it), the statement balance and
   the difference. Selecting rows to mark them reconciled updates the
   difference as you go.
4. **Finish** is offered only when the difference is exactly $0.00. It saves
   a statement record: account, end date, ending balance, when, and who.
5. The info pane then shows "Matched the bank at $X on ⟨date⟩" (the latest
   statement record).

## Decided by the owner (2026-11-01)

- **Statement dates vary by account.** Each reconciliation takes its own
  end date (a card statement closing on the 15th, say).
- **Warn, don't lock.** Editing, deleting or un-reconciling a transaction
  covered by a finished statement asks first ("This was reconciled with the
  statement of Oct 31. Change it anyway?"), then allows it.
- **Finish needs a $0.00 difference.** No adjustment transaction: the
  missing or wrong row has to be found.
- **Every account can be reconciled:** checking, credit cards and tracking
  accounts.

## Decided by the owner (2026-12-10)

- **A broken statement is kept and flagged.** The info pane says "No longer
  matches the statement of Oct 31, 2026 ($X): off by $Y" until the rows
  match again or the statement is undone.
- **Only the latest statement can be undone** (and then done again). Its
  rows keep their reconciled mark.
- **The warning covers bulk actions and import matching too**: Change
  date, Move, Delete and Merge say so in their dialog; Mark unreconciled
  and Import CSV matching a covered typed transaction ask first.
- **All in one sheet** on a phone (the right panel on a desktop): the date,
  the balance, the difference and the rows to select together.

## As built (v0.66.0)

- Only changes a statement depends on ask: date, amount, account and the
  reconciled mark (and deleting). Payee, memo, envelope and tags don't.
- A row is covered when it is reconciled and dated on or before one of its
  account's statements; the warning names the earliest such statement.
- Each statement must end after the account's latest one. The sheet lists
  rows not reconciled yet; rows already reconciled count by themselves.
- Selections are saved only by Finish, together with the statement
  (`finish_statement`); Cancel leaves everything as it was.

## Suggestions (v0.68.0)

Asked for by the owner on 2026-12-10, after a statement didn't match
because two transactions dated after the end date had been marked
reconciled by mistake. While the difference isn't $0.00 the sheet suggests
what could close it (`statementHints`): reconciled rows after the end date
(always shown, since the statement leaves them out), one to three unticked
rows that add up to it, one to three rows reconciled since the latest
statement that may be marked by mistake, a row whose sign may be backwards,
and swapped digits when the difference divides by 9. The start date stays
today.

## What building it touched

- A new table (say `account_statements`: account, end date, balance,
  created at/by) with household RLS, a SQL function to finish (checks the
  difference is $0.00 in the database too), `database.types.ts`.
- The memory store and `storeRules.shared.ts` (same rules).
- Backup: `export_backup`, `restore_backup`, the `Backup` types and
  `validateBackup` (and the format version).
- No budget math changes: like the reconciled mark, statements change no
  envelope or Available to Assign number.

## Later, building on it

Closing a budget month ("October is done"): offered once nothing in October
is to review and every account has a statement through October 31; it would
warn before changes to that month's transactions, Assigned or Released.
Not chosen yet.
