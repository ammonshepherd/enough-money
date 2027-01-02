# EnoughMoney — guide for Claude

Envelope-budgeting Progressive Web App for a small household (called Budget
Buddy until v0.37.0, then Enough Money, two words, until v0.58.1; backups
made before v0.59.0 carry the old format name `budget-buddy-backup`, which
restore still reads). The owner is
learning Vite, React and TypeScript: explain new concepts briefly in PR
descriptions and when asked, without being condescending.

This file holds the decided math, rules and process. `docs/SPEC.md` describes
everything else (structure, data model summary, screens, CSV import, look and
feel, what is not built yet), and `supabase/migrations/` is the exact database.
Keep all three in step when behaviour changes. Every version bump also
updates SPEC.md's "Version described" line to the new version, so the file
always describes the app as of that version (including §9, not built yet).

## Stack (decided)

- Vite + React + TypeScript, `vite-plugin-pwa` for installability, with
  `registerType: "prompt"`: a new deploy never reloads the app by itself; a
  banner offers Refresh (`src/controllers/useAppUpdate.ts`, decided in v0.32.0).
- Supabase (Postgres + email auth + Row Level Security). Production project
  ref: `lkaurrcarzzkbqdwqfge` ("enough-money"). Test project ref:
  `kiqbgjgvptgknmboazaq` ("enough-money-test"), used only by tests; see
  `docs/testing.md`.
- Vitest (unit/integration) and Playwright (UI).
- Browser support: this project's Baseline target is Baseline Widely
  available (the app is installed on phones, so iOS Safari counts). A newer
  feature needs a fallback or feature detection (`@supports`), and any
  polyfill is bundled from npm and loaded with `import()`, never from a
  CDN (the Content Security Policy blocks outside scripts). Web UI work
  follows the Modern Web Guidance plugin (`.claude/settings.json`).
- Hash routing, so any static host serves every page from one `index.html`.
- Hosting (moved from GitHub Pages in v0.37.0): Cloudflare at
  `https://enoughmoney.app` (Cloudflare registrar and DNS), a Worker that
  only serves static files (`wrangler.jsonc`: no workers.dev or preview
  URLs, since every build uses the production database). The GitHub Actions
  workflow `deploy.yml` checks and builds every PR and, on pushes to `main`,
  runs `wrangler deploy` (pinned version) after the checks pass.
- Site layout (decided in v0.43.0): the landing page is at
  `https://enoughmoney.app/` and the app at `https://enoughmoney.app/app/`.
  Vite `base` is `/app/` and the app builds into `dist/app/` (the build
  refuses an output folder not named `app`); the PWA manifest
  scope/start_url are `/app/`, but its `id` stays `/` (the app's identity
  from before v0.43.0, so Chrome moves existing installs to `/app/`
  instead of treating it as a new app; never change it). `landing/` holds the landing page as plain
  static files that `sitePlugin` in `vite.config.ts` copies to the site root
  (`landing/README.md` has its rules). Its pictures (`landing/images/`) come
  from the test database via `npm run landing:screenshots`; its wording
  says money is assigned to envelopes and that an envelope never runs
  short (a transaction waits until the envelope has enough), never
  "give every dollar a job" or "cover a shortfall". Two landing files keep pre-v0.43.0
  users working and must stay: `legacy-redirect.js` (first script on the
  landing page) sends `/#route` links and home screen icons saved at `/`
  to `/app/`, and `sw.js` retires the old service worker registered at
  the root. The UI tests build into `dist-e2e/app/` and `vite preview`
  serves it at `/app/`.
- Supabase URL and anon key are injected at build time from repository
  Actions variables; `CLOUDFLARE_API_TOKEN` (secret) and
  `CLOUDFLARE_ACCOUNT_ID` (variable) deploy. Supabase Auth Site URL must be
  `https://enoughmoney.app/app/`, and the redirect URLs must include it.
  Public sign-up and every provider but email stay off. People are
  invited from the dashboard (Invite user, v0.50.0) or, into a household,
  from Manage → Budgets (v0.60.0, the `invite-household-member` Edge
  Function, which sends the same Invite user email): the Invite user,
  Reset password and Change email address email templates link to
  `{{ .SiteURL }}?token_hash={{ .TokenHash }}&type=invite|recovery|email_change`
  (never `{{ .ConfirmationURL }}`, whose `#` session clashes with hash
  routing; the emails' HTML is kept in `supabase/templates/`, v0.52.1,
  and pasted into the dashboard); the app removes the token from the URL, exchanges it only once
  the person taps the link page's button (v0.54.3: never on page load,
  since mail scanners open links in a real browser and used tokens up)
  and, after an invite or reset, asks for a password before anything else
  (`src/models/emailLink.ts`,
  `src/controllers/useEmailLink.ts`, docs/SPEC.md → Sign in). The whole site
  (landing page included) carries one Content Security Policy
  (`vite.config.ts`), on the app as a `<meta>` tag and site-wide in
  `dist/_headers` (sent as a header by Cloudflare, with
  `frame-ancestors 'none'`); a new outside resource must be added to it. Cloudflare features that inject scripts
  (Web Analytics auto-inject, Rocket Loader, email obfuscation) stay off.
  Actions are pinned to commit hashes.
- Email (v0.47.0): Bird sends Supabase Auth's emails (custom SMTP) and,
  through its API, Give Feedback messages: the `send-feedback` Edge Function
  (`supabase/functions/send-feedback/`, deployed by hand, README there)
  holds the Bird key and addresses as function secrets. The browser never
  calls Bird. `invite-household-member` (v0.60.0, deployed by hand, README
  there) uses the project's own secret key, which Supabase gives every
  function; it never reaches the browser. `delete-account` (v0.79.0, deployed
  by hand, README there) uses it too, and emails the owner through Bird.
- Nightly backups (after v0.72.0, `docs/proposals/nightly-backups.md`): the
  `nightly-backup` Edge Function (deployed by hand, README there), started
  by the database's timer, saves every household to a private Cloudflare
  R2 bucket, encrypted before it leaves Supabase. Only the owner has the
  private key that opens the files: never ask for it, print it or store
  it. On in production since 2026-12-25. They don't replace the backups
  before a merge (Development process). A deleted budget's copies are
  deleted as their 30-day bucket lock ends, all within 31 days (v0.79.0), only
  from the list the database keeps (`private.deleted_households`). When the owner asks how to check or
  restore a backup, give the full steps from `docs/backups.md` in chat.

## Architecture: keep MVC

- `src/models/` — types, pure calculation functions, Supabase data access.
  No React here. All budget math lives in ONE module (`src/models/budgetMath.ts`)
  and is unit-tested; pages never recompute it.
- `src/controllers/` — React hooks that load data, handle user actions, call models.
- `src/views/` — React components. Display only; no money math.
- `src/styles/` — plain CSS, one file per area (v0.46.3), imported in order
  by `index.css`: tokens, base, layout, controls, sheets, then each page. A
  new rule goes in its area's file (desktop rules near the end of it), and
  a selector appears once per file. Colours are variables named for their
  role, typed in only in `01-tokens.css` (v0.46.4; `npm run lint` runs
  Stylelint and ESLint to enforce it, SVG parts included).

Reuse the existing styles (`src/styles/`), icons, manifest and page names
(Budget, Accounts, Manage; Activity merged into Accounts in v0.29.0;
Settings renamed Manage in v0.46.0) from
v0.0.1 where they still fit.

## Money

- Store money as integer cents (`bigint` in Postgres, `number` of cents in TS).
- Signed amounts: inflow positive, outflow negative.
- Account balance = opening balance + sum of non-voided transaction amounts.
  Never store a current balance.

## Envelope math (decided — do not change without asking)

Per envelope, per month M:

```
Remaining(M) = Assigned(M) + Released from Saved(M) − Spent(M)   (never < 0)
Saved(M+1)   = Saved(M) − Released(M) + Remaining(M)              (accumulates every month)
Envelope money = Saved + Remaining
```

- Released from Saved may be below $0.00 (decided in v0.73.0,
  `docs/proposals/move-to-saved.md`): money moved from Remaining into the
  envelope's own Saved without waiting for the month to end, in this month
  or a later one, at most Remaining (`savableFrom` in `budgetMath.ts`),
  never for a card's payment envelope. Envelope money, Available to Assign
  and every later month stay the same. One net figure a month.
- Saved is a reserve. It is only spendable after the user releases it into
  Remaining through a prompt.
- Planned is user input only; it affects no other number. Since v0.55.0 a
  month may have an Expected income (`month_plans`, display only like
  Planned): `Left to plan = Expected income − Σ Planned` (card payment
  envelopes left out, no carry-over), and raising a Planned may use at most
  what is left (`plannedRaiseAllowed` in `budgetMath.ts`); lowering the
  income, CSV import and two people at once may leave it Over
  planned, shown on the plan strip under Available to Assign. Every Planned
  counts in full, even one paid from Saved. No Expected income = no limit.
- A month with every Planned at $0.00 has no plan (`monthHasPlan`; Planned is
  stored per envelope and month, there is no separate plan record). Planning
  one takes three steps in an overlay (decided in v0.74.0,
  `docs/proposals/monthly-planning.md`, `src/models/monthPlanning.ts`,
  `PlanMonthOverlay`; no budget math): Expected income (typed or one tap on
  last month's Expected income, last month's income or an average), which
  envelopes, then an amount for each. Beside each amount: last month's
  Spent, a 3-month average, how much of either came from Saved, and what an
  goal needs that month (`planningFigures` in `budgetMath.ts`,
  display only). Averages use the last three months that are over and name
  them ("Sep–Nov"). Filling from spending or the average leaves the part
  from Saved out: Planned is this month's new money. Nothing is saved until
  Save plan (off while over the Expected income; money may be left to
  plan), except an envelope added on the way. The steps open by themselves
  for this month or later once an earlier month had a plan; closed (Not now,
  ×, Escape), not again for that month on that device. A "No plan for
  ⟨month⟩ yet" card then offers Plan ⟨month⟩ or a plan CSV (a row "Income"
  with no group sets the Expected income). Both are decided when the month
  opens, so typing a Planned does not make the page jump. A saved plan is
  changed on the Budget page, never in the steps. An unsaved draft is kept
  in localStorage until Save plan or Sign out.

Available to Assign (equivalent to non-card budget balances − all envelope money
− inflows to review + outflows to review, but valid for any month):

```
Available to Assign(M) = opening balances of budget accounts (cards excluded)
                       + income through end of M      (inflows marked Income only)
                       − all Assigned through M
Over Assigned = max(0, −Available to Assign)
```

Transactions to review (decided in v0.11.0 for inflows, v0.14.0 for outflows):
an Uncategorized transaction counts toward nothing until it is decided. An
inflow counts only once it is marked Income (`transactions.is_income`; never in
an envelope, never a transfer, always positive) or given an envelope (a refund,
which only adds to that envelope). An outflow counts only once it is given an
envelope (the envelope pays; Available to Assign does not change) or made a
transfer; a card purchase also once it is put on card debt (below). So giving a transaction an envelope never moves Available to Assign;
only income, assigning, and covering a shortfall from Available to Assign do.
The Budget page shows this month's income and how many transactions wait for
review (money in and out); Accounts lists them ("To review", "Mark as Income")
in All accounts and, for its own, in each open account.
Income rules (`income_rules`, `src/models/incomeRules.ts`) mark inflows whose
description contains a rule's text (case- and space-insensitive; optionally one
account) as Income: at import (the preview sets `isIncome` per row) and, on
request, over inflows to review. They never change anything else.

Releasing Saved does not change Available to Assign (money stays in the envelope).

### Credit cards (decided in v0.8.0, card credits in v0.14.0)

Each credit card account C has one payment envelope P (`categories.card_account_id`,
created by a database trigger in the "Credit card payments" group). P follows the
envelope formulas above, with the card's settled activity as its Spent:

```
Spent_P(M)   = Σ amounts in M of card purchases in an envelope and card transfers
Owed         = −card balance
Uncovered    = max(0, Owed − (Saved_P + Remaining_P))   (display only, like Planned)
```

- Extra paid (decided in v0.33.6, rule revised in v0.42.3, `cardExtraPaid`
  in `budgetMath.ts`, display only): what came into the card in a month
  (payments, refunds, card credits) beyond what went out (purchases, cash
  advances), so what paid down the debt; never below $0.00, nothing
  carried between months. Shown on a card's info pane (this month, in
  place of Opening balance) and in P's sheet (month, and year to date as
  the sum of its months). It changes no other number.
- Card purchase in an envelope: money moves from that envelope into P. Transfer out
  of the card (cash advance): into P. A card purchase still to review touches
  neither P nor Available to Assign (it only raises Owed).
- Card purchase put on card debt (decided in v0.61.0,
  `transactions.on_card_debt`): a card purchase in no envelope that the
  household chose to carry as debt (an emergency no envelope can cover). It
  is decided, so not to review, and otherwise behaves exactly like a card
  purchase to review: it only raises Owed (and so Uncovered), and is paid
  off by assigning to P. Only on a card outflow with no envelope; made a
  transfer, Income or an inflow, it is cleared (database trigger). What it
  was for is kept with a tag and the memo, which reports will use
  (`docs/proposals/reports.md`). Set with the "Put on card debt" switch in
  the transaction form, which hides Envelope; when the cover prompt cannot
  cover a card purchase it points there.
- Card inflow marked Transfer (a payment): out of P. If P would go negative, the
  cover prompt runs (release P's Saved, move, assign).
- Any other card inflow is a **card credit** (refund, cashback, statement credit):
  it only lowers Owed. Never in an envelope, never Income, never to review, never
  prompts, and it leaves P alone (money P holds for a refunded purchase then
  covers the rest of the debt). Enforced by the allocation trigger and the stores.
- Available to Assign leaves out card opening balances. Identity:
  `Available to Assign + non-card inflows to review − non-card outflows to review =
non-card budget balances − all envelope money (P included)`.
- Transactions are never categorized to P; P cannot be deleted while its card is open;
  an open card's P always shows on the Budget page; P is named after its card and
  renamed only with it, and stays in its group (database triggers). Card purchases filling P do not
  count in the month's Spent total.
- Only money taken out can need covering: spending in an envelope, a card
  payment from P, or a change that takes back money already used (Rules,
  v0.72.0; for P, deleting or changing a purchase already paid off). Adding a
  refund or card credit never prompts.

## Rules

- No envelope may go negative. When categorizing a transaction would push
  Remaining below 0, prompt to cover the shortfall, the same for new and
  edited transactions (order decided in v0.42.0, edits too since v0.71.0).
  Since v0.78.0 (`docs/proposals/cover-from-several.md`) it can be covered
  from as many places as it takes: each line is a place and an amount, and
  another line follows until the whole shortfall is covered, never less and
  never more. The places:
  1. the same envelope in a later month ("Gifts in December"): what that
     month released from Saved and still has unspent goes back (below; it
     uses no other money),
  2. Available to Assign,
  3. this envelope's own Saved,
  4. another envelope (never a card's payment envelope, v0.68.3: that would
     only add card debt).

  It opens filled in (`suggestedLines` in `src/models/coverPlan.ts`, where
  the whole prompt is planned and unit-tested): Available to Assign when it
  covers everything and no later month can give money back (this leaves
  Saved alone); otherwise Saved, then the later month, then the first place
  that covers all the rest, Available to Assign before envelopes. When no
  single place does, the user chooses. Every line can be changed.
  A card payment always uses its payment envelope's own Saved first,
  since it was set aside to pay the card and a card's row shows it only
  inside Available to pay: when that Saved covers it, it is released
  without a prompt (decided in v0.64.0, `quietRelease`); when it covers only
  part, the prompt covers the rest, Available to Assign first.

- The same prompt runs when changing or deleting one transaction takes back
  money it gave an envelope (decided in v0.72.0, `takenBackShortfalls` in
  `budgetMath.ts`): a refund deleted, lowered, redated, moved to another
  envelope, or made Income or Uncategorized, or a card purchase already paid
  off (its card's payment envelope loses the money). It asks only for what
  leaves the envelope further below $0.00 than before, in that month or a
  later one. Deleting Income never prompts (it shows as Over Assigned).
- No later month's Saved may go negative either (v0.40.1): a change in a past
  month (spending, moving, taking back) may use only what that month leaves
  over beyond what later months already released (`givable` /
  `laterReserve` in `budgetMath.ts`); the cover prompt covers the rest.
  What later months released and still hold unspent (as when a transaction
  moves to an earlier month) can go back instead, all of the shortfall
  (v0.41.0) or part of it (v0.78.0): `laterGives` and `releaseCutsFor`. They
  release that much less, so their Saved stays at $0.00 and their Remaining
  drops by the same. The prompt never says "undo" or "release" for it.
- Assigning is blocked when Available to Assign is insufficient.
- First-time setup (decided in v0.70.0, `docs/proposals/onboarding.md`,
  `src/models/setup.ts`; no budget math): `create_household` makes every
  new budget with groups Monthly (Rent/Mortgage, Utilities, Phone) and
  Frequent (Groceries, Gas, General), all at $0.00 (`STARTER_ENVELOPES`
  for the memory store), and `households.setup_step` 'setup'; older
  budgets get no envelopes and are 'done'. Right after the budget is
  named, a one-time setup overlay (`SetupOverlay`, `useSetup`) walks
  through this month's Expected income, the envelopes (add, rename,
  delete, arrows to reorder, on into the next group at a group's end),
  Planned until Left to plan is exactly $0.00, then accounts (any kind,
  at least one; one added by mistake can be removed there, the only time
  an account is deleted, `remove_setup_account`). Planning comes before accounts on purpose: make a plan
  before dealing with real money. Changes save as made; Back bottom left,
  Next (Finish on the last) bottom right, never with the step empty;
  Escape does nothing; only the first screen has Cancel setup ('done',
  the Budget page as any month starts), for anyone who
  would rather set up alone. Finish sets 'assign', as a copied budget starts
  (v0.77.0): in today's month a
  notice above the envelopes asks to assign until Available to Assign is
  $0.00, and goes ('done') once it is or when dismissed. Kept in the
  database, so it never shows again on any device; not in Backup.
- Each month's Budget page shows only envelopes in use that month (a stored
  month record, spending that month, or money in Saved/Remaining; never-used
  envelopes always show). Others sit behind a "show unused" toggle. Money is
  never hidden. Rule lives in `envelopeInUse` in `budgetMath.ts`.
- Imported transactions arrive Uncategorized (to review), except card credits,
  and reconciled (decided in v0.73.1, `reconciledByImport` in
  `statements.ts`): new rows and matched ones, since the bank lists them.
  One dated on or before the account's latest statement keeps the mark it
  had (a matched one goes by its own date), so that statement still matches.
- A new bank row matching a transaction typed into the same account (same
  amount, within 10 days, `findImportMatches` in `transactionImport.ts`) is
  matched instead of added: the typed transaction takes the row's import key
  (reconciled) and keeps everything entered. The preview lists matches with a
  Match checkbox (deselected = import as new).
- The Budget page is for envelopes (layout decided in v0.16.0, revised in
  v0.24.0, `docs/mockups/budget-screen.html`): no page title or summary
  totals; the month picker sits in a purple band that scrolls away;
  Available to Assign is a sticky banner pinned to the top, hidden when it is
  exactly $0.00 (mockups show it only to show its look). Since v0.30.0 it is
  styled like the Credit card debt strip (same type sizes) on solid green, or
  solid red "Over Assigned" with the positive amount when over; no purple
  behind it and no income line. Tapping it opens a dialog that adds an amount
  to an envelope's Assigned (or, when over, takes it back to Available to
  Assign; `AssignFromAvailable`);
  groups are full-width bars whose name is a button that collapses the group
  (chevron; open, the bar shows no numbers; collapsed, it shows "N envelopes"
  and the group's total left, `groupLeft` in `budgetMath.ts`) and a + button
  (which also opens a collapsed group). The group of card payment envelopes
  (v0.42.2, `src/models/groupOrder.ts`, found by its envelopes, not its
  name) is always first, pinned in Manage (never dragged), and holds only
  those envelopes (no +, never offered by "Move to…"); its bar is blue with
  a card icon, framed apart on a phone, and on a desktop it is its own box
  above the envelope table (Card, Available to pay, Remaining debt).
  Collapsed groups are remembered per
  device, user and budget in localStorage (`src/models/collapsedGroups.ts`, by group
  id; never in Supabase); envelopes are added
  with each group's + button; groups are added, renamed, reordered and deleted
  in Manage → Envelopes (drag handles; tapping a group opens its sheet, where its
  envelopes are reordered, renamed and moved to another group with "Move
  to…"). Renaming and moving go through `src/controllers/envelopeEdits.ts`.
- Envelope rows run edge to edge. Line 1: the envelope icon (`EnvelopeIcon`,
  decorative; a purple outline of an envelope since v0.66.2),
  name, its due day ("Due 15th", v0.57.0) and what is left
  on the right (muted at $0.00; no visible caption, screen readers hear
  "remaining"). Line 2: Saved, Planned and Spent cells (Saved first,
  decided in v0.64.1 in place of a sparkly pill by the name: solid purple
  with a small gold star once above $0.00, outlined and quiet at $0.00,
  `SavedCell`; a desktop row has a Saved column first, purple figures)
  (decided in v0.40.0:
  phone rows show no Assigned, which is set from the Available to Assign
  banner or the sheet; a desktop row keeps a typed Assigned column) (Spent with a minus, "−$45.20", as everywhere Spent shows; "Compact
  rows" in the page menu, phone only, hides line 2 and below, remembered per
  device and user in localStorage, `src/models/layoutPrefs.ts`; it shows
  Saved as a small purple "★ $X saved" under what is left instead, and
  nothing at $0.00, `SavedLine`). Planned is edited in place (tap; blur or Enter saves,
  Escape cancels; amounts rounded to the cent by `roundMoney`; never
  negative). Assigned (decided in v0.30.0): on a phone, in the
  sheet, tapping opens a number pad along the bottom (digits, decimal
  point, delete, −, + and Assign; `PadAmount` in `src/views/AssignPad.tsx`).
  Digits first set a new total; + or − builds an equation on the current
  amount, shown in the Assigned field as typed; Assign commits (minus returns
  money to Available to Assign). On a desktop it is typed in place and takes
  the same equations ("+50.00"). Every amount field fills in cents first
  (decided in v0.35.0: 1, 2, 3 shows "1.23"; a typed period or a paste keeps
  the text as typed; `editEntry` in `src/models/amountEntry.ts`). `evaluateAmount` in
  `src/models/amountEquation.ts`; never negative. Raising Assigned is blocked beyond Available to Assign, and
  lowering it below what is spent is blocked. Spent turns orange (no extra
  word, only "Spent"; screen readers hear "over Planned") when above Planned (`overPlan`, a
  hint only: not overspending).
  Refunded (only when above $0.00) and Short (if overspent) sit on a line
  below. Tapping what is left (decided in v0.31.0) opens "Move money": an
  amount goes to this envelope's own Saved (v0.73.0; Assigned stays), or to
  another envelope's Assigned or back to Available to Assign, lowering this
  envelope's Assigned; at most Remaining
  (`movableFrom`; refunds, v0.38.0, and money released from Saved, v0.40.0,
  can be passed on even below $0.00 Assigned), only in
  this month and later (`canMoveIn`), never from a card's payment envelope
  (`MoveFromEnvelope`). Tapping line 1 opens the envelope sheet (`EnvelopeSheet`, a bottom
  sheet; on a phone every sheet hangs from the top, sized to what the
  on-screen keyboard leaves, v0.67.1, scrolling the field typed in into
  sight and never sideways or the page behind it, v0.69.1): group (a picker that moves the envelope to another group) and
  name (renamed with its pencil button), Remaining this month with "Money flow this month" (v0.40.0: Assigned &
  moved, Released from Saved (or Moved to Saved), Refunded when above $0.00, Spent, then
  Remaining, each signed; "Assigned & moved" because moves are stored in
  Assigned), the plan
  line (under/on/over Planned), Planned and Assigned fields (same rules as the
  cells), Spent, the purple Saved panel with "Move some into Saved…"
  (v0.73.0) and "Move some into Remaining…" (Release from Saved), this month's transactions in the envelope (tapping
  one opens the transaction edit dialog over the sheet), and Delete
  envelope. Spent shown = max(0, net spent); Refunded =
  refunds beyond the month's spending (`outflow` / `refunded` in
  `EnvelopeMonth`; math unchanged). A card's payment envelope shows Available
  to pay (Saved + Remaining) once, as its amount on the right, and Remaining
  debt (Uncovered), no Saved cell;
  its sheet shows Available to pay, what is owed, an Assign form (negative to
  take back) and the Saved panel, and no Delete.
- Pay card (decided in v0.64.0, `src/models/payCard.ts`): in the current
  month, on an open card that owes something and whose payment envelope
  holds money, a "Pay card" button on the row (and in its sheet; the
  Available to pay amount too) opens the transaction form filled in, never
  saved: a Transfer of all of Available to pay, dated today, from the
  account that last paid the card, with that payment's payee (else the
  first open budget checking account and "Payment to ⟨card⟩"), to the
  card. The user saves it; the part in Saved is released without a prompt.
- Desktop layout (decided in v0.26.0, `docs/proposals/desktop-layout.md`):
  from 1000px wide, signed in, a collapsible left sidebar replaces the header
  and bottom bar (listing every open account with its balance under
  Accounts, tracking accounts apart after a gap; `sidebarAccounts`,
  v0.35.1), content is capped at 1600px, and lists get a collapsible
  right panel instead of sheets (sidebars remembered per device and user in
  localStorage, `src/models/layoutPrefs.ts`). Budget: one-line envelope rows
  under a band with the month; Available to Assign heads the envelopes'
  column under the Credit card debt strip, as wide as the tables and
  pinned under the band, and the plan strip heads the panel's column
  (v0.67.1); the panel shows the
  month summary, the chosen envelope, or a transaction being edited.
  Accounts with an account (or All accounts) open edits transactions, the
  account, its CSV import and, in an open account, the selected-rows bar's
  dialogs (Envelope, Payee, Change date, Move, Merge and Delete, v0.68.1)
  in the panel (the info pane stays above the list), and the list adds accounts in the panel. Transactions are added
  from the panel too (v0.38.1): "Add transaction" heads it on Budget and
  Accounts (a round + on the collapsed rail) and opens the form in the
  panel, starting in the open account; never in the list or the left
  sidebar. In an open account Import CSV and Reconcile sit under it
  (v0.71.1; on a phone they stay in the info pane). Manage keeps its list on the left and opens an option beside it.
  Below 1000px nothing changes.
- Page menu (decided in v0.36.0, phone only, `src/views/PageMenu.tsx`):
  the header's top right holds a three-bar menu button instead of the
  version (Manage → About shows it). Its options follow the page; an
  option that is on shows a green tick, and tapping one turns it on or off.
  Budget: Compact rows, Collapse/Expand all groups, Go to this month (in
  another month), Edit groups (`#manage/groups`). Accounts list: Add
  account. An account or All accounts open: Collapse/Expand all dates,
  Collapse info pane (only the balance, or Balance Today, stays; a card
  keeps only its name line, with what it owes today, v0.66.1;
  remembered per device and user, `layoutPrefs.ts`), and sorts: Date,
  Name, Amount, Envelope, Income/expense, Ascending or Descending. Manage: Sign out. A desktop keeps its own controls.
- Manage (decided in v0.46.0, named Settings before, list redesigned in
  v0.52.0, `src/views/pages/ManagePage.tsx`): no visible title or
  introduction; a greeting ("Hi, ⟨display name⟩", else the email) heads a
  list of options, each opening its own page (`#manage/<option>`,
  `manageSection` in `src/models/routes.ts`; old `#settings…` links are
  rewritten, `#manage/password` and `#manage/email` open Account Info).
  The list is in groups: Settings (Appearance; Install on Phone, v0.68.5,
  the browser's Install offer or the phone's home screen steps,
  `installHelp` in `src/models/installHelp.ts`, also offered once per
  device by an overlay once the budget is set up (setup finished or
  cancelled), v0.70.0,
  `installOffer` in `src/models/installOffer.ts`; Account Info, one page with
  Display name, Change email and Change password; Sign Out), Budget
  (Budgets, whose line is the open one's name, v0.77.0; Envelopes, Import
  Envelope Plan, Backup, Restore from Backup), Transactions (Payees, Tags, Income Rules)
  and Information (About EnoughMoney, a short page; Getting Started,
  v0.70.0, the setup steps with screenshots, linking to the full guide
  on the landing site, `landing/getting-started.html`, which explains the
  whole app and must be kept in step with it, v0.76.0;
  Give Feedback;
  Version, not a link). Change password and Change email (v0.51.0) both
  check the current password first, an email another account uses is
  refused by Supabase Auth, and the email changes only once the links sent
  to both addresses are opened. The display name (v0.52.0) is kept in
  Supabase Auth's user metadata (`display_name`, at most 50 characters,
  `cleanDisplayName` in `src/models/signInDetails.ts`), never in the
  household or Backup. Each row shows its name and one short
  line saying what it does, no counts. No Import transactions: bank CSVs
  are imported from each account. A phone opens each option in a bottom
  sheet over the list (Close, Escape or Back close it); a desktop keeps
  the list on the left and opens the option beside it (Envelopes when none
  is chosen).
- Give Feedback (decided in v0.47.0, `src/views/Feedback.tsx`): a plain
  "Give Feedback" link ends every page (Budget, Accounts, Manage) and
  Manage lists it; both open `#manage/feedback`, a message box whose text
  alone (at most 5,000 characters, no app data) is emailed to the owner
  through the `send-feedback` Edge Function and Bird, Reply-To the user.
- Action notice (decided in v0.65.0, `src/models/notices.ts`,
  `Notice.tsx`, display only): after an action succeeds its controller
  calls `budget.notify` with a few words ("−$45.20 from Groceries"); a dark
  pill shows them at the top over everything (a popover, so above open
  dialogs) for 2.5 seconds, or 4 when rows under it, like the
  Budget page's, show each envelope it touched by name and what it has left
  (v0.72.1, `envelopesLeft`). Never for typing in place, drag reordering,
  collapsing, sorting or searching; errors stay inline. A new action
  that saves something adds its notice, with `envelopesLeft` if it moves
  envelope money.
- Debt is shown negative everywhere (decided in v0.42.3, `asDebt` in
  `src/models/money.ts`): card balances, Total Owed, the Credit card debt
  strip, Owed and Remaining debt on a card's payment envelope, "Card
  debt" on All accounts and the desktop "Card debt not covered" list. Only
  the card form takes the amount owed as positive.
- Credit card debt (what the cards owe today, `cardDebt` in
  `src/models/accounts.ts`, display only) shows on every page while above
  $0.00: under the month band on Budget, at the top of Accounts and of
  the Manage list (not its option pages). Its background is one of 30 reds picked once per
  page load (`src/models/cardDebtShades.ts`), with readable text on each.
- Transactions are added with the floating round + button (bottom right of
  Budget and Accounts; not Manage; on a desktop, the panel's Add
  transaction instead), which opens the transaction form in a
  modal `<dialog>` (`TransactionDialog`), starting in the open account; its
  Account picker offers every open account (v0.37.2).
- Accounts (Accounts and Activity merged in v0.29.0; the Activity layout
  was decided in v0.21.0, `docs/mockups/activity-screen.html`). Three tabs:
  Budget, Accounts, Manage. What is open is in the URL (`#accounts`,
  `#accounts/all`, `#accounts/<id>`, each with `/YYYY-MM`; old `#activity`
  links open All accounts), so Back closes it; the month is shared with
  Budget. No Accounts view has a month band (v0.62.0): the month picker
  sits in the info box or pane, between today's balances and the month's
  figures (`PaneMonth` in `src/views/AccountView.tsx`; since v0.66.1 it
  heads an indented white box with rounded corners holding them, arrows
  beside the month), and changes only those figures, never a list. The list (Add account, a sheet, is in the
  page menu): an info box with All accounts' figures (below), "All
  accounts", then Checking, Credit cards and
  Tracking groups (`groupAccounts`), each row a link with name and balance;
  closed accounts behind "Show closed accounts". Opening one replaces the
  list with an "← Accounts" link (styled as Manage's, outside the pane,
  v0.51.2) and an info pane that scrolls away with the page except today's
  balances, which stay pinned to the top (v0.62.1; name, pencil; figures in Title Case,
  from `accountFigures` in `src/models/activity.ts`, display only. Today:
  Opening Balance (first, and all on one line when they fit, v0.71.1),
  Reconciled (named Current Balance, as the bank does, on a checking
  account or card; v0.42.1), Available Balance on a checking account
  (v0.42.0) or Current Balance on a tracking account (v0.42.1).
  Then the month picker and the month: Month Start, Money
  In, Money Out, and on a card Total Owed (its balance at the end of the
  month, negative) and Extra Paid. Money In and Money Out count every
  inflow and outflow of the month, transfers and card payments too
  (v0.42.3); Import CSV), its To review list, and every transaction of the
  account in any month under month dividers (day nets leave transfers out).
  All accounts (the old Activity page; every month since v0.62.0, the
  same list for every budget account, `allAccountsHistory`): a pane with
  Balance Today and Reconciled (or Cash and Card Debt with a card), the
  month picker and the month's Money In and Money Out (transfers left
  out), To review, rows with the account line. Both lists show 100 rows at a time
  ("Show N more (M left)", `firstRows`; everything is already loaded, no
  paging in Supabase). Day headings newest first, with the day's net; tapping
  one folds its day (v0.36.0; not remembered). Both lists (All accounts
  since v0.62.0) have a search field and sort menu under the info pane,
  pinned under today's balances with the selected-rows bar under it (decided
  in v0.33.0, the rest of the pane no longer pinned since v0.62.1,
  `src/models/transactionSearch.ts`, display only): typing
  matches payee, memo or an amount; its drop-down offers envelopes (as
  `EnvelopePicker`) and kinds (Uncategorized, Income, Transfer, Card
  credit, Not reconciled); a choice becomes a chip, and rows must match
  every chip (one envelope or kind, plus Not reconciled; a split counts
  only the chosen envelope's part). Searching hides To review.
  Sorts (v0.36.0, in the page menu on a phone): Date (headings kept), Name,
  Amount, Envelope, Income/expense (one list, each row dated), each
  ascending or descending. Reset when another account (or All accounts)
  opens, kept when the month changes (so are selected rows). Selected rows a
  search hides are not counted or marked. Each row: a checkbox, a bank
  icon (grey = not reconciled,
  green = reconciled), payee (over the account on All accounts), envelope,
  signed amount (outflows red, inflows green, always bold; the payee is bold
  only while to review). Selected rows are highlighted; a bar under the pane
  shows their count and total with Mark reconciled / Mark unreconciled
  (two rows since v0.62.2: count, total and ×, a faint line and space
  apart from Delete since v0.68.2, then centred tools, a small
  icon over one word, on one line, those that don't fit under More)
  (decided in v0.27.0: `transactions.reconciled` is only a mark: no
  lock on edits, no budget math). It has two states on purpose (decided
  2026-12-10): reconciled, meaning on a bank statement, or not, meaning
  not on one yet or still pending. There is no separate "cleared" state
  as other budgeting apps have; a CSV import (v0.73.1) and Finish in the
  Reconcile sheet set the mark. Statement reconciliation (decided in
  v0.66.0, `src/models/statements.ts`, display only, no budget math):
  an open account's Reconcile button opens one sheet with the
  statement's end date and ending balance (a card's as owed), its rows not
  reconciled yet up to that date to select, and the difference; Finish only
  at exactly $0.00 (never an adjustment transaction) marks them and saves
  an `account_statements` row; each statement ends after the account's
  latest one, and only the latest can be undone (rows stay reconciled).
  While it doesn't match, the sheet suggests rows to select or unreconcile
  that close the difference exactly (v0.68.0, `statementHints`).
  The info pane shows the latest: matched, or no longer matching once an
  edit broke it (kept, never dropped). Nothing is locked: changing the
  date, amount, account or mark of a row a statement covers, deleting it,
  Mark unreconciled and import matching ask first; batch dialogs say so.
  The transaction
  form sets it too (v0.53.0): a small Reconciled switch, off for a new
  transaction (for a transfer, this side only). In an open account the
  bar also has Change date, Move and Delete (decided in v0.54.0,
  `src/models/batchEdits.ts`): only basic transactions (no transfer or
  split; Move only typed-in ones, to an open account of the same kind;
  never dated before the account opened). Envelope and Payee (decided in
  v0.67.0; never on All accounts, which stays as it is): Envelope puts
  each row's whole amount in one envelope, never for a transfer, split,
  card credit, Income or card debt row (giving one would change what it
  is), and not on a tracking account; Payee sets one name on any row (a
  transfer's own side only, a split as a whole). Selected rows an action
  leaves out are listed, each with a sentence saying why ("Can’t include
  this transfer because …", `batchExclusion`), and "Deselect these N
  rows", never skipped quietly; a batch never prompts to cover, and is refused while it would
  leave an envelope or Available to Assign further short in any month
  (`batchShortfalls` in `budgetMath.ts`), offering to deselect the rows
  causing it. Delete takes imported rows too. A deleted imported
  transaction, alone or in a batch, is voided and keeps its import key
  (decided in v0.72.0), so the next import never brings it back; a typed one
  is removed. Merge (decided in v0.63.0, `src/models/transactionMerge.ts`,
  from two selected rows) makes duplicates one: same account, exactly the
  same amount, at most one transfer, and rows given an envelope, Income or
  card debt must agree. A transfer, else an imported row, else a typed one
  is kept (latest date, then smallest id) and takes what the others were
  given, a typed row's payee and memo, every tag and the reconciled mark;
  the others are voided (never deleted), keeping their import keys so the
  bank rows never come back. Refused like a batch when it would leave
  something short. A transfer shows
  once, from its money-out side ("From → To", signed and coloured by its
  side in the open account, or on All accounts by the side shown). A split
  shows a "Split (N)" pill and its parts, open until closed (not
  remembered). Tapping the payee opens the same dialog to edit, with Delete
  (Delete transfer for a transfer) at the bottom. Rows have no Edit/Delete
  links. Transactions to review show "Uncategorized" on an amber label.
- Envelopes are chosen by typing (decided in v0.30.0): every envelope
  choice (transaction form, split lines, cover prompt, Assign dialog) is
  `EnvelopePicker`, a text field whose matches drop down with each
  envelope's "has $X"; tap one or type the full name (`matchOptions` /
  `exactOption` in `src/models/envelopeSearch.ts`).
- Categories are applied through `transaction_allocations` (one row for a normal
  transaction, several for a split). Allocations must sum to the transaction amount,
  each has the transaction's sign (no mixed refund lines) and an envelope appears
  once. Any outflow (card purchases too) or non-card inflow can be split; a split
  that overdraws several envelopes prompts to cover them one at a time, saving
  only after the last.
- Accounts are closed (soft delete), never deleted with their transactions. An
  open account's pencil opens its edit form (a modal sheet on a phone, the
  panel on a desktop) with Close account at the bottom, which returns to the
  list; rows have no Edit/Close links. A closed account opens read only.
- An account's opening balance is its balance on the opening date, before any
  of its transactions, so the opening date can be edited only up to the date
  of its first transaction.
- Only open accounts can be edited (closing requires a $0.00 balance).
- Tracking accounts (decided in v0.34.0): chosen as "Tracking" when adding,
  stored as a checking-type account with `on_budget = false`. They stand
  alone: never in Available to Assign, the to-review counts, All accounts or
  card debt; their transactions have no envelope, are never Income and never
  transfers (enforced by the allocation check, the memory store and the
  form; income rules and `mark_income` skip them). Otherwise they work like
  any account: balance, figures, CSV import, search (only "Not reconciled"),
  reconciling. The form shows Notes (the memo) and no Envelope. A loan is a
  negative balance.
- Account type (`checking` or `credit_card`) and `on_budget` are chosen when
  adding and cannot change (a database trigger keeps them). A credit card is a budget account with a normally negative balance
  (owed); the form takes the amount owed as positive and stores it negated
  (`src/models/accounts.ts`). Its payment envelope is described under
  "Credit cards" above; a card payment is a transfer from the paying account.
- Transfers are linked pairs: two transactions sharing `transfer_id`, in different
  accounts, cancelling out (checked at commit). Both are `is_transfer`; there are
  no one-sided transfers. One entry saves both (`save_transfer`), linking the other
  account's matching bank row when there is one (`findTransferMatch` in
  `src/models/transfers.ts`: unlinked, uncategorized, opposite amount, within 7
  days). The form's "Other side" can pick another candidate (within 31 days) or a
  new transaction (`OtherSideChoice`); a stale choice falls back to automatic.
  Deleting or un-transferring one side deletes a typed-in other side and
  keeps an imported one as an Uncategorized row.
- Backup (decided in v0.28.0, `src/models/backup.ts`): Manage → Backup exports the
  whole household to one JSON file (every column that matters, including
  reconciled, voided, import keys, source, card debt marks, transfer links, closed accounts,
  CSV mappings, income rules, tags, goals, payees, Expected income, envelope due days and bank statements); Restore from Backup makes a
  new budget from such a file (v0.77.0; only into an empty one before),
  all or nothing, with fresh ids, and never changes another budget. When a column or table is added,
  add it to `export_backup`, `restore_backup`, the `Backup` types and
  `validateBackup` (bump the format version if old files need converting), and say
  in `copySetup` (`src/models/budgetCopy.ts`) whether a copied budget keeps it.
- Several budgets (decided in v0.77.0, `docs/proposals/multiple-budgets.md`,
  `src/models/household.ts`, `budgetCopy.ts`, `currentBudget.ts`; no budget
  math: no number in one depends on another). A budget is a household: the
  app always says "budget", code and database keep `household`. Everything a
  store reads is filtered by the open household's id, since Row Level
  Security shows a person the rows of all their budgets; a new table read in
  `load` needs that filter too. Manage → Budgets (`BudgetsPage`; Household
  before) lists them, at most 20 a person, to open one; the open one is
  remembered per device and user in localStorage, else the newest opens. With
  two or more its name shows under "EnoughMoney" on a phone. New budget
  starts from scratch (setup follows), as a copy, or from a backup file, and
  can add the open budget's people at once (`create_budget`). A copy keeps
  open accounts, each opening with its balance the morning of "Starts on",
  envelopes, due dates, goals, tags, payees and income rules, never
  transactions or month records: all its bank money, what was set aside for
  a card too, is Available to Assign. Only the owner deletes a budget, by
  typing its name (`delete_budget`); there is no undo.
- Tags (decided in v0.39.0, `src/models/tags.ts`): the household's own
  labels (`tags`: a name, 1–30 characters, unique ignoring case, and one of
  nine colours) on whole transactions (`transaction_tags`, at most 20 each;
  a split shares them). Only labels for showing and searching: they change
  no budget math. Each side of a transfer keeps its own tags (`planTransfer`
  never copies them to the other side). Made in Manage → Tags (rename,
  recolour, delete; deleting takes it off its transactions) or by typing in
  the transaction form (`TagPicker`, "Add tag “…”"); shown as pills on
  Accounts rows and in the envelope sheet; searched as chips (any number,
  all must match) and by typed words; added to or taken off selected rows
  with the bar's Tags (`tag_transactions`). Saving with tags left out
  keeps them (`TransactionInput.tagIds`, `TransferSide.tagIds`).
- Envelope goals (decided in v0.44.0, `src/models/goals.ts`, math in
  `goalProgress` in `budgetMath.ts`): an amount to have in an envelope by a
  date, stored in `envelope_goals` (its own table, not per month). Display
  only, like Planned: a goal changes no other number. At most one active
  goal per envelope; never on a card's payment envelope (a trigger). The
  envelope sheet shows a ring of the envelope's money (Saved + Remaining,
  in today's month) against the goal, what is to go and the time left
  (said once: "15 days left", "3 months, 19 days left"), and a pace that
  goes a month at a time (decided in v0.68.4): this month's share is
  (goal − Saved carried in) ÷ months through the goal's month, this one
  included, fixed for the month, so assigning it never shrinks it; a note
  says what is still to assign this month ("Assign $X", "$X of $Y left to
  assign") or "On track", what the envelope gained this month counting
  (spending lowers it); "Then $X a month through ⟨month⟩" is what each
  later month needs once this month's share is in (rounded up to the
  cent). Only monthly amounts, never a pace a week or a day. Met: a
  full ring, "Goal reached" and Archive goal (kept with `archived_at`, no
  longer shown; a new goal can be set). Past its date unmet: "$X short,
  date passed", no per-period figures. Set with a date from today on.
- Goals that come back (decided in v0.75.0, `docs/proposals/monthly-goals.md`,
  still display only, still one active goal per envelope; `kind` and
  `repeat_months` in `envelope_goals`). Three ways, chosen per envelope in
  the goal form: **Set aside monthly** (left to assign = amount − Assigned),
  **Refill monthly** (amount − what was carried into Saved − Assigned; what is
  left over stays in Saved, never released by itself) and **By a date** that
  repeats every 2, 3, 4 or 6 months or every year (this month's share toward
  the first date in this month or later, − Assigned, so the whole month of a
  bill belongs to that bill and the next month starts on the next one). Only
  Assigned counts toward them, so spending, or paying the bill, never makes
  them ask again in the same month. They never end: no "Goal reached", no
  Archive. A new goal starts with the envelope's due date when that comes
  every few months or yearly. In today's month an envelope row shows "Goal:
  $X left to assign" at the bottom for any kind of goal, only while
  something is left (`goalsLeftToAssign`; hidden in Compact rows). While
  planning a month, "Fill amounts from: Goals" fills only the envelopes
  with a goal; planned ahead, Refill counts only what is in Saved now and a
  bill due before the planned month counts as paid.
- Envelope due dates (decided in v0.57.0, repeats in v0.69.0,
  `src/models/dueDates.ts`): when an envelope's bill is due (`DueRule`,
  null = none; card payment envelopes too): Monthly on a day (1–31), Every
  few months (2, 3, 4 or 6), Weekly (every week or every 2 weeks), Twice a
  month, Yearly or Once. A date only, no amount: setting money aside for
  a bill is a goal's job (one that repeats since v0.75.0; decided
  2026-12-12, `docs/proposals/due-dates.md`).
  Display only, like Planned: it changes no other number and nothing
  tracks payment. Stored in `categories` (a `due_day` alone is monthly,
  as before v0.69.0; the other kinds add `due_repeat`, `due_every`,
  `due_day2`, `due_on`, checked by `categories_due_rule`). Set in the
  envelope sheet under Planned, Assigned and Spent (`DueDateField`: a chip
  per kind, its fields, a summary line and a small calendar of the month
  on screen), shown on line 1 of the row after the name (Compact rows and
  desktop too; never on a collapsed group's bar): "Due 15th", "Due 14th,
  28th", every week only the next ("Due Fri 18th"), and in a month it is
  not due the next date, muted ("Next Jan 15"). A day past a short
  month's end falls on its last day. Amber ("soon") from 3 days before
  through a due day, only in the current month.
- Light and dark (decided in v0.48.0, `src/models/theme.ts`, display
  only): Manage → Appearance offers Match system (default), Light and
  Dark, kept per device and user in localStorage (never in Supabase). Dark
  changes only the colour variables in `01-tokens.css`; a colour used as a
  fill and as text has a `-text` twin for the text. `public/theme-boot.js`
  applies the device's last choice before the first paint.
- Theme colour (decided in v0.49.0, `src/models/themeColour.ts`, display
  only): one colour in place of the brand purple, from seven ready-made ones
  or any colour (a built-in picker with a hex field), per device and user.
  Every purple-carrying variable (`PURPLE`, kept equal to `01-tokens.css`
  by `scripts/themeTokens.test.ts`) is recoloured keeping its designed
  luminance, so contrasts hold; the brand is the pick, darkened only until
  it reads (WCAG AA); red or green picks get a warning; meaning colours
  never change. A new purple-tinged variable goes in `PURPLE` too.
- Saved payees (decided in v0.45.0, `src/models/payees.ts`): the
  household's payee names (`payees`, unique ignoring case), suggested in
  the transaction form's Payee field (`PayeePicker`: names containing the
  text, starting with it first, then most used; at most 8). Transactions
  keep their payee as text (no link). A database trigger lists a payee
  when a typed transaction is saved or a transaction's payee changes;
  imported bank descriptions and transfers are never listed. Picking a
  payee fills only Payee (no envelope, direction or amount). Manage →
  Payees renames (tap the name; every transaction with the name too; a
  name in use merges the two, `rename_payee`), merges (v0.58.0,
  `merge_payees`; since v0.60.2 only by selecting two or more, then Merge…
  opens a sheet: one of their names or a new one, Merge, Cancel or ×; a
  payee already named so joins in, and every transaction with one of
  their names takes it) and deletes (off the list only). No budget math.
- Household people (decided in v0.60.0, `src/models/household.ts`):
  Manage → Budgets lists the open budget's members by email (never display
  names) and the emails invited. A budget holds at most 5 people, counting
  invites. Only the owner (who made it) invites (Send invite, through the
  `invite-household-member` Edge Function: it records the invite as the
  user, then Supabase Auth sends its Invite user email; an email that
  already has an account gets none and sees the invite when it signs
  in), cancels invites and removes members; a member may leave; the owner
  never leaves. Invites to the user show on Create household and on
  Manage → Budgets with Join and Decline. Joining adds the budget next to the
  user's own (v0.77.0; their own had to be empty and was deleted before). No data
  is ever merged, and membership changes no budget math. Backup carries
  neither members nor invites.
- Delete account (decided in v0.79.0, `docs/proposals/delete-account.md`,
  `src/models/deleteAccount.ts`; no budget math): Manage → Account Info, or
  Name your budget without one. The person types the name of each budget that
  is deleted and their password; for each shared budget they own they choose
  to give it to a member or delete it for everyone, nothing chosen
  beforehand; other people's budgets they only leave. Everything in the
  database goes at once, in one transaction (`delete_account_data`, sign-in
  included), with no undo; backup copies within 31 days. A new table or
  outside service that holds anything about a person must be covered by it.
  Supabase Auth's setting to write audit logs to the database stays off,
  since that table would outlive the person.
- A card payment the cover prompt cannot cover is never suggested as Uncategorized
  (that would hide the cash it spent): assign or add income first.

## v1 scope

Checking and credit card accounts; CSV import with preview, invalid-row report and duplicate
prevention (bank ID, else date+amount+description fingerprint); transaction
add/edit/delete; envelope groups and envelopes add/rename/reorder/move/delete;
assign transactions to envelopes, including splits; Budget page as the main screen showing what is
left plus Saved / Planned / Assigned / Refunded / Spent per envelope; month picker
kept in the URL; linked transfers (both sides in one entry) so transfers are not
spending.

Later: undoing budget and transaction actions (on hold,
`docs/proposals/undo.md`),
locking reconciled rows or closing a budget month (statement
reconciliation shipped in v0.66.0),
bulk actions on selected rows beyond reconciling, tagging, Envelope,
Payee, Change date, Move and Delete
(`docs/proposals/bulk-actions.md`). See `docs/SPEC.md` §9 for everything
not built yet.

## Supabase state

The PR #4 prototype was replaced in v0.2.0 by the migrations in
`supabase/migrations/` (applied to the dev project; file names match the
project's migration history). Tables: households, household_members, accounts,
category_groups, categories (= envelopes), category_months, transactions,
transaction_allocations, income_rules, tags, transaction_tags, envelope_goals, payees, month_plans, household_invites, account_statements. Every table has household-scoped RLS; multi-row
writes go through SQL functions (`create_household`, `create_budget`, `delete_budget`, `save_transaction`,
`adjust_category_month`, `move_between_envelopes`,
`import_envelope_plan`, `import_transactions`, `save_transfer`, `mark_income`,
`set_reconciled`, `tag_transactions`, `delete_transaction`, `delete_transactions`,
`move_transactions`, `redate_transactions`, `remove_setup_account`, `set_transactions_envelope`, `set_transactions_payee`, `merge_transactions`, `finish_statement`, `undo_statement`, `rename_payee`, `merge_payees`, `reorder_category_groups`, `reorder_categories`,
`export_backup`, `restore_backup`, `nightly_backup_export`, `delete_account_data`, `deleted_households_to_purge` and `forget_deleted_household` (service role only), and the household people functions
`invite_household_member`, `cancel_household_invite`, `household_people`,
`my_household_invites`, `accept_household_invite`,
`decline_household_invite`, `remove_household_member`, `leave_household`,
which are `security definer` to read Supabase Auth's emails). Triggers create, rename and protect
each credit card's payment envelope and reject allocations (and goals) to it;
another lists typed payees (`remember_payee`). Imported transactions carry an
`import_key` (unique per account) for duplicate prevention; each account keeps
its CSV column mapping in `import_format`. Budget math stays in
`budgetMath.ts`, not SQL. Inspect the live schema before writing a migration,
keep every schema change as a file in `supabase/migrations/`, and regenerate
`src/models/database.types.ts` afterwards.

Migrations are applied to dev with the Supabase MCP tool; the file is then
named after the version the project assigns (`list_migrations`). Test new SQL
on dev inside a `do $$ … $$` block that ends with `raise exception` so it rolls
back (use `set constraints all immediate` to fire deferred checks), and run the
security and performance advisors after every schema change. Report data
changes a migration makes to existing rows (as counts) in the PR.

Never commit or ask for the service_role key or database password. The app
uses only the project URL and publishable/anon key: `VITE_SUPABASE_URL` and
`VITE_SUPABASE_ANON_KEY`, in `.env.local` and as repository Actions variables.
UI tests build with `VITE_DATA_STORE=memory`, an in-memory store
(`src/models/memoryStore.ts`) that must enforce the same rules as the database
(`src/models/storeRules.shared.ts` tests both; add a test there for a new rule). Do not
create test users by writing to `auth.users`/`auth.identities` with SQL.

Tests never touch production. The test project's settings live in `.env.test`
(gitignored; `.env.test.example` is committed) and in repository secrets; its
service-role key is used only by `scripts/seed-test-db.ts` and never gets a
`VITE_` prefix. Anything that writes test data calls `assertTestTarget`
(`scripts/testTarget.ts`: test project or local Supabase only). The seed script
(`npm run db:seed:test`) recreates two test users and their households through
the app's tables and SQL functions; the integration tests reseed first and skip
when `.env.test` is incomplete. Apply each new migration to the test project
too, with the same version and name as production (the CLI is linked to test). When querying the owner's real data to answer a
question, read only what the question needs (prefer totals and counts).

## Private data

`private/` (gitignored) holds the owner's real bank exports and other private
files. Never commit its contents or copy them into tests, fixtures, docs or PR
text; tests use made-up rows in the same layout. Files from it that the owner
asks to use (e.g. the icon zip) are inspected first, then copied into place.

## App icons

`public/icons/`: `favicon.svg` (+ `favicon-32.png`, `favicon.ico`) for the tab,
`apple-touch-icon.png` for iOS, `icon-192.png`/`icon-512.png`/`icon.svg`
(purpose "any") and a separate `icon-maskable-512.png` (purpose "maskable") in
the manifest (`vite.config.ts`), and `icon.svg` as the header logo (transparent,
so no frame or shadow). `e2e/navigation.spec.ts` checks every icon loads under
the base path (`/app/icons/`; the landing page uses them from there too).

The logo (decided in v0.37.1) is a realistic gold coin with a calligraphic
lowercase "e" dollar sign pressed into it, its two stubs flaring into the
letter. `icon.svg` is the master; `favicon.svg` is a flat, bolder version of
the same mark so it reads at 16–32px. The PNGs and `favicon.ico` (16, 32, 48)
are rendered from these SVGs; `apple-touch-icon.png` and
`icon-maskable-512.png` sit on `#f4effa`, the maskable coin inside the
central 80% safe zone.

## Development process

Before changing code: pull latest, check the version, check open PRs and ask
before modifying code if an unrelated PR is open. Make focused changes on a
branch, bump the version (x = production-ready, y = feature, z = incremental),
run format, lint, unit, UI and (when `.env.test` is set up) integration tests,
and open a PR. In the final message report
the version, changed files, tests run, remaining limitations, and the PR link.

- Changes that leave the built app untouched (CLAUDE.md, docs, proposals)
  get no version bump and no "what's new" note.
- Code changes the household can neither see nor notice (refactors,
  modernising code, test tidy-ups; decided after v0.65.1) get no release of
  their own: commit them on their own branch, with no version bump, and
  merge that branch into the next version's branch, whose bump and note
  cover it. Released alone, one would still show the update banner (it
  appears whenever the app's files change) with nothing new behind it.
- Display-only or cosmetic changes are a patch version (z); anything that changes
  the decided math needs the owner's approval first and is a feature version (y).
- Every version bump adds its "what's new" note to `public/whats-new.json`
  (decided in v0.56.0): one plain sentence for the household, at most 140
  characters, saying what they will notice (not how it was built). Draft
  it, show it to the owner in chat and wait for their approval before
  committing it; a unit test fails while package.json's version has no
  note. The new version banner fetches the file from the new deploy and
  lists the notes of every version newer than the running one (at most 3,
  `newerNotes` in `src/models/whatsNew.ts`); the service worker never
  keeps it.
- Check visible UI changes with a Playwright screenshot (a throwaway spec,
  deleted afterwards) at phone width before opening the PR. A change to
  the on-screen keyboard, scrolling, safe areas or the installed app is
  also checked in the iOS Simulator, on the iPhone SE and 16 Pro Max only
  (`docs/testing.md` → Testing on iPhones); nothing else needs it.
- Merge only when asked: run `npm run backup` first (each production
  household as a Manage → Backup JSON file in `.backups/`, ignored by git;
  it keeps the 5 newest runs and deletes older ones; it prints only counts),
  then start the nightly backup on production by hand, so R2 has a copy from
  just before the update too, and go on only once it answers 200 with every
  household saved and no problems (decided 2026-12-25; the SQL is in
  `supabase/functions/nightly-backup/README.md` → Before a merge, and the
  owner has approved running it before every merge), wait for the PR's checks, merge with `--delete-branch`,
  pull `main`, then confirm the Cloudflare deploy succeeded and the live bundle
  shows the new version.
- Stacked PRs: before merging the lower PR, keep its branch, retarget the upper
  PR to `main`, and only then delete the lower branch (deleting it first closes
  the upper PR).

## Specs from claude.ai

Specs written in the claude.ai project "Enough Money Budget App" are handed
to you as text. Before building one, commit it to
`docs/proposals/<name>.md`. Once it's built, update `docs/SPEC.md` as usual
and note in the proposal which version shipped it. The repo is the only
living copy of specs.
