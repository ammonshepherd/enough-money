# Proposal: goals that repeat

Status: **draft for approval, 2026-12-31. Nothing is built.** It is written
for "both kinds of monthly goal", the recommended choice; the owner has not
chosen yet.

Pictures (sample figures): `docs/mockups/monthly-goals-options.png` (the
kinds of monthly goal) and `docs/mockups/monthly-goals.png` (yearly bills,
the Budget page and planning).

## The request

A goal today is one amount by one date (v0.44.0), and it ends once it is met.
Two things have no goal: money wanted every month, and bills that come back
every few months or every year (`docs/proposals/due-dates.md` left those to a
repeating goal).

## In short

- **Budget math: no change.** A goal stays display only. It never assigns
  money, never changes Planned and never releases Saved.
- **Database: one migration**, adding columns to `envelope_goals`. Existing
  goals keep working as they are.
- An envelope still has at most one active goal, and a card's payment
  envelope still has none.

## The kinds of goal

| Kind               | What it asks for each month                             | Suits                      |
| ------------------ | ------------------------------------------------------- | -------------------------- |
| By a date (today)  | An equal share of what is missing, until the date       | A trip, a new laptop       |
| By a date, repeats | The same, then it starts again for the next date        | Car insurance, yearly fees |
| Set aside monthly  | The same amount every month                             | An emergency fund          |
| Refill monthly     | The amount less what was left over when the month began | Groceries, gas, gifts      |

### Set aside monthly

- Left to assign = amount − Assigned this month, never below $0.00.
- What is left over does not lower it, so the envelope grows.
- It has no end. It is changed or removed with Edit goal.

### Refill monthly

- Left to assign = amount − (Saved carried into the month + Assigned this
  month), never below $0.00.
- **Spending does not make it ask again.** With a $600.00 goal, $80.00 left
  over and $520.00 assigned, it is met for the month even after $400.00 is
  spent. Next month asks for whatever is then missing.
- **Left over money stays in Saved.** In that example Remaining starts at
  $520.00, not $600.00. The other $80.00 is spent by releasing it, as today,
  or when the cover prompt uses it. Releasing it automatically each month
  would change the rule that Saved is a reserve, so it is not part of this.

### By a date, repeating

- "Repeats" is added under "Reach it by": Doesn't repeat (the default), every
  2, 3, 4 or 6 months, or every year. These are the same periods as due dates.
  A day past a month's end falls on its last day.
- The date it works toward is the first one in this month or later. So the
  whole due month belongs to that bill, and the next month starts saving for
  the next one.
- This month's share = (amount − Saved carried in) ÷ months through the due
  month, this one included, rounded up to the cent. This is today's rule.
- **Paying the bill does not make it ask again.** Left to assign = share −
  Assigned this month. A goal that doesn't repeat keeps today's rule, where
  spending from the envelope lowers its progress.
- A bill paid late corrects itself: once the money is gone, the next month's
  share is worked out from what is really there.
- The envelope's due date stays separate, as decided. When the envelope has a
  due date that repeats the same way, the form starts with its next date and
  period filled in.

For every kind, money moved out of the envelope lowers its Assigned, so it is
asked for again. A refund counts from the next month, as part of what was
left over.

## Where it shows

### The envelope sheet

- "Set a goal…" opens the form with three chips: By a date, Set aside
  monthly, Refill monthly. One line says what the chosen kind does.
- Once set, the panel keeps today's look: a ring, the amount, and a note with
  what is left to assign this month or "✓ On track for December".
  - Set aside: "$200.00 a month", "$120.00 of $200.00 set aside".
  - Refill: "Refill to $600.00", "$103.55 left over + $400.00 assigned".
  - Repeating: "$600.00 by Mar 3, 2027 · every year". Once the envelope holds
    it all: "Ready for Mar 3, 2027".
- The ring of a monthly goal fills with what was put in this month and does
  not empty as the money is spent.
- Archive goal stays only on a goal that doesn't repeat, since the others
  never finish.
- As today, the panel is about today's month, whichever month is on screen.

### The Budget page

- One small line at the bottom of the row, "Goal: $96.45 left to assign",
  only in today's month and only while something is left. It disappears once
  the goal is on track, so a finished month looks as it does now.
- It shows for every kind, today's goals by a date included.
- Compact rows hide it. On a desktop it sits under the envelope's name.

### Planning a month (v0.74.0)

- Step 3 shows these goals as it shows goals by a date, with one tap to use
  the amount: "Goal: refill to $600.00", "Plan $496.45".
- "Fill amounts from" gets one more choice, **Goals**. It fills every envelope
  with a goal and leaves the other amounts alone. Nothing is filled in by
  itself, as decided in v0.74.0.
- Step 2 selects these envelopes at the start, as it does for goals now.
- When planning ahead, while the month before is still going on:
  - Set aside: the amount.
  - Refill: the amount less only what is in Saved now. Remaining is left out,
    because it may still be spent. The plan can come out a little high, never
    short because of money that was then spent.
  - Repeating, with a due date before the planned month: the bill counts as
    paid, so the plan starts on the next one.

## Suggested answers to the smaller questions

- **History when the amount changes:** none. A new amount counts from this
  month on, and past months never show a goal, so there is nothing to keep.
  Reports can add it if they need it.
- **Link to Planned:** only the suggestion while planning. A goal never writes
  Planned.
- **Two goals on one envelope** ("$200.00 a month until it holds $5,000.00"):
  not now. It would crowd the form and the row.
- **A "fund goals" button** that assigns what every goal needs in one tap: a
  later release of its own. It changes no budget math, but it assigns real
  money and needs its own answer for when Available to Assign is too low.

## How it would be built

- `envelope_goals` gets `kind` (`by_date`, `set_aside` or `refill`; existing
  rows become `by_date`) and `repeat_months` (null, 2, 3, 4, 6 or 12, only for
  `by_date`). `goal_date` becomes optional and is empty for the two monthly
  kinds. A check keeps each kind to its own columns.
- `goalProgress` and `planningFigures` in `budgetMath.ts`, with unit tests:
  spending in the month, money moved out, a release from Saved, a refund, a
  bill paid early, on time and late, short months, and planning ahead.
- `goals.ts`, both stores with shared rule tests, Backup (older files still
  restore), `GoalPanel`, the envelope rows and `PlanMonthOverlay`.
- An app copy from before this version may not understand a goal without a
  date, so every device should be refreshed before one is set. This is
  checked while building.
- It is a feature version. The migration goes to the test project first, and
  to production only with the owner's yes.
