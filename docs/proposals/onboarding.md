# Proposal: first-time setup and getting-started guide

Status: **decided 2026-12-15, redesigned the same day around a setup
overlay; built in v0.70.0 (videos later).**

## The request

Using EnoughMoney for the first time is confusing. List the setup steps in
order, and show each with screenshots and/or short videos. Making an
envelope on the Budget page is especially hard to figure out.

The owner's first list of steps:

- Install the app
- Name the household budget (maybe call it a budget rather than a
  household?)
- Create envelopes (ask what you spend money on each month; granular or
  broad; perhaps start with rent/mortgage, groceries, gas, utilities)
- Enter Expected income
- Plan which envelopes the Expected income goes to
- Enter the current balances of checking accounts, credit cards, etc.
- Assign available money to envelopes

## What a new household sees today (v0.69.0)

- **Invite and password:** everyone arrives by an invite email and sets a
  password before anything else (`src/models/emailLink.ts`).
- **Install:** Manage → Install on Phone (v0.68.5) gives the browser's
  Install offer or the phone's steps (`installHelp` in
  `src/models/installHelp.ts`, which already tells apart installed,
  browser offer, iPhone/iPad and other). Nothing points a new user to it.
- **Create household:** "One more step / Your household / Name the
  household this budget belongs to.", placeholder "The Smiths"
  (`src/views/CreateHouseholdPage.tsx`).
- **Empty Budget page:** two notices
  (`src/views/pages/BudgetPage.tsx`): "Start by adding an account; its
  balance becomes money to assign." and "No envelopes yet. Add an envelope
  group in Manage, then add envelopes to it here with its + button." A
  new household has no groups, so the first envelope takes a trip to
  Manage → Envelopes and back. This is the part the owner found hard.
- **Plan offer:** "No plan for ⟨month⟩ yet" (`PlanStart` in
  `src/views/budget/PlanStart.tsx`) shows step 1, Expected income, whose
  quick choices appear only when they have an amount (`ExpectedIncome`),
  and step 2, "Fill in Planned for every envelope at once", whose copy
  buttons appear only when last month has something to copy. In a first
  month that leaves only "Upload a plan CSV", which is the wrong
  suggestion for a newcomer.
- **Card debt:** adding a credit card creates its payment envelope in the
  "Credit card payments" group (database trigger). What the card owes
  today shows as Remaining debt there until money is assigned to it.

## Decided

- **Plan first, real money after** (2026-12-15). Making a plan before
  dealing with real money is the main purpose of the app, so envelopes and
  the plan come before accounts. A new user's whole path:
  1. **Set your password** from the invite email (already built; it has
     to happen before anyone can sign in).
  2. **Name your budget.**
  3. **The setup overlay** (below): Expected income, envelopes, Planned,
     accounts.
  4. **The Budget page**, with a notice to assign until Available to
     Assign is $0.00.
  5. **The install offer**, once everything is set up.
- **"Name your budget"** (2026-12-15). The create screen says "budget"
  instead of "household": "Name your budget", placeholder like "Smith
  Family Budget". Manage → Household keeps its name, since that page is
  about the people who share the budget. Wording only; no data change.
  It comes first, before the setup overlay.
- **Setup overlay** (2026-12-15, replaces the Getting started checklist).
  A separate, one-time walk-through for a brand-new budget only. It is not
  the monthly plan offer and never stands in for it.
  - **When:** right after the budget is named. Once per budget, never
    again for that budget once finished or cancelled. Kept in the database
    with the household (not on the device), so another phone or another
    member never sees it again. Budgets made before v0.70.0 are marked as
    set up and never see it.
  - **Look:** covers most of the screen (on a phone it hangs from the top
    like the other sheets; on a desktop it is wider, with step 3 as a
    table). Each step has instructions at the top, Back at
    the bottom left and Next at the bottom right.
  - **Saved as you go:** each step's changes are saved when made, and Back
    shows them filled in.
  - **No empty steps:** Next stays off until the step is filled in (see
    each step).
  - **Cancel only from the first screen:** a "Cancel setup" link there.
    Cancelled, the user is on the normal Budget page, exactly as someone
    who has used the app opening a new month (the plan offer shows as
    usual), and the overlay does not come back. The first screen also says
    that someone who means to join another budget or restore a backup
    should cancel setup and do that from Manage.
  - **The screens:**
    1. **Intro and Step 1, Expected income.** A short paragraph on what
       setting up involves, then this month's Expected income. Next needs
       an amount above $0.00.
    2. **Step 2, envelopes.** A simple editor holding the starter
       envelopes (below): add, rename and delete groups and envelopes, and
       reorder them, groups and envelopes alike, by dragging or with up and
       down arrows (an envelope can also move to another group). Next
       needs at least one envelope.
    3. **Step 3, Planned.** The envelopes as on the Budget page, but only
       their names and Planned amounts, with Left to plan. Instructions:
       fill in Planned for each envelope until Left to plan is $0.00.
       Raising a Planned is limited as everywhere (`plannedRaiseAllowed`).
       Next needs Left to plan at exactly $0.00; an envelope may stay
       at $0.00.
    4. **Step 4, accounts.** A simple list: a checking account with its
       opening balance first, then any number of other accounts of any
       kind (checking, credit card, tracking) with their opening balances
       (a card's as owed), dated today. Next needs at least one account of
       any kind. A credit card adds its payment envelope as usual; the
       screen says that what the card owes is paid down by assigning to
       that envelope.
  - **Finish:** step 4's button says Finish in place of Next and closes
    the overlay onto the real Budget page.
- **Assign notice** (2026-12-15). After setup, a notice above the
  envelopes says to fill in each envelope's Assigned until Available to
  Assign is $0.00. It goes away once Available to Assign is $0.00, or when
  dismissed, and does not come back for that budget.
- **Install overlay** (2026-12-15). Offers to install the app, in place of
  a link to Manage → Install on Phone. What it shows follows `installHelp`:
  - the browser has an Install offer: an **Install** button that opens it;
  - an iPhone or iPad: a link to the steps for adding it to the home
    screen (the same steps Manage → Install on Phone shows);
  - always a **Cancel** link that closes it.

  It shows once per device (one localStorage key for everyone on the
  device), on phones and desktops alike, only after everything is set up:
  after the setup overlay is finished or cancelled (for a budget made
  before v0.70.0, when the app opens). On a browser with no Install offer
  and no known steps it does not show. It never shows when the app already
  runs installed. Manage → Install on Phone stays for anyone who
  cancelled.

- **Starter envelopes** (2026-12-15). Every new budget is created with two
  groups and six envelopes, which step 2 starts from:
  - **Monthly:** Rent/Mortgage, Utilities, Phone
  - **Frequent:** Groceries, Gas, General

  `create_household` makes them. Existing budgets get none.

- **Joining or restoring replaces envelopes** (2026-12-15). A budget that
  holds only envelopes and groups (with their Planned amounts, goals, due
  dates and Expected income, but no accounts, transactions, income rules,
  tags or payees) still counts as empty. Join (Manage → Household) and
  Restore from Backup first say that its envelopes and groups will be
  deleted; on OK they are deleted, then it joins or restores. A budget
  with anything more is refused, as before. The setup overlay's first
  screen points people who mean to do this to Cancel setup.
- **Expected income is required only in setup** (2026-12-15). Later
  months still work without one ("No Expected income = no limit" is
  unchanged).
- **First-month plan offer.** With nothing to copy, the offer says to type
  Planned in each envelope below instead of offering only a plan CSV (for
  a budget whose setup was cancelled).
- **Help page** (2026-12-15): in the app (Manage → Information → Getting
  Started) and on the landing site, the same steps as the setup overlay
  with screenshots (`npm run help:screenshots`, the memory store, phone
  width). Screenshots only for now; short videos later.
- **One release** (2026-12-15): all of this ships together as v0.70.0.
- **Assign up to Planned** is a later feature, not part of this work
  (2026-12-15; listed in `docs/SPEC.md` §9).

## Dropped

- A starter-envelope checklist with ticks and custom fields, and adding a
  group from an empty Budget page (replaced by starter envelopes made with
  every budget).
- The Getting started checklist on the Budget page (2026-12-15, replaced
  by the setup overlay; it would have shown to existing budgets too).
- Showing the install offer before naming the budget or before setup.
- Short videos for each step, for now (screenshots only).

## Open questions

None.
