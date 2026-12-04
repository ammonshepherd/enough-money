# Reports: notes gathered for later

Status: **gathering, nothing decided or built.** Started 2026-12-03 at
v0.60.3. Add here anything that comes up which reports will need: data
the app should start keeping now, questions people want answered, and
decisions made elsewhere that reports must respect. When reports are
designed, this file becomes their proposal.

## Questions reports should answer

- Spending by tag over a period (SPEC.md §9 already lists "totals or
  reports by tag").
- Card debt taken on on purpose: what it was for, when, and how fast it
  was paid down (see below).

## Data reports will rely on

- **Tags** (`tags`, `transaction_tags`, v0.39.0): the household's own
  labels on whole transactions. A split shares its transaction's tags.
- **Memos** (`transactions.memo`): free text on each transaction.
- Envelope Spent, Assigned and Released per month (`category_months` and
  `transaction_allocations`, computed in `budgetMath.ts`).
- Card figures: Owed, Uncovered (Remaining debt) and Extra paid
  (`cardExtraPaid`, v0.42.3) per month.

## Decisions that affect reports

### Card purchases put on debt (decided 2026-12-03, built in v0.61.0)

The question: a large card purchase (say a $3,000 water heater) that no
envelope can cover, where the household chooses to carry it as card debt
instead of emptying other envelopes.

Before v0.61.0 it could only be saved as Uncategorized, which gets the
money right (it raises only what the card owes and shows as the payment
envelope's Remaining debt) but leaves it in To review forever.

Decided solution:

- A **switch in the transaction form** ("Put on card debt", card
  purchases only, no envelope) that marks the purchase as decided, so it
  skips To review and its counts. The money math is unchanged: it behaves
  exactly like a card purchase still to review.
- The household records **what the debt was for with a tag and a memo**
  (for example tag "Home repair", memo "Water heater"). The purchase is
  never in an envelope, so envelope Spent never includes it.

For reports this means: debt purchases are found by the switch's flag
(`transactions.on_card_debt`, `Transaction.onCardDebt`; the "On card debt"
search chip on Accounts finds them today) and grouped or labelled by their
tag and memo, not by envelope. A report
of spending by purpose should add these to envelope spending using the
tag, so they are not missed.

Considered and dropped: letting the envelope spend what it holds and put
only the rest on debt (an extra "Borrowed" amount per allocation). It
changed the core envelope formula for a rare case. A "debt envelope" does
not work either, since no envelope may hold negative money.
