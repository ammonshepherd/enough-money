# Proposal: merging duplicate transactions

Status: **decided 2026-12-05, shipped in v0.63.0.**

## The request

Tick two or more transactions that are really one (the same purchase typed
in and then imported, or imported twice because the bank renamed a pending
charge) and merge them into one. This also covers "matching a transaction
typed after its bank row was imported" (SPEC §9), by hand.

## Decided

- **Meaning:** combining duplicates only. Combining different transactions
  into one total or one split is not part of it.
- **Where:** Merge on the ticked-rows bar in an open account only (not All
  accounts, not To review). No automatic duplicate suggestions; they could
  come later, perhaps in a paid tier.
- **Which rows:** two or more, in the one open account, with exactly the
  same amount. At most one transfer. Splits take part.
- **The one kept:** a transfer, else an imported row, else a typed one;
  among equals the latest date (then the smallest id). It keeps its date,
  amount, import key and transfer link.
- **What it takes from the others:**
  - the envelope or split, Income mark or card debt mark, when it has none.
    Rows that have one must agree (same envelopes and amounts, or all
    Income, or all on card debt); a transfer only merges with rows that
    have none. Otherwise the merge is refused until they agree.
  - payee and memo from a typed row when the kept row came from the bank;
    a transfer keeps its own.
  - every tag (at most 20 in all) and the reconciled mark if any had it.
- **The others are voided, not deleted** (`transactions.voided`, which
  existed but was never set). A voided row counts toward nothing (budget
  math, balances and lists already skipped voided rows), loses its
  envelope, Income, card debt mark and tags, and keeps its import key, so
  the bank row never comes back on the next import. The alternative (a
  transaction holding several import keys) was turned down: it touched
  every use of the import key, Backup's format and every imported row,
  for little gain.
- **Budget checks:** as for Delete, Move and Change date: no cover prompt;
  a merge that would leave an envelope short or Available to Assign
  further Over Assigned in any month is refused (`batchShortfalls`).

## Built

`src/models/transactionMerge.ts` (`planMerge`, `mergeChanges`), the SQL
function `merge_transactions`, the memory store, Merge on the bar
(`MergeDialog`), and the tests in `transactionMerge.test.ts`,
`storeRules.shared.ts` and `e2e/merge-transactions.spec.ts`.

Not built: undoing a merge (the voided rows are kept, so it could be added),
and automatic duplicate suggestions.
