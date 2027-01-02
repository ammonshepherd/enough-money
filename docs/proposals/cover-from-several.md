# Proposal: cover a shortfall from several places

Status: **waiting for the owner's approval; nothing built.** It changes a
budget rule, so it would be a feature version.

Picture (sample figures): `docs/mockups/cover-two-sources.png`.

## The request

SPEC.md §9: "A cover that mixes undoing a later month's release with another
envelope is not offered." The cover prompt takes one answer, and apart from
the envelope's own Saved, that one place must cover everything left. So a
transaction can be blocked even though the money is there, in two places.

## Example

Gifts had $50.00 left in November. It was carried into December as Saved, and
December moved it from Saved into Remaining and has spent $20.00 of it. Now a
$50.00 gift bought in November is entered, so November needs its $50.00 back.

- December still has $30.00 of that money, unspent. It can go back.
- The other $20.00 is spent, so it must come from somewhere else.
- **Today** the $30.00 isn't offered, because it can't cover all $50.00.
  Available to Assign or one other envelope must have the whole $50.00.
  With $12.00 Available to Assign, $15.00 in Clothes and $9.50 in Gas, the
  prompt says there isn't enough money.
- **Proposed:** take $30.00 from Gifts in December, $12.00 from Available to
  Assign and $8.00 from Clothes.

## The rule

1. **Unspent money in a later month can cover part.** Each later month gives
   back what it released from Saved and still has unspent (the code calls this
   undoing the release). Only what is already spent needs other money.
2. **Any place can cover part.** Available to Assign and every envelope with
   something to give can be chosen. Each gives what it has, up to what is
   still short, and the prompt asks for the rest.
3. **All or nothing.** Nothing is saved until the whole shortfall is covered.

What stays the same:

- No envelope goes below $0.00, and no later month's Saved does either.
- A card's payment envelope is never a source (v0.68.3), and a card payment
  uses its own Saved first (v0.64.0).
- Available to Assign covering everything leaves Saved alone; otherwise this
  envelope's Saved is released first.
- When one place can cover everything, the prompt opens with the same choice as
  today, on one line.
- Selected rows changed together still never prompt (a batch is refused).

### The math

For a shortfall in month M, with X more leaving the envelope in M (or, when a
change takes money back, the part each month ends up further short):

```
Own short      = what M lacks after this envelope's Saved is released
Short(K)       = max(0, X − Saved(K) after releases)          for each later month K
Can undo(K)    = max(0, min(Released(K), Remaining(K)))
Other money    = max(0, Own short, largest Short(K) − Can undo(K))
Undone in K    = max(0, Short(K) − Other money)
```

Other money at $0.00 is today's full undo. Money given to M also helps every
later month, which is why one figure covers them all. Once part of the
shortfall is covered by another place, the undo drops by the same amount.

A throwaway test ran this against `budgetMath.ts` on 60,000 random budgets.
It never left a month below $0.00, one cent less of other money was never
enough, and it matched today's undo wherever today's is offered.

## The prompt

- **No "undo" or "release".** The later month is named like any other place:
  "Gifts in December". This also replaces today's "Undo $X of December's
  release from Saved". The line above says why: "The $50.00 Gifts had left in
  November was carried into December. $20.00 of it is spent and $30.00 is
  still there."
- **Each line's label is what that place gives**, never what is still short:
  "Take $12.00 from Available to Assign", then "Take $8.00 from Clothes".
  Under the lines: "Covers all $50.00", or "$8.00 still to cover".
- It opens filled in, so usually one tap on Cover and save is enough:
  1. the same envelope in the later month, when it has unspent money;
  2. Available to Assign, when it covers all that is left;
  3. else the first envelope that covers all that is left;
  4. else all of Available to Assign, then 3 again for the rest.

  If no single envelope covers what is then left, the next line stays empty
  for the user to choose, and Cover and save waits.

- Changing a line works out the lines after it again. Choosing a place that
  covers everything removes them.
- The list shows what each place has ("has $12.00"), those that cover
  everything left first. A place already used is not listed again.
- "There isn't enough money" shows only when all the places together can't
  cover it.

## Choices

- **A. As many places as it takes (recommended).** The rule above. The extra lines
  appear only when one place isn't enough.
- **B. The later month plus one place.** That one place must cover all the
  rest. Shorter, but the example stays blocked: no single place
  has $20.00. Two small envelopes still can't share a cover either.
- **C. Leave it.** Money is first moved by hand with Move money, then the
  transaction is saved.

## Building it

- `budgetMath.ts`: a partial undo beside `laterReleaseCuts`, and
  `coverSources` listing envelopes that can give part.
- `coverPlan.ts`: a cover holds a list of sources instead of one choice. Unit
  tests for the example, both kinds of shortfall, splits and card payments.
- `CoverCard.tsx`: the lines. UI tests on phone and desktop.
- No database change: covers are already saved as separate month changes and
  moves. As today, they are saved one after another before the transaction,
  so a lost connection partway can leave a move made without it.
- CLAUDE.md → Rules and SPEC.md (Cover prompt, §9) are updated with it.

## Not part of this

Choosing which envelope pays a card when its payment envelope already holds
enough. Nothing is short then, so the cover prompt never opens. Today that
money is moved into the payment envelope with Move money before or after the
payment. A shortcut for it, perhaps in Pay card, would be its own proposal.
