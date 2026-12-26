# Proposal: moving Remaining into Saved at any time

Status: **waiting for approval (2026-12-26), nothing built.** It changes a
budget rule, so it would be a feature version (y).

## The request

Move money from an envelope's Remaining into the same envelope's Saved
whenever you like, instead of waiting for the month to end.

## Today

Money goes from Remaining to Saved only when a month ends. The other
direction (Release from Saved) works at any time.

## Proposed

- **The math:** the formulas stay as they are. What changes is one limit:
  Released from Saved, kept per envelope and month, may go below $0.00.
  Below $0.00 it means money was moved into Saved.

  ```
  Remaining(M) = Assigned(M) + Released from Saved(M) − Spent(M)
  Saved now    = Saved(M) − Released(M)
  Saved(M+1)   = Saved(M) − Released(M) + Remaining(M)
  ```

  Example: $300.00 assigned, $120.00 spent, $180.00 left. Moving $50.00
  into Saved makes Released −$50.00.

  |                      | Before  | After   |
  | -------------------- | ------- | ------- |
  | Remaining            | $180.00 | $130.00 |
  | Saved                | $0.00   | $50.00  |
  | Envelope money       | $180.00 | $180.00 |
  | Saved, start of next | $180.00 | $180.00 |

- **What does not change:** Available to Assign, Assigned, Planned, Spent,
  a goal's progress and every later month. Money only changes place inside
  the envelope, and at the end of the month it would have become Saved
  anyway.
- **How much:** above $0.00 and at most Remaining. An envelope with nothing
  left does not offer it.
- **Taking it back:** "Move some into Remaining…", as today.
- **Overspending afterwards:** the cover prompt works as today. Available to
  Assign comes first when it can cover, so money moved into Saved is used
  only when it can't, or when Saved is chosen.
- **Lowering Assigned:** money moved into Saved no longer counts as left, so
  Assigned can't go below what was spent plus what was moved. The message
  says so.

## Where it shows

- **Envelope sheet (and the desktop panel):** the Saved panel gets "Move some
  into Saved…", at $0.00 Saved too. It opens an amount and a Move button,
  like "Move some into Remaining…".
- **Move money (tap what is left on a row):** "Saved, in ⟨envelope⟩" is the
  first choice under Move to. The line "Its Assigned goes down by the
  amount" shows only for the other choices.
- **Money flow this month:** a line "Moved to Saved −$50.00".
- **Notice:** "Moved $50.00 to Saved".

## Recommended answers, to confirm

1. **Both places** (the Saved panel and Move money), not only the panel.
2. **One net figure a month.** Releasing $30.00 and moving $50.00 into Saved
   in the same month shows "Moved to Saved −$20.00", not two lines. Two lines
   would need a new column.
3. **This month and later only**, like Move money. In a past month what was
   left is already in the next month's Saved.
4. **Not on a card's payment envelope.** It shows Saved and Remaining as one
   figure, Available to pay, so nothing would seem to happen.

## Building it

- **Database:** one migration. `category_months.released` may be negative,
  and `adjust_category_month` stops refusing it. No existing rows change.
  The test project first; production only with the owner's go-ahead.
- **Backup:** a backup file may carry a negative Released. Older files still
  restore.
- **Copies of the app not refreshed yet:** a version from before this one
  can't read a negative Released, and its Budget page would come up blank
  until the app is closed and opened again. Everyone in a household should
  tap Refresh on each device before anyone uses this.
- **Tests:** the math, both stores, backup, the sheet and Move money.
