# Proposal: saying which envelope a card refund was for

Status: **on hold, decided 2027-01-01. Nothing is built.** The app stays as it
is (C) for now; take this up again when reports are planned.

**B is ruled out.** Money refunded to a card does not return to the checking
account, so it must not return to an envelope to be spent. It only lowers the
card's debt, or leaves the card with a positive balance. If this is built, it
is A, the label only, which the rest of this draft describes.

Pictures (sample figures): `docs/mockups/card-refunds-options.png` (the three
choices) and `docs/mockups/card-refunds.png` (the label in the app).

## The request

Show a refund on a credit card against the envelope the purchase came from,
so that monthly reports are right.

## Today

A refund on a card is a card credit (v0.14.0). It lowers what the card owes
and touches no envelope. A $40.00 gift bought on a card and returned still
counts as $40.00 spent in Gifts, and nothing records what the refund was for.

A refund into a checking account is different: it can be given an envelope,
and the money goes back into it. That stays as it is.

## The choices

After that $40.00 purchase and its refund, from the app's sample data:

|                            | A. Label only | B. Label and move the money | C. As today |
| -------------------------- | ------------- | --------------------------- | ----------- |
| Gifts, Remaining           | $10.00        | $50.00                      | $10.00      |
| The card, Available to pay | $555.67       | $515.67                     | $555.67     |
| The card, Remaining debt   | −$101.48      | −$141.48                    | −$101.48    |
| A report's total for Gifts | $0.00         | $0.00                       | $40.00      |

- **A. Label only (recommended).** The refund says which envelope it was for.
  No budget number changes, so the refund still pays down the card.
- **B. Label and move the money.** The reverse of the purchase: the money
  leaves the card's payment envelope and returns to Gifts. This changes the
  decided math. It also has a hard case: when the purchase was already paid
  off, the payment envelope may not hold the $40.00 any more, so saving a
  refund could ask to cover a shortfall. Today adding a refund never prompts.
- **C. As it is today.** Reports count returned purchases as spending.

With A, the money can still go back to Gifts by hand while the payment
envelope holds it: take $40.00 back in the card's sheet (Assign, −40.00), then
assign it to Gifts. Both steps exist today and give B's Remaining, Available
to pay and Remaining debt.

## What A does

- **Budget math: no change.** Remaining, Saved, Spent, Available to Assign,
  Available to pay, Remaining debt and Extra paid all stay as they are.
- **The form:** on a card inflow that is not a Transfer, a second field,
  "Refund for (optional)", sits under Envelope. It offers every envelope but
  the cards' payment envelopes. A line under it says that it is a label and
  that the envelope gets no money back.
- **Accounts:** the row says "Refund for Gifts" instead of "Card credit".
  Searching for the envelope Gifts finds it, and so does the kind Card credit.
- **The envelope sheet:** the refund is listed under this month's
  transactions, marked "card refund". Under Money flow, a small box shows
  "Refunded to a card +$40.00" and "Spent after card refunds $0.00". The box
  shows only in a month with such a refund. When the refunds are more than the
  month's Spent, the second line is left out.
- **The Budget page:** no change. Spent there is the money that left the
  envelope, and it must still add up to Remaining.
- **Reports, once they exist:** an envelope's spending is its Spent less its
  card refunds, counted in the month the refund arrives. So a gift bought in
  December and returned in January lowers January.

## Smaller choices, with suggested answers

1. **Cashback and statement credits:** leave the field empty. They stay "Card
   credit".
2. **A refund of a purchase put on card debt:** it has no envelope, so leave
   the field empty and use the same tag as the purchase.
3. **One envelope per refund.** A refund for several envelopes can't be split
   for now.
4. **Imported refunds** arrive without a label. Nothing asks for one and they
   never count as to review. A label is added by opening the transaction.
5. **Not in the selected-rows bar.** Envelope there still leaves card credits
   out, because it gives an envelope money.
6. **Deleting an envelope** that a refund names is refused, as it is for an
   envelope with transactions.

## How it would be built

- **Database:** one migration, adding `transactions.refund_category_id` (empty
  for every existing row). It is kept apart from `transaction_allocations`,
  which is what the math reads. A trigger refuses a payment envelope and clears
  the label when the transaction is no longer a card credit.
- `save_transaction` takes the label. A copy of the app not refreshed yet
  doesn't send it, and saving there keeps the label a refund has.
- Merging duplicates keeps the label, and refuses two that disagree. Matching
  a typed refund to its bank row keeps it too.
- Backup and restore carry it. Older files still restore.
- The test project first. Production only with the owner's go-ahead.
- A feature version (y). Tests: the store rules for both stores, budget math
  unchanged with a label, the form, search, the sheet and a backup round trip.
