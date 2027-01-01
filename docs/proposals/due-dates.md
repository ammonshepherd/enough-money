# Proposal: repeating envelope due dates

Status: **decided 2026-12-12, shipped in v0.69.0.**

## The request

An envelope's due day (v0.57.0) was a day of the month, the same every
month. Some bills don't follow that: a water bill every other month, a
babysitter every 2 weeks, groceries every Friday, a subscription once a
year. Let an envelope's due date repeat in those ways.

## Decided

- **A date only, display only.** A due date says when a bill is due. It
  has no amount, changes no other number, and nothing tracks whether the
  bill was paid. A "set aside" hint (an amount ÷ the months between due
  dates) and progress toward it were considered and dropped: that is what
  a goal already does (amount per month, week and day, and a ring).
  Goals and due dates stay separate features: a goal needs an amount and
  ends once met, while a due date repeats, needs no amount, and belongs on
  card payment envelopes, which never have goals.
- **Six repeat choices**, plus None:
  - **Monthly:** a day, 1st–31st. Due days from before stay this,
    unchanged.
  - **Every few months:** every 2, 3, 4 or 6 months on a day, and the
    month it is next due in (which sets the months it falls in). 12 is
    Yearly.
  - **Weekly:** every week or every 2 weeks, on a weekday. Every 2 weeks
    also takes the next date it is due, which sets which weeks count.
  - **Twice a month:** two days of the month.
  - **Yearly:** a month and day.
  - **Once:** one date; never due again after it.

  No "2nd Tuesday" or "last weekday" rules: few household bills follow
  them, and they would crowd the picker.

- **Short months:** a day past a month's end falls on its last day; a
  Yearly Feb 29 is Feb 28 in other years.
- **The row shows the month on screen:** "Due 15th"; every day when due
  more than once ("Due 14th, 28th"); every week only the next one, with
  its weekday ("Due Fri 18th"); and in a month it is not due, the next
  date, muted ("Next Jan 15"), so a bill every few months or every year
  stays visible. A Once date that has passed shows nothing.
- **Soon** is unchanged: amber from 3 days before a due date through the
  day itself, only in the current month.
- **The envelope sheet** shows a chip per choice, that kind's fields, a
  line saying what was picked with the next dates where they help, and a
  small calendar of the month on screen with the due days filled in and
  today ringed.

## Later (built in v0.75.0, `monthly-goals.md`)

- A goal that repeats ("$600 by Mar 3, every year"), for bills that come
  every few months or once a year: the place for help setting money aside.

## Built

v0.69.0: `src/models/dueDates.ts` (`DueRule`, `dueDaysIn`, `dueLabel`,
`dueSummary`, `startRule`, `dueColumns` / `dueRuleFrom`, `monthWeeks`),
the migration adding `due_repeat`, `due_every`, `due_day2` and `due_on`
to `categories` with the `categories_due_rule` check (a `due_day` alone
stays monthly, so no rows changed), the stores, Backup, `DueDateField`
and `DueChip` in `src/views/budget/DueDay.tsx`, and the tests in
`dueDates.test.ts`, `backup.test.ts`, `storeRules.shared.ts` and
`e2e/due-days.spec.ts`.
