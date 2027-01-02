# Proposal: more than one budget

Status: **approved 2027-01-01 (from scratch, copy and backup file), shipped in
v0.77.0.** Written 2027-01-01 against v0.75.0.

Picture (made-up figures): `docs/mockups/multiple-budgets.png`.

## The request

Start a new budget from scratch, for example each year, and keep the old one
to look back at. Also make restoring a backup easier by restoring it into a
new budget. Today that takes a new sign-in with another email address
(`docs/backups.md`).

## In short

- **Budget math: no change.** Each budget works exactly as the one budget
  does today, and no number in one depends on another.
- **Every table already belongs to one household, so a household already is a
  budget.** A second budget is a second household row. What stops it today is
  one rule in the database (a person belongs to one household) and an app that
  loads everything the person may see.
- **Database: one migration.** It removes that rule and adds two functions. No
  existing row changes, and no Edge Function changes.
- The app says "budget" wherever it says "household" today. Code and database
  keep `household`.

## A new budget

Manage → Budgets → New budget asks for a name and how to start:

| Start                          | What it holds                                              | Then                                  |
| ------------------------------ | ---------------------------------------------------------- | ------------------------------------- |
| From scratch                   | The six starter envelopes, as a first budget gets today    | The setup steps                       |
| Copy my accounts and envelopes | The open budget's setup and real balances, no transactions | The notice asking to assign the money |
| From a backup file             | Everything in the file, as it was                          | The Budget page                       |

It opens as soon as it is made. The other budgets do not change. It is all or
nothing: if anything fails, no budget is made.

### Copying the setup

Copied from the open budget:

- Open accounts, tracking accounts too, with their bank CSV settings.
- Groups and envelopes in their order, with due dates and active goals.
- Tags, payees and income rules. A rule for a closed account is left out.

Not copied: transactions, Planned, Expected income, Assigned, Saved, bank
statements, closed accounts and archived goals.

**Starts on** is a date up to today, and the first of this month is filled in.

- Each account opens with its balance that morning: its opening balance plus
  every transaction dated before that day. An account opened later keeps its
  own opening date and balance.
- Transactions from that day on are not copied. The form says how many there
  are, and they come in again with the bank's CSV.
- The old budget should be up to date first. A CSV row dated before the start
  is refused by the new budget (today's rule for an account's opening date),
  so a late December purchase that posts in January needs the account's
  opening balance corrected. The form says so.

**What happens to the money:**

- Money that sat in envelopes becomes Available to Assign, because nothing is
  assigned yet.
- **This includes money set aside to pay a card.** The card starts with what
  it owes, and its payment envelope starts at $0.00. The form names the
  amounts, so assigning to the card comes first.

### From a backup file

- Choose the file, and the app checks it and says what it holds, as today.
  Cancel at that point makes nothing, so this is also how to check a backup.
- The name is filled in from the file, with "(restored)" when a budget with
  that name exists.
- A restore never replaces anything, so Manage → Restore from Backup opens this
  form, is no longer red, and no longer needs an empty budget.
- "Name your budget" (someone with no budget yet) offers it too. Setup no
  longer has to tell people to cancel first.

## Switching

- **On a phone**, once there are two budgets, the open budget's name shows
  under "EnoughMoney" at the top. Tapping it opens Manage → Budgets. With one
  budget the top stays as it is.
- **On a desktop**, the name at the bottom of the sidebar does the same.
- Manage → Budgets (Household today) lists them, newest first, with a tick on
  the open one. Tapping another opens it on the Budget page, in this month.
  Below the list are the open budget's name, its people and Delete.
- Each device remembers its own open budget (localStorage, per user). If that
  budget is gone, the newest one opens. So two people can look at different
  years at the same time.
- Compact rows, the theme and the sidebars stay per person. Plan
  drafts are already kept per budget; collapsed groups are since v0.77.0.

## People

- Each budget has its own people, as a household does today: at most 5, one
  owner.
- New budget has "Share it with the same people", on when the open budget is
  shared. They are added as members at once, with no invite to accept, since
  they already share a budget with the person. Whoever makes the budget owns
  it. Invites still waiting are not copied.
- The others see the new budget in their list. What is open on their devices
  does not change.
- **Joining gets simpler.** Accepting an invite adds a budget. It no longer
  needs the person's own budget to be empty, and no longer deletes it.
- Leaving a budget opens another one, or "Name your budget" when it was the
  last.
- A person can be in at most 20 budgets, which stops an accident or a loop.

## Deleting a budget

- Only its owner can, at the bottom of Manage → Budgets, by typing the
  budget's name. The page offers a backup first and says who else loses it.
- It is deleted at once with everything in it, and there is no undo. The
  nightly backups still hold it for 35 days, and the monthly copies for about
  a year.
- It is part of this because a restore made only to look at something, or a
  new budget started by mistake, should not stay in the list forever.

## What starting over costs

- **History stays in the old budget.** Averages while planning use the last
  three months, so a new budget has none until its first month is over.
- Reports (`docs/proposals/reports.md`) would cover one budget at a time
  unless they are designed to read several.

One budget can also run for years. A new one is a choice, and the app does not
suggest it each January.

## Left out for now

- **Keeping each envelope's money in a copied budget.** Possible without a
  math change. It would be one more choice on the form.
- Archiving or locking an old budget. Three or four names in a list do not
  need it.
- Moving money or transactions between budgets, or showing two side by side.
- Handing a budget to another owner (already in SPEC.md §9).

## How it would be built

**Database**

- Drop the `unique` on `household_members.user_id`, and add a plain index on
  it in its place. The primary key keeps a person once per household.
- `create_household` loses its "already belong" check and gets the limit of 20.
- `create_budget(name, backup, people_of, to_assign)`, new: makes the household, loads the
  backup when there is one (through `restore_backup`, in the same transaction),
  and adds the people of `people_of`. It checks that the caller belongs to
  `people_of`, and the limits of 5 and 20.
- `delete_budget(household)`, new: owner only.
- `accept_household_invite` only adds the membership.
- `move_between_envelopes` refuses envelopes of two budgets. It relied on a
  person having only one.
- Row Level Security needs no change: every policy already checks membership of
  the row's own household.

**App**

- **Copying reuses the backup format.** A pure function in `src/models/` turns
  the open budget's backup into a smaller one: no transactions, new opening
  balances, no month records. `create_budget` then loads it like any file. So
  balances come from `accountBalance` in `budgetMath.ts`, with no second copy
  of that sum in SQL. A table or column added to Backup later must also say
  whether copying keeps it: the code does not compile until it does.
- `load()` takes the household id and filters all eleven of its table reads by
  it. Today they rely on the person having only one household, so this is the
  part to test hardest: a missed filter would mix two budgets.
- `listBudgets()`, a `currentBudget.ts` module for the remembered choice, and
  the memory store with several households.
- Switching remounts the pages, so no open sheet or search carries over.
- SPEC.md, CLAUDE.md, `docs/backups.md` and the Getting Started page change
  with it. `npm run backup` and the nightly backup already save every
  household, so they need no change.

**Updating.** A copy of the app from before this version stops with an error
for someone who has two budgets, rather than mixing them. Its Refresh banner
still shows. Everyone who shares the budget should refresh before a second one
is made, and this is checked while building.

**Tests**

- Two budgets for one person never show each other's rows, in every table.
- Someone who shares one budget cannot read, change, copy or delete another.
- Copied balances match the old budget's, with voided rows, transfers, splits
  and card payments in it. Available to Assign is the sum of the bank accounts,
  and every envelope holds $0.00.
- A restore that fails leaves no budget behind.
- Deleting a full budget works and leaves the others whole.
- Joining with a budget of one's own keeps it.

It is a feature version, in one release. The migration goes to the test project
first, and to production only with the owner's yes.

## Compared with the earlier spec

An unbuilt spec from October 2026 (v0.33.4) is replaced by this one. Kept from
it: a budget is a household, the choice is remembered per device, and copying
leaves envelope money unassigned. Changed: copying goes through the backup
format instead of a second SQL version of the balances, deleting replaces
archiving, and restoring, setup and invites (all newer than that spec) are
covered.
