# Proposal: planning each month in three steps

Status: **layout chosen 2026-12-30 (three steps); waiting for the owner's
approval of this spec. Nothing is built.**

Picture: `docs/mockups/monthly-planning.png` (sample figures; it shows
January 2027 being planned on December 29).

## The request

Planning a new month should work like first-time setup: a separate screen
for each month, over the Budget page. First set how much the household
expects to make (today's way of doing that is good). Then choose the
envelopes, usually last month's. Then, for each envelope, see what was spent
last month and the 3-month average beside a field for the amount. A Save
button makes it the month's plan. A month with no plan shows this screen.

Added on 2026-12-30: when an envelope has a goal dated in that month or
later, show it, and how much to plan this month to reach it when the same
amount goes in every month until the goal's date.

Three layouts were compared: one long page in place of the Budget page,
three steps in an overlay, and extra figures on the Budget page itself. The
owner chose the three steps.

## What happens today (v0.73.1)

A month that opens with every Planned at $0.00 shows a "No plan for ⟨month⟩
yet" card on the Budget page (`PlanStart` in
`src/views/budget/PlanStart.tsx`): set Expected income, then copy last
month's Planned or Spent, or upload a plan CSV. After copying, each Planned
is changed in its own row, with no earlier figures beside it. Every change
saves as it is made.

## Decided

- **An overlay with three steps**, looking like the setup overlay
  (`SetupOverlay`): "Step N of 3 · ⟨Month YYYY⟩", Back at the bottom left,
  Next (Save plan on the last step) at the bottom right.
- **Nothing changes until Save plan**, with one exception: an envelope added
  in step 2 is a real envelope at once (see below).
- **Planned means this month's new money** (owner, 2026-12-29). Money
  released from Saved is not planned again.

- **A saved plan is changed on the Budget page** (owner, 2026-12-30). The
  three steps are only for a month with no plan; afterwards each Planned is
  changed in its row and Expected income from the plan strip, as today.
- **The average income suggestion skips a month that isn't over** (owner,
  2026-12-30) and says which months it covers.

## Proposed details

### When it shows

- It opens by itself over the Budget page when all of these are true: the
  month is this month or later, it has no plan (`monthHasPlan`: every
  Planned is $0.00), and some earlier month has had a plan. The last
  condition keeps it away from a brand-new budget, which has the setup
  overlay, and from someone who cancelled setup to join or restore.
- **Not now** (step 1), × (every step) and Escape close it. It then does not
  open by itself again for that month on that device, so opening the app to
  add a transaction is never held up twice.
- While a month has no plan, the "No plan for ⟨month⟩ yet" card stays on the
  Budget page, shortened to one line and two buttons: **Plan ⟨month⟩**, which
  opens the steps, and **Upload a plan CSV**. This is also how a past month
  or a first plan is started.
- Only one overlay shows at a time: setup first, then this one, then the
  install offer.

### Step 1: Expected income

- The amount field and the one-tap suggestions work as they do now
  (`incomeSuggestions`), except the average: it uses the last three finished
  months, as the envelopes' average does, and names them: "Average,
  Sep–Nov". The plan strip's Expected income dialog changes the same way.
- If the month already has an Expected income, it is filled in.
- It may be left empty: no Expected income means no limit on Planned, as
  today.
- "Upload a plan CSV instead" closes the steps and opens the existing plan
  import for the month.

### Step 2: Your envelopes

- Every envelope is listed by group with a checkbox. Card payment envelopes
  are left out, as they have no Planned.
- Selected at the start: the envelopes with a Planned above $0.00 or any
  spending in the **last planned month**, which is the latest earlier month
  that has a plan (normally last month), and every envelope with a goal to
  save for (below). "Select all" selects the rest.
- An envelope with such a goal says so: "Goal by Jun 2027".
- Leaving an envelope out affects only this month's plan. The envelope is not
  deleted, and the Budget page still shows it if it is in use that month
  (`envelopeInUse`: money is never hidden).
- "+ Add" on a group makes a new envelope there and selects it. It is saved
  at once, like the + on the Budget page. Renaming, moving and deleting stay
  in Manage → Envelopes.
- Next needs at least one selected envelope.

### Step 3: Plan where it goes

- A strip stays in view: "Planned $X of $Y" and "$Z left to plan", or "Over
  planned $Z" in orange. With no Expected income it shows only what is
  planned.
- Each selected envelope shows its name, due day, what was spent last month,
  the 3-month average and an amount field. A phone puts the two figures under
  the name; a desktop shows a table.
- Amounts start from the last planned month's Planned. **Fill amounts from**
  replaces all of them: that month's plan, last month's spending, the 3-month
  average, or Blank. If an amount was typed by hand, it asks first.
- **Goals:** an envelope with a goal to save for shows it under its figures:
  "Goal $500.00 by May 2027" and "Plan $60.00 a month". Tapping the second
  line puts that amount in the field. It gets a check mark once the amount is
  at least that much. It is only a suggestion: nothing is filled in by
  itself, and a plan below it can be saved.
- **Save plan** needs at least one amount above $0.00 and is off while the
  plan is over the Expected income. Money may be left to plan. (First-time
  setup needs exactly $0.00 left; that does not change.)

### What the figures mean

Both figures are display only and are worked out in `budgetMath.ts`.

- **Last month** is the month before the one being planned. If that month is
  still going on, it is labelled "so far". If it has not started, today's
  month is used.
- **3-month average** uses the last three finished months before the one being
  planned, so a half-finished month never pulls it down. The months are
  named ("Sep–Nov"). With fewer finished months since the budget began, it
  uses those; with none, it shows "–".
- **Spent** is the same figure the Budget page shows (`outflow`: refunds taken
  off, never below $0.00).
- **The part from Saved** is shown under the amount, "★ $450.00 from Saved":
  the smaller of Spent and that month's Released. Released is a net figure
  since v0.73.0, so money moved back into Saved lowers it, and a month below
  $0.00 (more moved into Saved than released) counts as none.
- **Filling from spending or the average leaves the Saved part out.** For
  example, a $540.00 car insurance bill with $450.00 released from Saved
  shows as $540.00 but fills in $90.00.

### What a goal needs this month

- **Which goals:** the envelope's active goal (`activeGoal`) when its date is
  in the month being planned or later. A goal the envelope's money already
  reaches says "Goal $500.00 reached", with no amount.
- **The amount:** (goal − what the envelope is expected to hold when the month
  begins) ÷ the months from this one through the goal's month, both included,
  rounded up to the cent. For example, $500.00 by May with $200.00 already in
  the envelope leaves $300.00 over January to May, so $60.00 a month.
- **What it is expected to hold** starts from the envelope's money (Saved and
  Remaining). When planning ahead, each month before the planned one that has
  not finished counts its Planned if that is more than its Assigned.
  Otherwise, money already planned for December would be asked for again in
  January.
- Planning today's month uses the Saved carried into it instead, so money
  already assigned this month doesn't lower the amount. That is the same
  share the envelope sheet shows (`thisMonth.share` in `goalProgress`,
  decided in v0.68.4), so the two never disagree. It extends that rule to
  later months and does not change it.
- Moving Remaining into the envelope's own Saved (v0.73.0) changes none of
  this: the envelope holds the same money either way.
- The amount is what must stay in the envelope. If the envelope will also be
  spent from that month, plan that spending on top.

### Saving

- Save plan stores the Expected income, the Planned of every selected
  envelope (also those at $0.00, so they show on that month's Budget page),
  and $0.00 for any left-out envelope that already had a Planned.
- The overlay closes and a notice says "January planned: $2,505.00 in 10
  envelopes". The Budget page then works as it does now, and each Planned
  can still be changed in its row.
- If saving fails, the overlay stays open with everything typed, and Save plan
  can be pressed again.
- If someone else in the household planned the month in the meantime, it asks
  before replacing their plan.
- What is typed but not saved is kept on the device (localStorage, by user,
  household and month), because a phone may close the app when the user
  switches to their bank's app. It is cleared on Save plan and on Sign out.

## What does not change

- **Budget math:** none. Planned and Expected income affect no other number,
  and planning assigns no money. Goals stay display only.
- **Database:** no migration. Saving uses `setPlannedAmounts` and
  `setExpectedIncome`, which exist.
- **The limit on Planned** is the same (`plannedRaiseAllowed`). Today a copy
  may leave a plan over its Expected income; in these steps Save plan waits
  until it is not. A CSV import may still leave it over.
- The orange "over Planned" rule. Counting released Saved there is a separate,
  already chosen change that is waiting for its own go-ahead.

## What's new note (draft, not yet approved)

> Plan a new month in three steps: expected income, envelopes, then amounts, with past spending and what each goal needs beside them.

## Building it

- `src/models/monthPlanning.ts`: the draft (income, selected envelopes,
  amounts), what it starts with, each fill, and when each step is ready.
- `src/models/budgetMath.ts`: last month's spending, the average and the part
  from Saved, and what a goal needs in a later month, with unit tests.
- `src/controllers/usePlanMonth.ts` and `src/views/PlanMonthOverlay.tsx`. The
  shell (heading, steps, bottom bar) is shared with `SetupOverlay`.
- `PlanStart` becomes the short card; copying from it is removed.
- Tests: unit tests for the figures (a bill partly from Saved, refunds, a
  month still going on, a new budget, planning two months ahead, a goal in the planned month, a
  goal already reached, a goal in today's month matching the sheet) and the
  draft; UI tests on phone and desktop for the whole walk-through, Not now,
  a reopened draft and a plan over its income.
- It is a feature version, with CLAUDE.md, SPEC.md and a what's new note
  updated. It touches the on-screen keyboard, so it is also checked in the
  iOS Simulator.
