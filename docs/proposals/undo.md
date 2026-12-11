# Proposal: undoing budget and transaction actions

Status: **on hold (2026-12-10).** Written down to pick up later; nothing is
decided or built.

## The request

Undo what was done by hand to the budget and to transactions, including a
merge (v0.63.0) and an import match (v0.23.0), which have no undo today.
This replaces two narrower ideas: a merge-only undo (saving a copy of the
merged rows) and suggesting duplicates by themselves, which was dropped on
2026-12-10.

## The idea so far

- **A change log in the database.** Triggers on the tables an action
  changes (`transactions`, `transaction_allocations`, `transaction_tags`,
  `category_months`, `month_plans`) record each row before and after,
  with who made the change and when. Changes are grouped into one action
  by an action id the app sends with each call.
- **Undo** puts an action's rows back as they were before it, all or
  nothing.
- **Where the Undo button goes** (the owner's idea, 2026-12-10):
  - Budget page: above the envelope groups, below the credit card
    payments group (on a desktop, below the card box and above the
    envelope table).
  - Accounts (an open account and All accounts): above the list of
    transactions, below the search bar.
- Nothing done before the log exists can be undone, merges since v0.63.0
  included.

## Open questions

Each has a suggestion to start from.

1. **Which actions.** Suggested:
   - Transactions: add, edit, delete, transfers, splits, Mark as Income and
     income rules, reconciling, tags, Change date, Move, Delete, Merge, a
     whole CSV import (with its matches), Put on card debt.
   - Budget: Assign, Move money, Release from Saved, undoing a later
     month's release, the cover prompt, Planned, Expected income, copying or
     uploading a plan.
   - Left out: Manage setup (envelopes, groups, accounts, payees, tags,
     goals, due days), Restore from Backup and household changes.
2. **How far back.** Only the latest action, a history list (say Manage →
   History, kept 90 days), or both. Merges and matches are often found
   days later, which a latest-only undo misses. Suggested: both.
3. **Order.** Undo only the newest action, then the one before (always
   safe), or any past action on its own.
4. **Conflicts.** An action can't be undone once a row it changed was
   changed again later. Suggested: refuse with the reason ("Groceries’ July
   Assigned was changed after this; undo that first").
5. **Budget rules.** Undoing an Assign after spending, or undoing Mark as
   Income, can leave an envelope short or Available to Assign Over
   Assigned. Refuse, as batch actions do (`batchShortfalls` in
   `budgetMath.ts`), or run the cover prompt. Suggested: refuse. This is a
   new way for the numbers to change, so it needs the owner's approval as
   decided math and makes this a feature version.
6. **Whose actions.** Suggested: anyone in the household can undo anyone’s
   action, and the history shows who did it.
7. **Redo.** Suggested: none. An undo is itself in the history, so undoing
   it is a redo.
8. **What the Undo button shows.** The latest action's description
   ("Undo: Assigned $50.00 to Groceries"), and whether it shows always or
   only for a while after an action; whether it is only for actions on
   that page (Budget actions on Budget, that account's on Accounts); where
   it sits against the selected-rows bar, which is also under the search
   bar; whether the action notice (`Notice.tsx`, v0.65.0) also gets Undo
   (it shows for only 2.5 seconds, too short to reach a button).
9. **History list.** Each entry: a plain line ("Imported 34 rows into
   Checking"), who, when, and Undo. Every kind of action needs its line
   written, much like the notices in `src/models/notices.ts`.
10. **Keyboard.** Ctrl/⌘+Z on a desktop for the latest action, or later
    with the other keyboard shortcuts (SPEC §9).

## Things the build must handle

- **One tap can be several calls.** The cover prompt saves a release, a
  move or assign and the transaction as separate calls
  (`saveCovered` in `src/controllers/useTransactionEntry.ts`), so a
  failure halfway leaves the first ones saved. Making it one SQL function
  would fix that and make it one action in the log.
- **Transfers, triggers and import keys.** Undo restores both sides of a
  transfer, keeps each card payment envelope's protections, and brings
  back deleted rows with their ids and import keys. Undoing an import
  deletes its rows, so the next import adds them again.
- **Import matches** keep no bank description or date (the typed row only
  takes the import key). Undoing a match needs them saved from then on,
  so the bank row can come back as its own Uncategorized transaction.
- **Memory store.** `src/models/memoryStore.ts` needs the same log and
  refusals, with tests in `storeRules.shared.ts`.
- **Backup** carries no history; after a restore it starts empty. Restore
  itself is not logged.
- **Size.** The log is per household with Row Level Security, and is
  pruned after the kept time.
