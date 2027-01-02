# EnoughMoney — specification

What the app does and how it is built, in enough detail to rebuild it. Three
sources together are the full picture; when they disagree, fix the docs:

| Source                      | Authoritative for                                  |
| --------------------------- | -------------------------------------------------- |
| `CLAUDE.md`                 | Decided envelope math, budgeting rules, process    |
| `supabase/migrations/*.sql` | The exact database: columns, constraints, SQL, RLS |
| This file                   | Everything else: structure, screens, import, look  |

Version described: 0.79.0.

## 1. Purpose

An envelope-budgeting Progressive Web App for one small household. Money in
checking accounts gets a job in envelopes; spending comes out of envelopes;
credit card spending is set aside in a payment envelope per card. Bank and card
CSV exports are imported and reviewed. Works on a phone first, installable,
hosted on Cloudflare at `https://enoughmoney.app/app/` (since v0.43.0; the
site root is a landing page, `landing/`) with Supabase as the back end. Called Budget Buddy until v0.37.0 and Enough Money until v0.58.1; until
v0.59.0 backups and the device's saved settings kept the Budget Buddy name
(see Backup in §5 and Light and dark in §8).

## 2. Project structure

```
src/models/       types, pure functions, data stores (no React)
src/controllers/  React hooks: load data, handle actions, call models
src/views/        React components (pages in src/views/pages/; the Budget
                  page's groups, rows and panel parts in src/views/budget/;
                  transaction lists, search, form and cover prompt in
                  src/views/transactions/)
src/styles/       all styling: index.css imports one file per area (tokens, base,
                  layout, controls, sheets, then each page), in order
public/icons/     app icons (see CLAUDE.md "App icons")
supabase/migrations/  every schema change, applied in order
supabase/functions/   Edge Functions (send-feedback, v0.47.0; invite-household-member, v0.60.0; nightly-backup; delete-account, v0.79.0)
docs/mockups/     static design mockups (reference only, not shipped)
videos/           tutorial video list, transcripts and captions (not shipped;
                  videos/README.md)
e2e/              Playwright UI tests (in-memory store)
e2e-db/           Playwright UI tests against the test database
integration/      integration and RLS tests against the test database
scripts/          test-database seed script and its safety guard
```

Key model modules: `budgetMath.ts` (all budget math), `money.ts` (parse and
format cents), `month.ts` (`YYYY-MM` helpers, `formatDay`), `routes.ts`,
`accounts.ts` (card opening balance sign, list groups), `activity.ts` (the
Accounts page's lists: All accounts' and an open account's history by
day, day nets, totals, info pane figures, 100 rows at a time),
`transactionSearch.ts` (searching and sorting the Accounts lists), `transfers.ts` (linked transfers and
matching), `transactionImport.ts` + `csv.ts` (bank CSV, matching typed transactions), `envelopePlan.ts` (plan
CSV), `incomeRules.ts`, `dataStore.ts` (the store interface), `supabaseStore.ts`,
`memoryStore.ts`, `store.ts` (picks one), `monthPlanning.ts` (the planning
steps' draft), `layoutPrefs.ts` (desktop
breakpoint and collapsed sidebars).

### Data stores

`DataStore` (in `dataStore.ts`) is the only way controllers read or write data.
Two implementations:

- `supabaseStore` — the real one. Loads one whole household at once
  (`load(householdId)`; without an id, the user's newest, v0.77.0). Every table
  is filtered by that id, so two budgets never mix. It returns `BudgetData`:
  household, accounts, groups, envelopes, envelope months,
  transactions with allocations, income rules. Each table is read in pages by
  `fetchAll`, since Supabase returns at most 1000 rows per request without
  saying so) and writes through table
  inserts/updates for simple changes and SQL functions for multi-row ones.
- `memoryStore` — in-memory, any password signs in. Used when the build sets
  `VITE_DATA_STORE=memory` (the Playwright build). It must enforce the same rules
  as the database (card credits, transfers, payment envelopes, income).
  `storeRules.shared.ts` holds rule tests that run against both stores:
  `memoryStore.rules.test.ts` (unit) and `integration/storeRules.test.ts`
  (the test project). A rule added to the database gets a test there.

After every change the controller reloads all data (`budget.change`), so pages
always show what the store holds.

### Configuration

- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` — in `.env.local` locally and as
  repository Actions variables for the deploy build. Never the service-role key.
- `VITE_DATA_STORE=memory` — the in-memory store (UI tests).
- `.env.test` — the test project (`--mode test`, seed script, database tests);
  see `docs/testing.md`.
- `vite.config.ts`: `base: "/app/"`, `vite-plugin-pwa` with
  `registerType: "prompt"` (a new build waits for the new version banner,
  §5 App shell), manifest (name/short name "EnoughMoney",
  `start_url`/`scope` = base, `id` = `/` (kept from before v0.43.0 so
  installs keep their identity), `display: standalone`, background `#faf8fc`,
  theme `#4b2a68`, icons per CLAUDE.md), `__APP_VERSION__` from `package.json`,
  a build check (no secret-looking `VITE_` variable; production never points
  at the test project), a Content Security Policy `<meta>` added to the built
  page only (scripts, styles, fonts, workers and the manifest from the app
  itself, images also as `data:`, connections only to the app and the
  Supabase project, no plugins, `base-uri`/`form-action` self; the dev
  server injects inline scripts so it gets none; `e2e/security.spec.ts`
  checks it blocks nothing the app does), the same policy plus
  `frame-ancestors 'none'`, `nosniff`, a referrer policy and a permissions
  policy (no camera, microphone or location) in `dist/_headers`, which
  Cloudflare sends as headers for the whole site, and the Vitest projects
  `unit` and `integration`. Base `/app/`; the app builds into `dist/app/`
  and `sitePlugin` copies `landing/` to `dist/`.
- `landing/`: the landing page at the site root, plain static files (rules
  in `landing/README.md`). Since v0.45.1 it holds the content: a hero
  ("EnoughMoney." and "No matter how much money you make, it is
  enough.", then since v0.59.1 four short sentences ending "you do have
  EnoughMoney"), "Why it's different" (first, since v0.54.2, every month
  starts with a plan; then envelopes can't go negative, no autopilot,
  leftover money becomes Saved, debt stays in view), "How it
  works" (since v0.59.1 opening with two paragraphs on how the envelope
  budget works month to month; then set up once: add accounts, create envelopes; then every month:
  set Expected income (v0.55.1), make a plan, assign, record
  spending, reconcile, watch Saved grow, as numbered cards with pictures, and two unnumbered ones: no money, no
  spending, and reviewing imported transactions; v0.54.1; since v0.70.0
  set up once is look over your envelopes, then add accounts, with a link
  to Getting started), an FAQ and a closing band, each picture a phone screenshot
  in `landing/images/` (see Commands). `getting-started.html` is
  the full how-to guide (v0.76.0; only the setup steps before): 20 topics
  under a contents list, in four parts (Set up your budget, Every day, Your
  bank, Each month and beyond), with pictures from `/app/help/` and
  `landing/images/guide/`. `legacy-redirect.js` sends old
  `/#route` links and home screen icons saved before v0.43.0 to `/app/`,
  but leaves the page's own sections (`#why`, `#how-it-works`, `#faq`); `sw.js` retires
  the service worker the app had at the root before v0.43.0.
- `wrangler.jsonc`: Cloudflare hosting, a Worker named `enough-money` with
  no code that serves `dist/` on the custom domain `enoughmoney.app`
  (`/app` redirects to `/app/`); no workers.dev or preview URLs.

### Commands and CI

`npm run dev | build | preview | typecheck | lint | format | format:check |
test (= test:unit) | test:ui | test:integration | test:ui:db | db:seed:test |
backup | landing:screenshots | help:screenshots`. `npm run
help:screenshots` (v0.70.0) builds with the memory store into
`dist-help/` (port 4175), walks a brand-new budget at 390×844
(`playwright.help.config.ts`, `help-screenshots/shots.spec.ts`) and the
sample budget on a fixed day (`help-screenshots/guide.spec.ts`, v0.76.0), and
writes the pictures to `public/help/` and `landing/images/guide/` with `scripts/landing-images.ts`
(needs `cwebp`). `npm run landing:screenshots` reseeds the test
project, builds like `test:ui:db`, and takes the landing page's pictures
signed in as test user A at 390×844 (2× pixels;
`playwright.landing.config.ts`, `landing-screenshots/`, saving nothing),
then `scripts/landing-images.ts` makes them 600px-wide WebP files in
`landing/images/` (needs `cwebp`). Retake them when a pictured screen
changes. `npm run backup` (`scripts/backup-database.ts`) saves each of
production's households as the Manage → Backup JSON (the `export_backup`
function, run as that household's owner through the Supabase CLI login, no
password; one file per household since v0.51.1, named with the start of its
id) in `.backups/` (ignored by git), keeping the files of the 5 newest runs.
Run before every merge, followed by a run of the nightly backup (below).
How the owner checks and restores a file, step by step: `docs/backups.md`.

Nightly backups (after v0.72.0, `supabase/functions/nightly-backup/`, whose
README has the setup steps): at 07:00 UTC the database's timer
(`pg_cron`, set by `private.schedule_nightly_backup`) starts an Edge
Function that exports every household with `nightly_backup_export`, encrypts
each file with [age](https://age-encryption.org) and uploads it to a private
Cloudflare R2 bucket: every night under `daily/`, and each household's first
copy of a month under `monthly/`. A deleted budget's copies are deleted once
they are 30 days old, all within 31 days (v0.79.0), from the list in
`private.deleted_households`. The owner is emailed when something goes
wrong and once a month. `npm run backup:key` makes the key pair and
`npm run backup:open <file>` opens a downloaded copy with the private key,
which only the owner has. On each project it runs only once its secrets and
timer are set.
UI tests build with the memory store into `dist-e2e/` and run against
`vite preview` on port 4173: every spec at phone width (Pixel 7), and
`*.desktop.spec.ts` at 1280×800 (the desktop layout). New budgets in UI
tests have no starter envelopes and no setup overlay (`signInWithHousehold` sets
`em.memory.bare`, read by `src/models/store.ts`) unless a test asks for
them; `test:ui:db` builds with
`--mode test` into `dist-e2e-db/` (port 4174) and signs in as test user A.

GitHub Actions: `deploy.yml` runs on pushes to `main` and on pull requests:
`npm ci`, `format:check`, `lint`, `npm test` (unit), `build`. Only pushes to
`main` deploy, with `npx wrangler@<pinned> deploy` (`CLOUDFLARE_API_TOKEN`
secret, `CLOUDFLARE_ACCOUNT_ID` variable). `tests.yml` runs on pull requests: the UI tests, and
the integration and `test:ui:db` tests against the test project using
repository secrets (skipped without them). Every action is pinned to a
commit hash (release tag in a comment); `.github/dependabot.yml` proposes
newer releases monthly.

## 3. Data model

All money is integer cents (`bigint`), signed: inflow positive, outflow negative.
Every table except `households` has `household_id`; foreign keys between
household tables include `household_id`, so rows can never point into another
household. Row Level Security on every table allows a signed-in user only rows
of a household they belong to (`private.is_household_member`). Signed-out
visitors get nothing.

| Table                     | Key columns and rules                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `households`              | name (1–100 chars); `setup_step` ('setup', 'assign' or 'done', default 'done', v0.70.0; see Setup overlay). One budget is one household (the app says "budget", code and database `household`). Created only by `create_household` and `create_budget`.                                                                                                                                                                                                                 |
| `household_members`       | household, user (each pair once; a user may be in several households since v0.77.0, at most 20, checked by the functions), role `owner` (who made it) or `member` (joined by invite, v0.60.0, or added with `create_budget`).                                                                                                                                                                                                                                           |
| `accounts`                | name, `type` (`checking`/`credit_card`), `on_budget` (false = a tracking account; only `checking` can be off budget), `opening_balance`, `opening_date`, `closed_at`, `import_format` (JSON, ≤ 8 KB). `type` and `on_budget` never change. Never deleted.                                                                                                                                                                                                               |
| `category_groups`         | name, `position`. Deletable only when empty.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `categories` (envelopes)  | group, name, `position`, `card_account_id` (set on a card's payment envelope; unique per card), `due_day` (1–31 or null, v0.57.0; display only), and since v0.69.0 `due_repeat`, `due_every`, `due_day2`, `due_on` (how a due date repeats; a `due_day` alone is monthly; `categories_due_rule` checks each kind has exactly its columns). Deletable only with no transactions; deleting removes its months (their Assigned returns to Available to Assign).            |
| `category_months`         | (envelope, `YYYY-MM`) → `assigned` (may be negative after moves), `released` (negative when more was moved into Saved than released, v0.73.0), `planned` (≥ 0).                                                                                                                                                                                                                                                                                                         |
| `transactions`            | account, date, amount (≠ 0), payee (≤ 200), memo (≤ 500), `is_transfer`, `transfer_id`, `is_income`, `voided`, `source` (`manual`/`csv`), `import_key` (unique per account), `reconciled` (a mark only), `on_card_debt` (v0.61.0: a card purchase in no envelope carried as card debt, not to review; cleared when it stops being a card outflow).                                                                                                                      |
| `transaction_allocations` | transaction, envelope, amount. One row per envelope (several = a split), each envelope at most once, each with the transaction's sign. Must sum to the transaction amount (checked at commit). None for transfers, income or card credits; never to a payment envelope.                                                                                                                                                                                                 |
| `income_rules`            | `pattern` (2–100 chars), `account_id` (null = any account).                                                                                                                                                                                                                                                                                                                                                                                                             |
| `tags`                    | name (1–30 chars, trimmed; unique per household ignoring case), `color` (grey, red, orange, yellow, green, teal, blue, purple or pink). Deleting one takes it off its transactions.                                                                                                                                                                                                                                                                                     |
| `transaction_tags`        | (transaction, tag), each pair once; at most 20 tags per transaction (checked by the save functions). Cascades when either is deleted.                                                                                                                                                                                                                                                                                                                                   |
| `envelope_goals`          | envelope, `kind` (`by_date`, `set_aside` or `refill`, v0.75.0), `amount` (> 0), `goal_date` (null for the two monthly kinds), `repeat_months` (2, 3, 4, 6 or 12, only by a date; null = once), `archived_at` (null = active). The `envelope_goals_kind` check keeps each kind to its columns. At most one active goal per envelope (partial unique index); never on a card's payment envelope (trigger). Cascades when the envelope is deleted. Display only (v0.44.0). |
| `month_plans`             | (household, `YYYY-MM`) → `expected_income` (0 to 999,999,999,999 cents): the month's Expected income (v0.55.0). No row = not set (no limit on Planned). Display only: the limit is the app's check.                                                                                                                                                                                                                                                                     |
| `payees`                  | name (1–200 chars, trimmed; unique per household ignoring case). The saved payees the form suggests (v0.45.0); transactions keep their payee as text, with no link to this table. Filled by a trigger (below); deleting one changes no transaction.                                                                                                                                                                                                                     |
| `account_statements`      | account, `end_date`, `balance` (signed like the account's: a card's is negative when it owes), `created_at`, `created_by`. A bank statement the account was matched to (v0.66.0, `statements.ts`); unique per account and end date. Written only by `finish_statement` / `undo_statement` and restore. Cascades with the account. Display only.                                                                                                                         |
| `household_invites`       | household, `email` (lowercased; unique per household), `invited_by`. An email invited to join (v0.60.0); deleted when accepted, declined or cancelled. Members can read their household's; written only by the invite functions.                                                                                                                                                                                                                                        |

Database checks (constraint triggers, deferred to commit where noted):
`is_transfer = (transfer_id is not null)`; a transfer is exactly two rows in
different accounts that cancel out (deferred); `is_income` only on positive,
non-transfer rows and never on a card account; allocations balance and share
the transaction's sign (deferred); a row in a tracking account (off budget)
has no allocations, is never Income and never a transfer (deferred, v0.34.0).
Foreign keys that mark something "in use" are deferred `no action`, so deleting
a whole household cascades but deleting a used account/envelope/group fails.

`private.deleted_households` (v0.79.0), outside the app's reach, lists each
deleted household's id and when, filled by a trigger, until its last backup
copy is gone.

SQL functions (all `security invoker` except `create_household`, `create_budget`, `delete_budget`, the household people functions and the account deletion functions, which write memberships or read Supabase Auth's tables):

| Function                                                               | Does                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_household(name)`                                               | Creates a household and makes the caller its owner (refused when they are in 20 already), with the starter envelopes and `setup_step` 'setup' (v0.70.0): groups Monthly (Rent/Mortgage, Utilities, Phone) and Frequent (Groceries, Gas, General).                                                                                                                                                                                             |
| `create_budget(name, backup, people_of, to_assign)`                    | Makes a budget, all or nothing, and returns its id (v0.77.0). Without `backup`: `create_household`. With one: a new household holding what the file holds (`restore_backup`), named `name`, `setup_step` 'assign' when `to_assign` (a copy), else 'done'. With `people_of` (a household of the caller's), its other members join as members.                                                                                                  |
| `delete_budget(household)`                                             | The owner deletes a household with everything in it, for everyone (v0.77.0).                                                                                                                                                                                                                                                                                                                                                                  |
| `adjust_category_month(envelope, month, Δassigned, Δreleased)`         | Adds to (never overwrites) a month's Assigned/Released, creating the row. Either may end up negative (Released since v0.73.0).                                                                                                                                                                                                                                                                                                                |
| `move_between_envelopes(from, to, month, amount)`                      | Moves Assigned between two envelopes of one household in one step.                                                                                                                                                                                                                                                                                                                                                                            |
| `save_transaction(…, allocations, tag_ids, reconciled, on_card_debt)`  | Creates/updates one non-transfer transaction and its allocations (≤ 50 lines of `{category_id, amount}`; empty = Uncategorized); turning a transfer side into an ordinary transaction releases the other side. `tag_ids` replaces its tags (null = keep). `reconciled` sets its mark (null = keep; new: off). `on_card_debt` (default false) only on a card purchase with no lines.                                                           |
| `save_transfer(transfer_id, legs)`                                     | Saves both sides of a transfer (new rows or existing ones, e.g. an imported row being linked); sides the transfer no longer has are released. A side with `reconciled` (true or false) gets that mark, a side without it keeps its own (new: off). A side with `tag_ids` gets those tags; a side without keeps its own.                                                                                                                       |
| `import_transactions(account, format, rows)`                           | Inserts imported rows (≤ 2000) as `source='csv'`, skipping existing `import_key`s, applies `is_income` (never on cards or tracking accounts); a row with `match_id` gives that typed-in transaction its `import_key` (and `source='csv'`) instead, all or nothing; marks both `reconciled` (§6 step 8); saves the account's `import_format`, returns how many were added or matched.                                                          |
| `import_envelope_plan(household, month, rows)`                         | Creates missing groups/envelopes (names match ignoring case) and sets Planned for the month (≤ 500 rows).                                                                                                                                                                                                                                                                                                                                     |
| `mark_income(ids)`                                                     | Marks plain Uncategorized inflows (not on cards or tracking accounts) as Income; returns the count.                                                                                                                                                                                                                                                                                                                                           |
| `tag_transactions(ids, tag, on)`                                       | Adds a tag to (or takes it off) up to 2000 transactions; rows already so, or already at 20 tags, are left alone; returns how many changed.                                                                                                                                                                                                                                                                                                    |
| `delete_transaction(id)`                                               | Deletes one transaction of any kind (v0.72.0), releasing a transfer's other side. One with an `import_key` is voided instead (nothing given, key kept), so the next import does not add it again.                                                                                                                                                                                                                                             |
| `delete_transactions(ids)`                                             | Deletes up to 2000 basic transactions (in an open account, not a transfer, not a split), voiding imported ones as `delete_transaction` does; all or nothing; returns how many.                                                                                                                                                                                                                                                                |
| `move_transactions(ids, account)`                                      | Moves up to 2000 basic, typed-in (no import key) transactions to another open account of the same type and `on_budget`, none dated before it opened; all or nothing; returns how many changed.                                                                                                                                                                                                                                                |
| `redate_transactions(ids, date)`                                       | Gives up to 2000 basic transactions one date, never before their account opened; all or nothing; returns how many changed.                                                                                                                                                                                                                                                                                                                    |
| `merge_transactions(ids)`                                              | Merges 2–2000 duplicates in one open account, all with the same amount and at most one transfer (v0.63.0, `transactionMerge.ts`): keeps one (a transfer, else imported, else typed; latest date, then smallest id), which takes the envelope or split, Income or card debt mark the others agree on, a typed row's payee and memo, every tag and the reconciled mark; voids the others (nothing given, import key kept). Returns the kept id. |
| `set_reconciled(ids, reconciled)`                                      | Marks (or unmarks) up to 2000 transactions reconciled with the bank; rows already so are left alone; returns how many changed.                                                                                                                                                                                                                                                                                                                |
| `finish_statement(account, end_date, balance, ids)`                    | Reconciles an open account to a bank statement (v0.66.0), all or nothing: the end date must be on or after the opening date and after the account's latest statement; the ids (≤ 2000) must be its non-voided transactions dated on or before it; marks them reconciled, then saves the statement only when opening balance plus reconciled transactions up to the end date equals `balance` exactly. Returns the statement's id.             |
| `undo_statement(id)`                                                   | Removes an open account's latest statement (an older one is refused); its transactions keep their reconciled mark.                                                                                                                                                                                                                                                                                                                            |
| `reorder_category_groups(household, ids)`                              | Saves the order of the household's groups; the list must name every group once.                                                                                                                                                                                                                                                                                                                                                               |
| `reorder_categories(group, ids)`                                       | Saves the order of a group's envelopes; the list must name every envelope of the group once.                                                                                                                                                                                                                                                                                                                                                  |
| `export_backup(household)`                                             | Returns the whole household as one backup JSON object (one statement, so a consistent snapshot); see "Backup" under Manage.                                                                                                                                                                                                                                                                                                                   |
| `merge_payees(payees, name)`                                           | Merges 2–500 saved payees into one named as given; every transaction whose payee is one of their names (ignoring case and outer spaces) takes it. Another payee already named so joins in. The one kept has the name, else is the first listed. Returns its id.                                                                                                                                                                               |
| `rename_payee(payee, name)`                                            | Renames a saved payee and every transaction whose payee is its name (ignoring case and outer spaces). A name another payee has (ignoring case) merges them: that one stays, spelled as typed, and both payees' transactions take the spelling. Returns the id left.                                                                                                                                                                           |
| `restore_backup(household, backup)`                                    | Loads a backup into a household with no accounts, transactions, income rules, tags or payees, first deleting its envelopes, groups and Expected incomes (v0.70.0), all or nothing (cards inserted closed so the trigger-made payment envelopes can be swapped for the exported ones); renames the household.                                                                                                                                  |
| `nightly_backup_export(secret)`                                        | Every household's `export_backup`, for the nightly backup's Edge Function only: just the service role may call it, and only with the start password kept in Supabase Vault.                                                                                                                                                                                                                                                                   |
| `delete_account_data(user, choices)`                                   | Deletes a person and everything about them, all or nothing (v0.79.0): each household they own is deleted (its name typed) or given to a member, as `choices` says for every one of them; then their invites, leftover sign-in codes and sign-in. For the `delete-account` Edge Function only (service role).                                                                                                                                  |
| `deleted_households_to_purge()`, `forget_deleted_household(household)` | The deleted households that may still have backup copies, and taking one off that list (v0.79.0). For the nightly backup only (service role).                                                                                                                                                                                                                                                                                                 |
| `invite_household_member(household, email)`                            | The owner records an invite (v0.60.0): a valid email not already a member or invited; at most 5 people counting invites. Called by the `invite-household-member` Edge Function, which then sends the email. Returns the invite's id.                                                                                                                                                                                                          |
| `cancel_household_invite(invite)`                                      | The owner takes an invite back.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `household_people(household)`                                          | The household's members with their emails and roles, owner first (members only).                                                                                                                                                                                                                                                                                                                                                              |
| `my_household_invites()`                                               | Invites to the signed-in user's email, with the household's name and the inviter's email.                                                                                                                                                                                                                                                                                                                                                     |
| `accept_household_invite(invite)`                                      | Joins the invite's household as a member, next to the user's own (v0.77.0; before, their own had to be empty and was deleted). Returns its id.                                                                                                                                                                                                                                                                                                |
| `decline_household_invite(invite)`                                     | The invited user deletes an invite to them.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `remove_household_member(household, user)`                             | The owner takes a member (never the owner) out; the removed person keeps their sign-in and their other budgets.                                                                                                                                                                                                                                                                                                                               |
| `leave_household(household)`                                           | A member (not the owner) leaves.                                                                                                                                                                                                                                                                                                                                                                                                              |

Triggers also: keep an account's `type` and `on_budget` as added;
create/rename/protect each card's payment envelope (in the
group that holds the other cards' payment envelopes, else "Credit card
payments"; named "⟨card⟩ payment" and renamed only with its card); release a transfer's other
side when one side is deleted (a typed-in side is deleted, an imported one kept
as Uncategorized); list a transaction's payee in `payees` (`remember_payee`,
v0.45.0) when a typed (`source='manual'`) transaction is added or any
transaction's payee changes, never for a transfer or a blank payee, and
leaving a name already listed (ignoring case) as it is. Errors with codes `23514`, `23505`, `P0002`, `22023`, `42501`
carry readable messages shown to the user; `23503` shows "It is still in use".

## 4. Budget rules beyond CLAUDE.md

These are implemented in `budgetMath.ts` and the controllers:

- **Envelope goals** (v0.44.0, `goalProgress` in `budgetMath.ts`, display
  only like Planned: a goal changes no other number). A goal is an amount
  to have in an envelope by a date (`envelope_goals`, `src/models/goals.ts`).
  Progress counts the envelope's money (Saved + Remaining) in today's
  month, whichever month the page shows, never below $0.00. Left = goal −
  that money (never below $0.00). Met when left is $0.00 (whatever the
  date); past when the date is before today and not met. Otherwise the
  pace goes a month at a time (v0.68.4): this month's share = (goal −
  Saved carried into this month) ÷ months from this month through the
  goal's month, fixed while the month goes on, so assigning it never
  shrinks it. What the envelope gained this month (assigned and moved in,
  refunds, less spending; releasing Saved gains nothing) counts toward it; what is still to
  assign this month = share − that (never below $0.00, at most left).
  Each later month = (left − what is still to assign this month) ÷ the
  months after this one, so assigning more than the share lowers later
  months and less leaves them as they were. Both are rounded up to the
  cent, so assigning them reaches the goal. Only monthly amounts: no pace
  a week or a day (decided in v0.68.4). The time left counts days from
  tomorrow through the goal date. A goal is set with a date from today on (the app's check; the
  database takes any date, since goal dates pass).
- **Goals that come back** (v0.75.0, also `goalProgress`; display only).
  They are never met or past, and what counts toward them this month is
  Assigned (moves included), not spending, refunds or releases; a refund
  counts the next month, as part of what was left over.
  - Set aside monthly: left to assign = amount − Assigned.
  - Refill monthly: left to assign = amount − (Saved carried in + Assigned).
  - By a date, repeating (`repeatMonths`): works toward the first of its
    dates in this month or later (`goalDateFor`; a day past a short month's
    end falls on its last day). The share is worked out as above; left to
    assign = share − Assigned, at most amount − (Saved carried in +
    Assigned). It may be set with any date from this month on.

  None is below $0.00. `goalsLeftToAssign` gives every active goal's left
  to assign in today's month, for the Budget page's rows.

- **Envelope due dates** (v0.57.0, repeats in v0.69.0,
  `src/models/dueDates.ts`, display only like Planned: a due date changes
  no other number). An envelope (a card's payment envelope too) may have
  a due date (`DueRule`; null = none) that repeats one of six ways:
  Monthly (a day 1–31), Every few months (every 2, 3, 4 or 6 months on a
  day, counted from a month it is due in), Weekly (every week or every 2
  weeks, from a date it is due on, which sets the weekday and which weeks),
  Twice a month (two days), Yearly (a month and day) or Once (one date).
  In a month shorter than a day it falls on the month's last day (the 31st
  shows as "Due 30th" in November, "Due 28th" or "Due 29th" in February;
  Yearly's Feb 29 is Feb 28 outside leap years). `dueDaysIn` gives the
  days of a month it is due. It is "soon" from 3 days before through a due
  day, and only in the current month (another month's page never shows it
  as soon); after the day it is plain again. Nothing tracks whether the
  bill was paid. Stored in `categories` as `due_day` alone for Monthly (as
  before v0.69.0, so the app before it still reads it) and otherwise
  `due_repeat` with `due_every`, `due_day`, `due_day2` or `due_on`
  (`dueColumns` / `dueRuleFrom`; Yearly's `due_on` has the year 2000).

- **Assign limit:** assigning in month M is limited to the smallest Available to
  Assign of M and every later month with data (`assignableIn`), never below 0.
  Message: "Only $X is available to assign in ⟨Month YYYY⟩."
- **Take back:** a negative Assign may take back at most the envelope's current
  Remaining (`givable`, below).
- **Money a later month counts on** (v0.40.1, `laterReserve` / `givable` in
  `budgetMath.ts`): Saved is not stored, so whatever a month leaves over is
  what every later month's Saved is built from. Spending, moving or taking
  back $X in a month lowers every later Saved by $X. A month can therefore
  give at most the smaller of its Remaining and the smallest later
  Saved-after-releases; taking back, lowering Assigned, Move money and cover
  sources all use that limit, and the cover prompt asks to cover the rest
  (from another envelope or Available to Assign; releasing this month's Saved
  does not help), with a line saying which later month released the money.
  What those later months released and still hold unspent (typically because
  a transaction was redated from one of them to an earlier month) can go
  back instead: the prompt offers it first, as "⟨Envelope⟩ in ⟨month⟩" ("in
  ⟨months⟩" for several; v0.41.0 for a whole shortfall, part of one since
  v0.78.0). Each later month is short by what its Saved would fall below
  $0.00 (`laterShorts`) and can give back the smaller of what it released and
  its Remaining. Other money added to the short month helps every later month
  too, so the most they can give together (`laterGives`) is the shortfall less
  the largest need none of them can meet: what this month itself lacks after
  its Saved, or what a later month has spent. `releaseCutsFor` turns an amount
  into how much less each month releases; its Saved stays at $0.00 and its
  Remaining drops by the same, and no money moves between envelopes.
- **Release from Saved:** amount above 0 and at most Saved.
- **Move to Saved** (v0.73.0, `savableFrom` in `budgetMath.ts`,
  `docs/proposals/move-to-saved.md`): Remaining into the envelope's own
  Saved, as a negative release. Above 0 and at most Remaining ("You can move
  at most $X."), whatever later months released, since the envelope keeps the
  money. Only in this month and later, never on a card's payment envelope.
  Assigned can then go no lower than what was spent plus what was moved
  ("Some is already spent or moved to Saved: …").
- **Planned:** 0 or more; input only, except for the Expected income limit
  below.
- **Expected income** (decided in v0.55.0, `planLeft`, `monthPlanView`
  and `plannedRaiseAllowed` in `budgetMath.ts`; display only like Planned,
  it changes no other number): each month may have one Expected income
  (`month_plans`; none = no limit). Left to plan(M) = Expected income(M) −
  Σ Planned(M), card payment envelopes left out (their purchases are
  planned in their own envelopes); no carry-over between months; Over
  planned = max(0, −Left to plan). Only raising a Planned is limited: the
  rise may use at most what is left ("Only $X left to plan in ⟨Month
  YYYY⟩."), so a plan already over can only come down. Everything else is
  allowed and may leave the plan over: lowering or clearing the Expected
  income, a plan CSV import, and two
  people raising Planned at once (the check is the app's). Every Planned
  counts in full, even one meant to be paid from Saved (decided: keep it
  simple). Suggested amounts (`incomeSuggestions`): last month's Expected
  income, last month's income (inflows marked Income) and the average
  income of the last three months that are over (`finishedMonthsBefore`,
  v0.74.0; fewer when the budget began later; rounded to the cent), each
  offered once and only when above $0.00 or set.
- **Planning figures** (v0.74.0, `planningFigures` in `budgetMath.ts`,
  display only), beside each envelope while a month is planned. Last month
  is the month before the planned one, or today's when that has not begun
  ("so far" while it goes on). The average covers the months
  `finishedMonthsBefore` gives. Both show Spent as the Budget page does
  (`outflow`), and the part from Saved: min(Spent, Released), none when
  Released is below $0.00. A goal needs (goal − money expected when the
  month begins) ÷ the months from the planned one through the goal's, both
  included, rounded up to the cent. Expected money is Saved carried into the
  month plus, for each earlier month not over yet, what is Planned beyond
  its Assigned. In today's month that is `thisMonth.share` in
  `goalProgress`, the envelope sheet's share. A goal dated before the
  planned month, or already past, is left out; one the envelope's money
  already meets says "reached". Goals that come back (v0.75.0) are always
  there: Set aside needs its amount; Refill its amount − Saved carried into
  the month, or, planned ahead, − only what is in Saved now, since Remaining
  may still be spent; a repeating one works toward its first date in the
  planned month or later, and a bill due before that month, from today's on,
  counts as paid (the expected money drops by the amount, never below
  $0.00).
- **Cover prompt** (spending into an envelope, or a card payment from its payment
  envelope, that would make Remaining negative): title "⟨Envelope⟩ would be $X
  short in ⟨Month⟩". Since v0.78.0 each line is a place
  and an amount, like a split's (`CoverCard`, planned in `coverPlan.ts`):
  - The places are this envelope in a later month (above), Available to
    Assign (`assignable`), this envelope's own Saved ("Gifts’ Saved") and every
    other envelope with something to give this month (`coverSources`; never
    a card's payment envelope, v0.68.3: that money is set aside to pay the
    card, so taking it would only add card debt). The list shows what each
    has, the ones that cover everything still needed first; a place on
    another line is not listed again.
  - Choosing a place fills in the most it can give, up to what is still
    short; the amount can be changed. While money is short another empty line
    follows, and the total says "$X still to cover", then "Covers all $X".
    "⟨Place⟩ has $X." or "$X too much" keeps Cover and save off. A line with
    no amount goes away when its field is left.
  - It opens filled in (`suggestedLines`): with Available to Assign when it
    covers the whole shortfall and no later month can give money back
    (v0.42.0; edited transactions too, so also imported ones given an
    envelope, since v0.71.0), which leaves Saved alone. Otherwise with Saved,
    then the later month, then the first single place that covers all that is
    left, Available to Assign before envelopes; when none does, that is left
    to choose.
  - A card payment always uses its payment envelope's own Saved first, since
    that money was set aside for the card and its row shows Saved only inside
    Available to pay: Saved that covers what Remaining lacks is released with
    no prompt (v0.64.0, `quietRelease`); Saved that covers only part is a
    sentence above the lines, which cover the rest.

  When all the places together can't cover it, saving is blocked with an
  explanation (card payments never suggest Uncategorized). Money is assigned,
  moved and released in the transaction's month, except what a later month
  gives back.

- **Money taken back** (decided in v0.72.0, `takenBackShortfalls` in
  `budgetMath.ts`): the same prompt runs when changing or deleting one
  transaction takes back money it gave an envelope and that leaves the
  envelope further below $0.00 than it was, in that month (Remaining) or a
  later one (Saved). That is a refund deleted, lowered, redated, moved to
  another envelope, or made Income or Uncategorized; and, for a card's payment
  envelope, a purchase (or cash advance) already paid off that is deleted,
  lowered, made Uncategorized, moved off the card or put on card debt. It asks
  only for the part further short, with the same choices in the same order,
  money later months still hold included, worked out as the budget would be after
  the change (so a refund made Income can itself cover it). Deleting asks
  "Delete this transaction?" first and then ends in "Cover and delete"; Back
  leaves the transaction as it was. When nothing can cover it, it says to
  assign more to the envelope or add income first. Deleting or unmarking
  Income never prompts: it shows as Over Assigned.
- **Covering a split:** each envelope the split would overdraw gets its own
  prompt, one at a time ("Envelope 1 of 2 to cover", "Cover and continue", then
  "Cover and save"). Choices are worked out as the budget would be after the
  save and the covers already chosen (`budgetWith`), so an envelope this split
  also spends from offers only what it has left, and Available to Assign shrinks
  by earlier covers. Nothing is saved until the last prompt; Back returns to the
  form.
- **Envelope visibility:** `envelopeInUse` (CLAUDE.md Rules).
- **Envelope months:** an envelope with no record in a month carries Saved
  forward from its last month.

## 5. Screens

### App shell

- Max width 30rem, centred; on wider screens it floats as a rounded card.
- Small phones (v0.70.1, up to 23.99rem wide, so an iPhone SE at 375px; a
  `@media (max-width: 23.99rem)` block at the end of each style file it
  touches): the same screens, tighter, so more fits. A shorter header,
  bottom bar and month band; a smaller round +; the Credit card debt strip
  and Available to Assign with smaller type (12px label, 22px amount), so
  Available to Assign fits on one line; a shorter plan strip and pinned
  area; envelope rows and cells with less padding and 10px cell labels
  (9px elsewhere). On Accounts a transaction row puts its envelope (or
  Split pill) under the payee instead of beside it, so the payee is not
  cut short; the Reconcile sheet puts the date over the payee; the info
  pane's labels are 10px and day headings taller. Sheets reach closer to
  the screen's sides, form fields are a little shorter (text stays 16px so
  iOS does not zoom), the envelope sheet's amount is smaller and its
  due-date chips slimmer. Wider phones are unchanged. These come after
  the short-screen rules (v0.70.0, §8) in each file, so on an iPhone SE,
  which matches both, these win where they overlap.
- Header: icon + "EnoughMoney" (links to `#budget`), an Install button when
  the browser offers installing, and, signed in, the page menu at the top
  right. Since v0.36.0 the header shows no version (Manage → About does;
  the desktop sidebar still shows it).
- Page menu (v0.36.0, phone only, `src/views/PageMenu.tsx`): a round button
  with three bars ("⟨Page⟩ menu", `aria-haspopup="menu"`) opens a list under
  it, right-aligned, with options for the page showing (each page renders
  its own `<PageMenu>`, drawn into the header through a React portal). An
  option that is on or chosen shows a green tick on its left; tapping one
  does its job and closes the list, as do Escape (focus back on the button)
  and a tap outside. Arrow keys move between options. Options: Budget —
  Compact rows (on/off), Collapse all groups / Expand all groups (Expand
  once every group is collapsed), Go to this month (only in another month),
  Edit groups (opens `#manage/groups`).
  Accounts list — Add account. An account or All accounts open — View:
  Collapse all dates / Expand all dates (only with day headings), Collapse
  info pane (on/off), Sort by (Date, Name, Amount, Envelope,
  Income/expense) and Order (Ascending, Descending). Manage —
  Sign out. A desktop has no page menu: those pages keep their own controls
  (the sort menus beside the search, Sign out on Manage, Add account in
  the panel).
- Action notice (v0.65.0, `src/models/notices.ts`, `useNotice`,
  `Notice.tsx`, display only): once an action succeeds, a dark pill with a
  tick and a few words ("−$45.20 from Groceries", "$50.00 assigned to
  Groceries", "3 rows reconciled", "Renamed to Gas") shows at the top of
  the screen over everything, open dialogs and sheets included (a popover
  in the browser's top layer), for 2.5 seconds, then fades. When the action
  moved money in or out of envelopes, it is a wider box with a row for each
  under what happened (v0.72.1, `envelopesLeft`), like the Budget page's:
  the envelope icon, its name and what it has left after the action (a
  card's payment envelope: Available to pay); it then stays 4 seconds.
  Those are the envelopes a transaction is in, was in before an edit or
  delete, or was covered from (a card purchase leaves its card's payment
  envelope out; a card payment shows it), and those assigned to, moved
  between or released from Saved. The amounts are the transaction's month's
  (the page's month on Budget), named above them unless it is the current
  one; at most three envelopes, then "and 2 more envelopes". For selected rows, Envelope and Delete show it when the
  rows are all in one month. A new one
  replaces it; tapping it takes it away; screen readers hear it (a live
  region). Controllers call `budget.notify` after the change. A
  transaction says its signed amount and where it went
  (`transactionNotice`): "−$45.20 from Groceries", "+$25.00 refund to
  Gas", "−$80.00 split across 2 envelopes", "+$2,000.00 income", "−$300.00
  put on Rewards Visa debt", "+$20.00 credit on Rewards Visa", "−$12.34
  from Checking, to review" or, in a tracking account, "in Car loan"; a
  transfer "$200.00 moved from Checking to Savings" or "$515.67 paid to
  Rewards Visa from Checking" (`transferNotice`); an edit starts
  "Updated: "; a delete says "Deleted −$45.20, Corner shop". Shown for
  saving, deleting and merging transactions and transfers, Mark as
  Income, the selected-rows bar, assigning (the Available to Assign dialog,
  the phone's number pad, a card's Assign form), Move money, Release from
  Saved, copying or importing a plan, goals, adding, renaming, moving and
  deleting envelopes and groups, accounts (add, save, close), CSV import,
  Manage's payees, tags, income rules, household, invites, Account Info,
  Backup and Give Feedback. Not for typing in place (Planned, a desktop
  Assigned cell, a due day, Expected income), drag reordering, collapsing,
  sorting, searching or Appearance, where the change already shows under
  the finger. Errors stay inline by their forms.
- New version banner (`useAppUpdate`, `UpdateBanner`): once a newer deploy
  has downloaded, a white card floats over the top of the screen, signed in
  or not: "A new version of EnoughMoney is available." with Later (hides it
  until the next check) and Refresh (switches to the new version and
  reloads). Under that sentence it lists what's new (v0.56.0): the note of
  each version newer than the running one, newest first, at most 3, from
  `public/whats-new.json` (one sentence per version, at most 140
  characters, `src/models/whatsNew.ts`). The old version cannot know the
  new one's notes, so it fetches the file from the server (`no-store`; the
  service worker does not keep .json files); offline, or with no note,
  the banner shows only the sentence. The open app checks every hour and
  whenever it comes back on screen, besides the browser's own check on
  load; offline it does nothing.
- Bottom navigation (fixed): Budget, Accounts, Manage, with icons; the
  current page is highlighted. Page title is "⟨Page⟩ | EnoughMoney".
- Hash routes (`src/models/routes.ts`): `#budget`, `#budget/YYYY-MM`,
  `#accounts` (the list), `#accounts/all` (All accounts open),
  `#accounts/<account id>` (one account open), each Accounts route with an
  optional `/YYYY-MM` at the end, and `#manage` (the list) or
  `#manage/<option>` (`appearance`, `budgets`, `groups`, `plan`, `income-rules`, `tags`,
  `payees`, `backup`, `restore`; `manageSection`; `household` before v0.77.0
  opens `budgets`); anything else shows Budget. The old
  `#activity` and `#activity/YYYY-MM` open All accounts, and `#settings` and
  `#settings/<option>` (before v0.46.0) open Manage; the address is
  rewritten (`history.replaceState`). Without a month, Budget
  and Accounts show the month last shown on either (else the current month),
  and their nav links carry it (`routeHref`).
- Floating round + button (bottom right, above the nav) on Budget and
  Accounts opens the transaction dialog; with an open account on Accounts it
  starts in that account (the Account picker still offers every open
  account).
- Credit card debt: while the cards owe anything today (`cardDebt` in
  `src/models/accounts.ts`, display only), every page shows "CREDIT CARD
  DEBT" (14px) and the amount (26px, negative: debt, v0.42.3) in a rounded strip with 12px space
  above and below: under the month band on Budget (above Available to
  Assign), at the top of Accounts (above its info box or "← Accounts"
  link; v0.62.0), and at the top of the Manage list (not its option pages). Its background is one of 30 reds, pale to deep
  (`SHADES` in `src/models/cardDebtShades.ts`), picked at random once per
  page load, so it changes with every refresh; the text is near-black or
  white, whichever reads better (at least 4.5:1). Hidden at $0.00 or less.
- States: "Loading EnoughMoney…", sign-in, create household, or the app.

### Desktop layout (1000px and up)

Proposal and decisions: `docs/proposals/desktop-layout.md`. Signed in on a
window at least 1000px wide (`DESKTOP_QUERY` in `layoutPrefs.ts`, followed
live by `useDesktop`), App adds `.desktop` to the shell; below that, or
signed out, everything is as above.

- No header or bottom bar. A sidebar on the left (`aside` "Sidebar",
  16rem): the logo, "EnoughMoney" and the version; the pages ("Primary
  navigation"), with every open account listed under Accounts (since
  v0.35.1, `sidebarAccounts` in `src/models/accounts.ts`): All accounts and
  the budget accounts (Checking, then Credit cards, each by name), then,
  after a gap and a short centred line, the tracking accounts; each shows its balance
  today (red when negative, as in the Accounts list) and opens that account,
  the open one highlighted, long names cut short with "…" so the balance
  always shows (hidden while the sidebar shows icons only); Install (when offered); the open budget's name (a link to Manage → Budgets, v0.77.0) and the email; and
  "Collapse" (`Collapse sidebar` / `Expand sidebar`), which shrinks it to
  icons (names kept for screen readers). From 1000 to 1199px it always shows
  icons only and has no Collapse button.
- Collapsed sidebars are remembered per device and user in localStorage
  (`em.layout.navCollapsed.<userId>`, `em.layout.panelCollapsed.<userId>`,
  "1" or "0"; unreadable means expanded), never in Supabase.
- Transactions are added from the right-hand panel (since v0.38.1), not the
  sidebar or the list: "+ Add transaction" heads the panel on Budget and
  Accounts (the list only once there is an open account), beside its
  toggle; on the collapsed rail it is a round + under the toggle, which
  opens the panel. It opens "Add a transaction" in the panel
  (`PanelAddTransaction`): the usual form, stacked, starting in the open
  account (its Account picker offers every open account), with Amount
  focused (v0.44.1). Save (after any cover prompt, shown in the panel), Cancel or
  Escape closes it, and the panel goes back to what it held; choosing an
  envelope, a transaction or a tool closes it too. The button hides while
  its form is open. There is no floating + button.
- In an open account, "Import CSV" and "Reconcile" (v0.71.1, outlined) sit
  under Add transaction in the panel, not in the info pane as on a phone;
  on the collapsed rail they are round icons under the +, which open the
  panel. Each hides while it is open, and both while the new transaction
  form is.
- Every page uses the width up to 1600px, centred.
- A right-hand panel (`SidePanel`, an `aside` named for what it shows) sits
  beside a page's list, sticky under its band. Its top-right button ("Hide
  panel" / "Show panel") collapses it to a thin rail; choosing something
  opens it again.

### Sign in

Email and password, and Sign in. There is no create-account form or link:
public sign-up is off in Supabase Auth (so are GitHub and every other
provider; only email). Sign-in uses PKCE so a `?code=` in the URL leaves
the `#route` alone.

Inviting someone (v0.50.0, `src/models/emailLink.ts`,
`src/controllers/useEmailLink.ts`): the owner uses the Supabase dashboard,
Authentication → Users → Invite user, with the person's email. Bird sends
the invite. Its link opens the app as `?token_hash=…&type=invite`; the app
takes the token out of the address bar at once and shows "You're invited"
with an Accept invite button and Not now (`EmailLinkPage`, v0.54.3). Only
the tap exchanges the token for a session (`verifyOtp`): mail scanners
(Gmail's among them) open links in a real browser, and a token used on
page load went to them, leaving the person "This link has expired". Not
now leaves the token unused and goes to Sign in. After the tap it shows
"Choose a password" (new password twice, at least
12 characters, `checkNewPassword`) before anything else. Then the usual
Create household page follows, so each invited person gets their own
budget or joins one. Until the password is saved, a reload or sign-in on that device
comes back to it (`em.auth.passwordNeeded.<user>` in localStorage). A used
or expired link returns to Sign in with "This link has expired or was
already used…". Adding a user with a password (Add user, "Auto confirm")
still works too. An invite from the dashboard joins no household; one
sent from Manage → Budgets (v0.60.0, below) does.

Forgot password? (under Sign in) asks for an email and sends Supabase's
Reset password email (`resetPasswordForEmail`); the page says the same
whether or not the account exists. Its link (`type=recovery`) leads to
"Reset your password" (Continue) and then "Choose a new password" the
same way.

Changing the password or email while signed in (v0.51.0) is in Manage →
Account Info (below). A Change email address email's link
(`type=email_change`) is taken out of the address bar the same way, asks
for a tap on "Confirm your email" (Confirm) before its token is used, but
asks for no password: Supabase sends one link to the old address and one
to the new (Secure email change, on by default), and the email changes
only once both are opened. The first answers with no session, and the app
shows a banner "Link accepted. To finish changing your email, also open
the link sent to your other address."; the second signs in with the new
email and the banner says "Your email is now …". OK hides it.

Supabase Auth settings these need (dashboard, production project):

- Authentication → Emails → Invite user: the link is
  `{{ .SiteURL }}?token_hash={{ .TokenHash }}&type=invite`.
- Authentication → Emails → Reset password: the link is
  `{{ .SiteURL }}?token_hash={{ .TokenHash }}&type=recovery`.
- Authentication → Emails → Change email address: the link is
  `{{ .SiteURL }}?token_hash={{ .TokenHash }}&type=email_change` (the
  same template goes to both addresses, each with its own token), and
  Secure email change stays on.
- Site URL `https://enoughmoney.app/app/` (in the redirect URLs too),
  minimum password length 12, and an email rate limit that allows the
  few emails a day this needs.

The default templates' `{{ .ConfirmationURL }}` would return the session
after a `#`, which the hash routing would read as a page.

The emails' HTML (v0.52.1) is kept in `supabase/templates/` and pasted
into the dashboard (its README lists each file and subject): the coin logo
and "EnoughMoney" above a white card with a purple top edge, one purple
button with the plain link under it, a security note, and a footer saying
why the email was sent. The invite also shows a picture of the Budget
page's envelopes (`landing/email/envelopes.jpg`, served at
`https://enoughmoney.app/email/`). The Password changed and Email address
changed security notices use the same look and link only to the app.

### Create household

"Name your budget" (v0.70.0; "Your household" before): one field, "Budget
name" (placeholder "Smith Family Budget"), and Create. Shown
while the signed-in user has no budget. "Restore from a backup file instead"
(v0.77.0) takes the form's place with a file to choose, its name and Create
budget (New budget, below). A new budget starts
with the starter envelopes (v0.70.0, made by `create_household`;
`STARTER_ENVELOPES` in `src/models/starterEnvelopes.ts` for the memory
store): Monthly (Rent/Mortgage, Utilities, Phone) and Frequent (Groceries,
Gas, General), all at $0.00, to rename, delete or add to. Budgets made
before v0.70.0 get none.

### Setup overlay

A new budget's one-time walk-through (v0.70.0, `SetupOverlay` in
`src/views/SetupOverlay.tsx`, framed by `StepsSheet`, `useSetup`,
`src/models/setup.ts`;
`docs/proposals/onboarding.md`). It opens over the Budget page right after
the budget is named, while `households.setup_step` is 'setup', on any device
and for any member. A sheet ("Set up your budget"; on a phone it hangs from
the top, on a desktop up to 46rem wide) with "Step N of 4", a title, what to
do, the step, and a bar along the bottom with Back on the left (not on step

1. and Next on the right (Finish on step 4; a field typed in stays above
   the bar and each step opens at its top, v0.70.2), off while the step is empty
   (`screenReady`). Escape does nothing. Each change saves as it is made, so
   Back shows it filled in. In today's month:

1) **Expected income:** a line on what setup involves, then "Expected
   income for ⟨month⟩" (above $0.00; saved on Next). Under it: "Rather
   set it up yourself? Cancel setup to go straight to the Budget page."
   and **Cancel setup**, the only way out before Finish: 'done', and the Budget page is
   as any month starts (the plan card shows).
2) **Your envelopes:** each group (bold) and its envelopes as name fields
   (saved when left or on Enter), each with up, down and delete buttons, an
   "Add" field under each group and "New group" at the end. An envelope
   moved past its group's end goes on into the next group (`envelopeStep`);
   deleting a group asks first and deletes its envelopes. Needs one
   envelope. A card's payment envelopes never show here.
3) **Plan where it goes:** "Planned $X of $Y" and "$Z left to plan" (sticky),
   then each group's envelopes with a Planned field (saved when left or on
   Enter; raising is limited as everywhere, `plannedRaiseAllowed`; two
   columns on a desktop). Needs Left to plan at exactly $0.00; an envelope
   may stay at $0.00.
4) **Your accounts:** the accounts added (name, kind, balance, and a
   delete button that asks first, then takes the account back with a
   card's payment envelope; `remove_setup_account`, only while setup is
   to do and nothing uses the account), a note on
   credit card payment envelopes once a card is added, and the Add an
   account form (`AddAccount`). Needs one open account of any kind.

Finish sets 'assign' and shows the Budget page (remounted, so the plan card
decided under the overlay is not shown) with the assign notice; the install
overlay follows. The notice says "Your plan is ready." only when the month
has a plan: a copied budget (v0.77.0) shows it too, without one. Above the
Name your budget form, "Invites to you" (v0.60.0) lists invites to the
user's email ("Join ⟨household⟩", "Invited by ⟨email⟩") with Join and
Decline; joining opens that household's budget. Nothing shows without an
invite.

### Budget

Mockup: `docs/mockups/budget-screen.html` (design "J"; sample amounts).

- Assign notice (v0.70.0, `AssignNotice` in `BudgetPage.tsx`, from
  `useBudgetPage`): after setup is finished (`setup_step` 'assign'), in
  today's month, "Now put your money in envelopes" sits first among the
  notices: tap Available to Assign and fill in each envelope's Assigned
  until Available to Assign is $0.00. Once it is $0.00 (`assignDone`), or
  when its × is tapped, it goes and `setup_step` becomes 'done'.
- No page title or totals (the `h1` exists for screen readers only).
- Month picker (‹ OCTOBER 2026 ›, 44px buttons) in a purple band; changes
  `#budget/YYYY-MM` and scrolls away.
- Sticky "Available to Assign" banner pinned to the top (hidden at exactly
  $0.00), styled like the Credit card debt strip (14px uppercase label, 26px
  amount, rounded) on solid green with white text, no purple behind it. Over
  assigned: solid red, labelled "Over Assigned" with the amount over. The
  banner is a button that opens "Assign money" (a dialog): "Amount to add" (above
  zero; first and ready to type in since v0.71.2, as in the transaction form),
  then an envelope picker (every envelope, unused and payment envelopes too,
  each with "has $X", its Remaining). The amount is added on top of the
  envelope's Assigned (`assignFromAvailable`; refused beyond Available to
  Assign). When
  over assigned it is "Take back from an envelope" with "Amount to take back"
  (starting at the amount over; at most the envelope's Remaining), which
  returns money to Available to Assign. This month's income is on the desktop
  month summary and in the Expected income sheet.
- Plan strip (v0.55.0, `PlanStrip` in `src/views/budget/ExpectedIncome.tsx`),
  shown when the month has an Expected income or opened with a plan (as the
  plan card, decided when the month opens, so typing the first Planned does
  not push the envelopes down): shaped like the
  Available to Assign banner, under it in the same sticky area, in the
  Planned cells' colours (purple tint, purple text; orange when over). Left
  "PLANNED $X of $Y" (no "of" without an Expected income), right "$Z left to
  plan", "Over planned $Z" or "Set Expected income". On a desktop it heads
  the right panel's column, as wide as the panel (v0.67.1; beside the
  collapsed panel it takes its own width and stacks its two figures). Tapping it opens "Expected income for
  ⟨month⟩" (a dialog): "Income so far: $A of $E expected", the suggested
  amounts as one-tap buttons ("⟨last month⟩’s Expected income $X",
  "⟨last month⟩’s income $X", "Average, Sep–Nov $X"), the amount field
  with Save, and "Clear Expected income (no limit on Planned)" when one is
  set.
- Notices: "N transactions to review ($X in, $Y out) are not in Available to
  Assign yet. Review them in All accounts."; no accounts → link to Accounts; no
  groups → link to Manage → Envelopes.
- "No plan for ⟨month⟩ yet" (a dashed purple card under the notices,
  `PlanStart`), when the month opens with every Planned at $0.00: "Plan
  ⟨month⟩", which opens the steps below, and "Upload a plan CSV" (a bottom
  sheet with the plan import for this month, no month field; it closes after
  importing). The card goes once a plan is saved or uploaded, and otherwise
  stays until the month is opened again. Planned can also be typed in the
  rows without it.
- **Planning a month** (v0.74.0, `PlanMonthOverlay`, `usePlanMonth`,
  `src/models/monthPlanning.ts`; `docs/proposals/monthly-planning.md`,
  picture `docs/mockups/monthly-planning.png`): an overlay framed like the
  setup overlay, "Step N of 3 · ⟨Month YYYY⟩", with ×, Back on the left (Not
  now on step 1) and Next on the right (Save plan on step 3).
  - It opens by itself when the month on the Budget page is this month or
    later, has no plan, and an earlier month had one (`opensByItself`,
    `usePlanMonthOpen`; decided when the month comes on screen). Closed with
    Not now, × or Escape, it does not open by itself again for that month
    (localStorage `em.plan.closed.<userId>.<householdId>`, a JSON array of
    months). One overlay at a time: setup, then this, then the install offer.
  - **Step 1, Expected income:** the amount field (filled in when set; it may
    be left empty, for no limit), the suggested amounts, which fill the
    field, and "Upload a plan CSV instead".
  - **Step 2, Your envelopes:** a checkbox for each envelope by group, card
    payment envelopes left out. Selected at first: those with a Planned or
    any spending in the last planned month (`lastPlannedMonth`), those with a
    goal still to reach ("Goal by Jun 2027", "Goal: refill monthly", "Goal:
    set aside monthly"), and all of them for a first
    plan. "Select all"; "+ Add" on a group makes an envelope at once and
    selects it. Needs one selected.
  - **Step 3, Plan where it goes:** "Planned $X of $Y" and "$Z left to plan"
    (or "Over planned $Z", orange) stay pinned. "Fill amounts from"
    ⟨last planned month⟩’s plan (how it starts), Spending, Average or Blank
    replaces every amount, asking first when one was typed; Goals (v0.75.0,
    shown when an envelope has one) replaces only the amounts of envelopes
    with a goal. Each group shows
    its total; each envelope its name, due day, last month's Spent, the
    average, "★ $450.00 from Saved", its goal ("Goal $500.00 by May 2027",
    "Plan $60.00 a month", which fills in that amount and shows ✓ once it is
    reached; "Goal: refill to $600.00", "Plan $496.45") and the amount field (Enter goes to the next). The figures sit
    under the name on a phone and in columns on a desktop. Save plan needs
    an amount above $0.00 and is off while over the Expected income.
  - **Save plan** sets the Expected income, then every selected envelope's
    Planned (at $0.00 too, so it shows that month) and $0.00 for one left
    out that had a Planned (`setExpectedIncome`, `setPlannedAmounts`), and
    says "January planned: $2,505.00 in 10 envelopes". If someone else
    changed the month's plan meanwhile it asks before replacing it
    (`plannedByOthers`). If saving fails, the steps stay open as typed.
  - What is typed is kept as it is typed (localStorage
    `em.plan.draft.<userId>.<householdId>.<month>`, with the step it was on)
    until Save plan, or until the session ends (Sign out, or an account deleted
    elsewhere).
- Each group: a full-width tinted bar. Its name (with a chevron) is a button
  that collapses or expands the group's envelopes (`aria-expanded`,
  `aria-controls`); open, the bar shows no numbers; collapsed, the chevron
  points right and the bar shows "N envelopes" and the group's total left
  ("$650.33", heard as "$650.33 remaining"). Collapsed groups are kept in
  localStorage under `em.budget.collapsedGroups.<userId>.<householdId>` (per budget since
  v0.77.0; a JSON array of
  group ids; ids of deleted groups are pruned on the next save; unreadable
  storage means all open), so they stay collapsed across reloads, pages,
  months and renames; new groups start open. Collapsing saves an open
  Planned/Assigned field first. The + opens "New envelope" (+ becomes ×) and
  opens a collapsed group.
- An envelope whose goal still asks for money in today's month ends with a
  small green line, "Goal: $96.45 left to assign" (v0.75.0, any kind of
  goal), only on that month's page and gone once it is assigned.
- The group holding the cards' payment envelopes ("Credit card payments",
  found by its envelopes, so a rename keeps it; `groupOrder.ts`, v0.42.2)
  is always first, whatever its stored position, and holds only those
  envelopes: it has no +, and no "Move to…" or envelope-sheet group picker
  offers it. On a phone it sits apart in a slate-blue frame (1.5px border,
  rounded corners, 8px in from the edges, 14px above and below). Its bar is
  pale blue with blue text and chevron and a card icon after the chevron.
- "Compact rows" (phone only; in the page menu since v0.36.0, a
  `menuitemcheckbox` with a green tick when on): every envelope shows only line 1 (name, the due day and what is
  left, with Saved under what is left as a small purple "★ $X saved",
  nothing at $0.00; v0.64.1, `SavedLine`); Saved, Planned, Spent, Refunded, Short and the goal line are hidden until it is
  switched off (the sheet still shows them). Kept in localStorage under
  `em.budget.compactRows.<userId>` ("1" or "0"; unreadable means off).
- Envelope rows as in CLAUDE.md. Spent shows with a minus ("−$45.20", a true
  minus sign; "$0.00" when nothing is spent), in the cell's usual colour;
  so does every other Spent amount (the sheet's Spent field and plan line,
  the desktop month summary; `SpentAmount` in `src/views/components.tsx`).
  Envelope names are regular weight (not bold). An envelope with a due date
  shows it on line 1 after the name (v0.57.0, `dueLabel` since v0.69.0;
  `DueChip` in `src/views/budget/DueDay.tsx`): "Due 15th", every day it is
  due that month ("Due 14th, 28th"), only the next one for every week
  ("Due Fri 18th"; the last once all have passed, another month's first),
  or, in a month it is not due, the next date in lighter type ("Next Jan
  15"; nothing once a Once date has passed): small muted text, an amber
  pill while soon (screen readers hear "(soon)"); Compact rows keep it, a
  collapsed group's bar never shows it, and a desktop row shows it in the
  same place, after the name. A phone row's line 2 has
  Saved, Planned and Spent (Saved since v0.64.1, in place of the sparkly
  pill by the name: `SavedCell` in `src/views/budget/SavedCell.tsx`, solid
  purple with a small gold star once above $0.00, outlined and quiet at
  $0.00; no Assigned since v0.40.0); a desktop row adds an Assigned column.
  The envelope icon (v0.66.2) is a purple outline of an envelope, its flap
  a V from the top corners (solid with a lilac flap in v0.64.1, two green
  bills before).
  Planned and Assigned cells are buttons ("Edit
  planned amount for Groceries, currently $300.00"). Planned turns into a text
  field in place. On a phone Assigned (in the envelope sheet) opens the number pad (`PadAmount`,
  `src/views/AssignPad.tsx`): a dialog along the bottom ("Assigned for
  ⟨name⟩") with 0–9, a decimal point, delete, − and + and a green Assign key;
  the field is scrolled clear of it. Digits first type a new total, filled
  in cents first (see "Typing amounts" below); + or −
  builds an equation on the current amount ("120.00 + 50.00", "120.00 − 20.00",
  several terms allowed), shown in the Assigned field as it is typed and in the
  pad with its result ("= $170.00"). Assign saves the result (minus returns
  money to Available to Assign); × or tapping outside cancels; a refused
  amount keeps the pad open with the reason. A keyboard works in the pad too
  (digits, ., + and −, Backspace, Enter). On a desktop Assigned is typed in
  place and takes the same equations ("+50.00", "350.00 − 100.00";
  `evaluateAmount` in `src/models/amountEquation.ts`). Errors show under the
  row (in the pad for the pad) ("Only $X available to assign.", "Some is
  already spent: Assigned can go no lower than $X.", "Planned cannot be
  negative."). Edits show at once (an optimistic update) and are undone if the
  save fails. A card payment envelope shows Available to pay once, as its
  amount on the right (heard as "available to pay"), and only a Remaining
  debt cell on line 2 (v0.42.2), negative like all debt (v0.42.3).
- Pay card (v0.64.0, `src/models/payCard.ts`): in the current month, on an
  open card that owes something, when its payment envelope holds money, the
  row has a "Pay card" button on line 2 (beside Remaining debt, clear of the
  floating round + since v0.70.2; its own last column on a desktop,
  after Remaining debt) and its Available to pay is a button too; the
  envelope sheet has Pay card under "Extra paid". Each opens the
  transaction form titled "Pay card" (a dialog on a phone, over the sheet
  when tapped there; the panel on a desktop) filled in with a Transfer of
  all of Available to pay (Saved + Remaining, `cardPaymentAmount`), dated
  today, from the account on the other side of the card's latest payment,
  with that side's payee (else the first open budget checking account and
  "Payment to ⟨card⟩", `cardPaymentDefaults`), to the card. Nothing is saved
  until Save; any field can be changed first. The part held in Saved is
  released without a prompt (see Cover prompt).
- Typing amounts (decided in v0.35.0): every amount field (transaction
  amount and split lines, Planned, Assigned and its number pad, the Assign
  and Move money dialogs, Assign and Release on the envelope sheet, opening
  balance) fills in cents first, like a cash register: 1, 2, 3 shows
  "0.01", "0.12", "1.23"; Backspace shifts back ("0.12"); a typed 0 shows
  "0.00". Each part of an equation fills on its own and a minus stays put.
  Typing a period yourself switches that field to plain entry (1, 2, "."
  gives "12."), and a pasted amount is kept as pasted; emptying the field
  starts cents first again. Always on (no setting). `editEntry` in
  `src/models/amountEntry.ts`, `AmountInput` in `src/views/AmountInput.tsx`.
- Tapping an envelope's top line opens its sheet ("⟨name⟩ envelope", a bottom
  sheet; close with × or Escape):
  - the group as a small purple picker ("Group for ⟨name⟩"; choosing another
    group moves the envelope to the bottom of it, money and history included;
    a card's payment envelope shows its group as plain text) over the envelope
    name, with a pencil button to rename it
    ("Envelope name"; blur or Enter saves, Escape puts the name back; not on
    a card's payment envelope, which is named after its card). Since v0.65.1
    Enter and Escape do nothing while an IME (Japanese, Chinese or Korean
    typing) is still choosing a word, here and for group names
    (`EditableTitle` in `src/views/components.tsx`);
  - "Remaining this month" (large), plus Short if overspent;
  - "Money flow this month" (v0.40.0, a bordered list): Assigned & moved,
    Released from Saved (or, when more went the other way, Moved to Saved
    with a minus, v0.73.0), Refunded, Spent, then Remaining in bold under a
    line; each amount signed ("+$300.00", "−$187.06") in the text colour,
    so money moved out does not look like an error; released and refunded
    only when used. "Assigned & moved" because moves between envelopes are
    stored in Assigned (so it can be below $0.00 after moving released or
    refunded money out);
  - the plan line: "Spent −$X of $Y planned" with "$Z under", "On plan" or
    "$Z over" (orange), or "nothing planned this month";
  - Planned and Assigned fields (blur or Enter saves, Escape undoes the typing
    without closing; same checks as the cells; on a phone Assigned opens the
    number pad over the sheet) and Spent;
  - Due date (v0.57.0, repeats since v0.69.0, `DueDateField`; under them,
    on a card's payment envelope under its Assign form): chips for None,
    Monthly, Every few months, Weekly, Twice a month, Yearly and Once
    (radio buttons), then that kind's fields (Day; Every, Day and Next due
    in, the next months up to the period; Every, weekday buttons S–S and,
    every 2 weeks, Next due, the next date on that weekday or the week
    after; First day and Second day; Month and Day; Date, from today on),
    a line saying what was picked ("Every 2 months on the 15th: Jan 15,
    Mar 15, May 15…", `dueSummary`) and a small calendar of the month on
    screen, Sunday first, with its due days filled in and today ringed.
    Every pick is saved at once; picking a kind fills it in from what was
    there or from today (`startRule`). See §4 Envelope due dates;
  - Saved: purple with sparkles, "Move some into Saved…" (v0.73.0, while
    something is left, this month or later) and "Move some into Remaining…"
    (Release from Saved). Each opens an amount and Move in its place, and
    closes once moved. At $0.00 a quiet "Nothing saved yet" panel with only
    the first;
  - the goal (v0.44.0, not on a card's payment envelope; see §4 Envelope
    goals): "Set a goal…" opens three chips (By a date, Set aside monthly,
    Refill monthly, v0.75.0) with a line on what the chosen one does, the
    amount and, by a date, "Reach it by" (today or later) and Repeats
    (Doesn’t repeat, Every 2, 3, 4 or 6 months, Every year), with Save goal
    and Cancel. By a date starts filled in from the envelope's due date when
    that comes every few months or yearly. Once set: a ring filled to the
    envelope's money (Saved + Remaining, this month) against the goal, the
    amount, "by ⟨Mar 31, 2027⟩", "$X saved · N%", then "$Y to go · ⟨time
    left⟩" (said once, as calendar months and days: "15 days left", "3
    months, 19 days left", "due today"; v0.68.4), a note for this month
    ("Assign $X in December", "$X of $Y left to assign in December", or
    a green "✓ On track for December"), then "Then $Z a month through
    ⟨November 2027⟩" (not in the goal's own month), and Edit goal (the
    form, with Remove goal). Met: a full
    green ring with a tick, "Goal reached" and Archive goal (kept, no
    longer shown; "Set a goal…" again). Past its date unmet: "$Y short,
    date passed" (orange) with no per-period figures. Goals that come back
    have no Archive: "$200.00 a month", "$120.00 of $200.00 set aside",
    "January asks for $200.00 again"; "Refill to $600.00", "$103.55 left over
    - $400.00 assigned", "January asks for $600.00 less what is left over";
      "by ⟨Mar 3, 2027⟩ · every year", then "Ready for ⟨Mar 3, 2027⟩" once the
      envelope holds it all ("Set aside for …" in its month once the money has
      gone to the bill) and "April starts saving for ⟨Mar 3, 2028⟩". Their
      month note is the same; a monthly goal's says "$80.00 left to assign in
      December";
  - "This month's transactions": date, payee, account, this envelope's amount
    (a split shows "part of a $X split"), its tags as pills (v0.39.0); each is a button ("Edit ⟨payee⟩,
    ⟨amount⟩, ⟨date⟩") that opens the transaction edit dialog over the sheet,
    which stays open and updates after a save or delete;
  - Delete envelope (confirm: money assigned returns to Available to Assign).
    A card's payment envelope sheet shows Available to pay, "Owed −$X · Remaining
    debt −$Y" (Owed: the card's debt at the end of the month; Remaining debt:
    the part of it not set aside; both negative, v0.42.3), "Extra paid $X
    this month · $Y this year" (`cardExtraPaid`, see the info pane's EXTRA
    PAID; the year adds up its months), Pay card (see above), "Assign
    (negative to take back)", the Saved panel and how it fills, and no
    Delete.
- Moving money out of an envelope (v0.31.0): what is left on the right of a
  row (the Remaining column on a desktop) is a button ("Move money from
  ⟨name⟩: $X remaining") when some can be moved, and opens "Move money" (a
  dialog): "Move from ⟨name⟩", how much can be moved, "Amount to move"
  (starting at all that can be moved; first and selected, so typing replaces
  it, since v0.71.2), then a "Move to" picker ("Saved, in ⟨name⟩" first, v0.73.0, which leaves
  Assigned as it is; then Available to Assign, then
  every other envelope, payment envelopes included, each with "has $X").
  Moving lowers this envelope's Assigned and raises the other
  envelope's (`move_between_envelopes`), or returns the money to Available to
  Assign. At most `movableFrom` (`budgetMath.ts`): Remaining, so it stays
  at $0.00 or more ("You can move at most $X."). Refunds (v0.38.0) and
  money released from Saved (v0.40.0) move like Assigned money, so an
  envelope can pass them on even if Assigned goes below $0.00: in a new
  month, release last month's leftovers from Saved, then move them. Only in this month
  and later (`canMoveIn`; a past move would change the Saved carried into
  later months) and never out of a card's payment envelope; there, and at
  $0.00, the amount is not a button.
- "Show N envelopes not used this month" toggle when some are hidden.
- **Desktop** (see Desktop layout):
  - One purple band, pinned to the top, holds the month picker (left).
    Since v0.67.1 the Available to Assign banner (same rules) heads the
    envelopes' column under the Credit card debt strip, as wide as the
    tables, and stays pinned under the band while they scroll (the column
    heads pin under it); the notes (to review, the plan card) follow it.
    The plan strip and the panel share the right column, pinned together.
  - Envelopes are a table with a sticky column head (Envelope, Saved,
    Planned, Assigned, Spent, Remaining; Saved since v0.64.1): one line per
    envelope (name, then the cells without their labels, Saved in purple
    and quiet at $0.00, then what is left). The card
    payments group is not in this table (v0.42.2): it is its own box above
    it, a 1.25rem gap between, with a blue border and its own sticky head
    (Card, Available to pay, Remaining debt); collapsed, its total sits
    under Available to pay. Group bars show their total under Remaining when
    collapsed and the + in the last column. Refunded and Short sit on a line
    below, under the cells. The goal line
    ("Goal: $96.45 left to assign", v0.75.0) is last, under the name.
  - Clicking an envelope's name shows it in the panel instead of a sheet
    (highlighted row, `aria-expanded`): the sheet's content without its
    handle; × goes back to the summary. Tapping one of its transactions
    puts the edit form in the panel ("‹ Back to ⟨envelope⟩", Save, Cancel,
    Delete and cover prompts all return to the envelope).
  - With no envelope chosen the panel shows the month at a glance (display
    only): Income, Assigned, Spent and In Saved (`totals` of the month), then
    lists of envelopes "Spent over Planned" ("$X over"), "Short" and "Card
    debt not covered" (negative, v0.42.3; `monthWatchList` in `envelopeDetail.ts`; each opens
    its envelope), and "Choose an envelope to see its details here."

### Accounts

Accounts and Activity became one page in v0.29.0
(`src/views/pages/AccountsPage.tsx`, `AccountView.tsx`,
`src/views/transactions/`). A visually hidden "Accounts" heading; rows run
edge to edge. What is open lives in the URL (see App shell), so Back closes
it and a reload keeps it. Opening something starts at the top of the page;
the list comes back where it was scrolled.

**The list** (nothing open):

- No month band (v0.62.0). On a phone, Add account in the page menu (v0.36.0;
  before, a button under the open accounts) opens "Add an account" in a sheet: Checking / Credit card / Tracking choice, Account
  name, "Opening balance" (checking, tracking) or "Amount owed on the
  opening date" (card), Opening date (default today); a card shows a short
  explanation of its payment envelope, a tracking account one of standing
  alone (a loan is entered as a negative balance). Adding closes the sheet. The card debt strip
  comes first.
- An info box (v0.62.0, "All accounts figures", the info pane's tint, edge
  to edge, not pinned) with the same figures as All accounts' pane: today's
  balances, the month picker (‹ OCTOBER 2026 ›, links to
  `#accounts/YYYY-MM`) and the month's money in and out (see All accounts
  open).
- "All accounts" (a link, "Open All accounts…", with "Every transaction,
  every account" under it), then the accounts.
- Then groups (`groupAccounts` in `src/models/accounts.ts`): CHECKING,
  CREDIT CARDS, TRACKING (tracking accounts, see below), each
  a tinted bar like Budget's groups, empty ones left out; accounts by name.
- An account row is a link ("Open ⟨name⟩, balance $X"), at least 48px tall:
  name (15px, 800) on the left, balance (20px, 800, tabular; red when
  negative, so a card shows what it owes as −$X) on the right. Balance =
  opening balance plus every transaction (`accountBalance`).
- Closed accounts are hidden behind "Show closed accounts (N)" at the bottom
  (not remembered); their transactions still show in All accounts.
- Empty: "No accounts yet. Add your checking account with Add account in
  the menu (top right)."

**Tracking accounts** (v0.34.0): an account added as Tracking is stored as
`type = 'checking'`, `on_budget = false` (`accountFromKind` / `accountKind`
in `src/models/accounts.ts`). It stands alone: its opening balance and
transactions never count toward Available to Assign, the to-review counts,
All accounts (rows, In / Out, Balance today) or card debt. Its transactions
have no envelope, are never Income and never transfers (the database, the
memory store and the form all enforce it); income rules skip it. Opened, it
works like any account (figures, Import CSV, search, reconciling) except:
no To review list and no amber "Uncategorized" labels; a row shows its
notes (memo) where an envelope would be on a phone; search offers only
"Not reconciled" and no Envelope sort; the desktop panel explains
what a tracking account is instead of To review. Imported rows arrive as
plain transactions, matching typed ones as usual. Closing still needs a
$0.00 balance.

**An account open** (`#accounts/<id>`):

- No month band (v0.62.0): the card debt strip, then a
  purple "← Accounts" link ("Back to accounts", to the list; a solid pill,
  `.back-link`, outside the pane, scrolling away; v0.51.2), then
  the info pane, which scrolls away with the page except today's balances
  (since v0.62.1: Current Balance and Available Balance, or the pane's
  other today figures, stay pinned to the top while the list scrolls, with
  the search and sort row and the bar of selected rows right under them;
  Opening Balance is pinned with them since v0.71.1; the month scrolls
  away; collapsed, the one balance
  stays): an
  edge-to-edge `#F3EEF8` band, no frame around it.
  - Line 1: the account name
    (`<h2>`; "Closed" tag on a closed account), and a pencil (44×44, "Edit
    ⟨name⟩") on an open account.
  - Figures (`accountFigures` in `activity.ts`, display only; label 9px
    uppercase, written in Title Case since v0.42.1, amount 15px 800),
    three columns, in two parts (v0.62.0): today's balances, then the
    month picker and the month's figures under it.
    Today: OPENING BALANCE (as entered, signed; a card shows it too since
    v0.62.0; first since v0.71.1); then CURRENT BALANCE on a checking account or card, as the bank
    names it (v0.42.1), RECONCILED on a tracking account (opening balance
    plus reconciled transactions); then AVAILABLE BALANCE on a checking
    account and CURRENT BALANCE on a tracking account (every transaction,
    any date; none on a card). Since v0.71.1 all of them share one
    line when they fit, else the last wraps under, and all stay pinned.
    The month picker (`PaneMonth`, v0.62.0, in place of the month band):
    ‹ OCTOBER 2026 › (44px buttons, "Previous month" / "Next month", the
    month announced; centred, the arrows beside the month since v0.66.1).
    Since v0.66.1 it heads a box with the month's figures
    (`.pane-month-box`: white, a 1px lilac border, 14px corners, set 8px
    in from the pane's sides, a thin line under the picker), which sets
    them apart from today's balances above and the search below; the
    Accounts list's info box has the same box. It keeps the
    account open and changes only the figures under it, never the list.
    The month's figures: MONTH START (every transaction dated before the
    month's first day: `accountBalance` with `before`), MONEY IN (green)
    and MONEY OUT (red): every inflow and outflow of the account dated in
    it, transfers included (card payments are a card's money in) since
    v0.42.3, a split once at its full amount, transactions to review
    included. A card adds TOTAL OWED: its balance at the end of the month
    (every transaction dated up to the month's last day, `monthEnd`),
    negative as all debt is (v0.42.3), and EXTRA PAID (`cardExtraPaid` in
    `budgetMath.ts`, rule revised in v0.42.3): money in beyond money out
    in the month, i.e. what paid down the debt, never below $0.00 (a month
    with more out than in is $0.00, nothing carried). Month start plus the
    month's net activity is the next month's start.
  - The latest bank statement (v0.66.0, `statementStatus` /
    `statementLine` in `statements.ts`), under the month's figures, while
    the account has one: green "✓ Matched the bank at $X on Oct 31, 2026"
    (a card's as "$X owed"), or amber "! No longer matches the statement
    of Oct 31, 2026 ($X): off by $Y" once a later edit changed the
    reconciled balance on its date. Kept until it matches again or is
    undone.
  - "Reconcile" and "Import CSV" (an open account only; centred, each
    with its icon, since v0.71.1; on a desktop they are in the panel
    instead). Reconcile (v0.66.0,
    `StatementReconcile.tsx`, `useStatementReconcile`) opens one sheet (the
    panel on a desktop, "Reconcile ⟨name⟩"): the latest statement's line
    with Undo this statement (only the latest; confirmed; its rows stay
    reconciled); Statement end date (today to start) and Ending balance on
    the statement (a card: Amount owed on the statement, positive);
    Statement, Reconciled and Difference (statement − reconciled, green at
    $0.00); then "Not reconciled yet (N)", the account's rows not
    reconciled and not voided dated on or before the end date, newest
    first, each a checkbox with date, payee and amount, and Select all /
    Deselect all. Selecting updates Reconciled and Difference at once (nothing
    is saved yet). Finish is enabled only at a $0.00 difference and saves
    the selection and the statement together (`finish_statement`); Cancel
    saves nothing. No adjustment transaction is ever offered. A date before
    the account opened, or not after its latest statement, shows why
    under the fields and offers no rows. Rows already reconciled count by
    themselves. Under the figures (v0.68.0, `statementHints` in
    `statements.ts`, display only until a button is tapped): reconciled
    rows dated after the end date, which the statement leaves out and which
    are usual since imports mark rows reconciled (v0.73.1) ("N reconciled
    transactions after ⟨day⟩ (±$X) belong to a later statement, so they
    aren't counted in this one.", Show them, Mark them unreconciled); and,
    while the difference isn't $0.00, "Could it be…": at most 3 sets of one, two or three rows that close it
    exactly, fewest first, either unselected rows (Select it/them) or rows
    reconciled since the latest statement that may be marked by mistake
    (Mark it/them unreconciled; rows a finished statement matched are never
    offered), searching the newest 400 rows of each; a counted row whose
    sign, if backwards, would explain it; and, only when nothing else does,
    that the difference divides by 9, as two swapped digits do. With none,
    "No row explains the difference". Import CSV opens
    the bank import already set to this account (no account picker) in a
    sheet with Close.
  - Collapsed (v0.36.0, phone, "Collapse info pane" in the page menu): line
    1, then only the headline balance on one line (AVAILABLE BALANCE,
    CURRENT BALANCE on a tracking account, BALANCE TODAY on All
    accounts); the other figures and Import CSV are hidden. A card shows
    line 1 alone since v0.66.1, with what it owes today (its balance,
    every transaction, as its row on the list; red, 17px 800, screen
    readers hear "Owed today") after the name, under it when the name is
    long; no month picker, so nothing of the pane stays pinned. Kept in
    localStorage under `em.accounts.paneCollapsed.<userId>` ("1" or "0";
    unreadable means open), for every account.
- Search and sort (since v0.33.0, `TransactionSearch.tsx`,
  `transactionSearch.ts`, display only), pinned under today's balances
  with the selected-rows bar under it (the rest of the pane scrolls away,
  v0.62.1), on the pane's tint: one
  field ("Search transactions", a magnifying glass); on a desktop also a
  "Sort by" and an "Order" menu beside it (on a phone the sort is in the
  page menu).
  Typing filters at once by payee, memo (every word, any case, any order),
  a transfer's "From → To" accounts, or an amount in or out ("45" is
  $45.00–$45.99, "45.2" is $45.20–$45.29, "45.20" or "$45" exactly; a
  split's parts count). It also drops down, like the envelope picker, the
  kinds (Uncategorized, Income, Transfer, Card credit, On card debt,
  Not reconciled),
  the tags the list's rows carry (under "Tags", v0.39.0) and
  then envelopes by group that the list has, each with "N
  transactions" (counted alongside the other chip; only choices that keep
  a row and are not chosen), and last "Search “…” in payee, memo and tags"
  (typed words also match tag names).
  Enter takes the highlighted line: an envelope whose full name was typed,
  else the text search. Choosing makes a purple chip ("Remove ⟨name⟩
  filter"; Backspace in the empty field removes the last one) and keeps
  only transactions matching every chip; typing then searches within them.
  Chips stack across groups (`addFilter`): what a row is (one envelope,
  or Uncategorized, Income, Transfer, Card credit or On card debt; a new one replaces the
  old), Not reconciled (`ActivityRow.reconciled` false) and any number of
  tags ("Tag: ⟨name⟩"; a row must carry every one). Chips wrap
  inside the field when they do not fit. While searching,
  "N matches · ±$X" shows under the field (a split counts only the chosen
  envelope's part, which is highlighted in its open split), the To review
  card steps aside (the desktop panel keeps it), an ✕ clears text and chips, and an
  empty result reads "No transactions match.". Sort (v0.36.0: a sort and
  an order, `Sort` in `transactionSearch.ts`): Date (the default, newest
  first; month and day headings kept, day nets from the matches), Name
  (payee), Amount (by size, sign ignored), Envelope (a split by its first
  part), Income/expense (money in, then money out), each Ascending or
  Descending; the others give one list without headings, each row's date
  under its payee. Choosing a sort starts it in its own order (Date and
  Amount descending: newest, largest; Name, Envelope and Income/expense
  ascending: A–Z, money in first), and Order then turns it round. Ties stay
  newest first either way. Search and sort start over when another account
  (or All accounts) opens and stay when the month changes; they are not in
  the URL. All accounts has them too since v0.62.0, over every budget
  account.
- The To review card for this account only (as on All accounts).
- Every transaction in the account, any month, newest first
  (`accountHistory`): a month divider ("OCTOBER 2026", 12px, purple, an
  `<h2>`) above each month, then day headings (`<h3>`, "FRI DEC 12, 2025"
  when not this year) whose net leaves transfers out. Since v0.36.0 a day
  heading is a button (`aria-expanded`, a chevron) that folds its day to
  the heading and net or opens it again; "Collapse all dates" in the page
  menu folds every day (tapped days then open one by one) and "Expand all
  dates" opens them all. Folds are not remembered and start over when
  another account (or All accounts) opens. All accounts' day
  headings fold the same way. Rows as on All
  accounts without the account line, except a transfer's "From → To"; a
  transfer is signed by its side in this account and edits its money-out
  side. Changing the month does not change or reload the list.
  Empty: "No transactions in ⟨account⟩ yet."
- The pencil opens "Edit ⟨name⟩" in a sheet (focus returns to the pencil
  when it closes): Save changes, Cancel, and Close account at the bottom
  (confirm; only at $0.00), which returns to the list. Edit keeps the type;
  the opening date cannot move past the first transaction. Saving updates
  the pane at once.

**All accounts open** (`#accounts/all`, the old Activity page; every month
since v0.62.0):

Mockup: `docs/mockups/activity-screen.html` (from v0.21.0; the account
picker it shows is gone).

- Under the "← Accounts" link, the info pane has "All accounts" and
  display figures from `activityMonth` and `activityBalance`, not Available
  to Assign, laid out like an account's (v0.62.0, `AllAccountsTotals`).
  Today: BALANCE TODAY: opening balances plus everything dated today or
  earlier, whatever month is shown (`accountBalance` with `through`), to
  compare with the bank; then without a card RECONCILED (opening balances
  plus reconciled transactions), or with a card CASH and CARD DEBT (the
  balance is cash minus card debt, so it can be negative; debt negative
  since v0.42.3). Then the month picker, and MONEY IN (green, "+$X") and
  MONEY OUT (red, "−$X") for the month, dated in it, budget accounts only,
  voided left out, a split once, transfers left out (their sides cancel).
  No pencil or import.
- "No accounts" notice, then the "To review" card when anything waits (from
  any month): totals in and out, rows (tap to edit), "Mark as Income" on
  non-card inflows, "Apply income rules (N matches)", "Mark all N inflows as
  Income" (confirm), link to Manage → Income rules.
- The search and sort row, as on an open account (v0.62.0).
- Every transaction in every budget account, any month, newest first
  (`allAccountsHistory`), under month dividers as on an open account; days
  have a tinted heading ("THU OCT 15", an `<h3>`) with the day's net on the
  right (signed; transfers left out, so $0.00 for a day of only
  transfers). Within a day, newest first. Changing the month does not
  change or reload the list (nor its selection, folds or open splits).
- Empty: "No transactions in any account yet."

**Both lists:**

- 100 rows at first (`firstRows`); "Show N more (M left)" (full width, 44px)
  adds 100 more and disappears when everything shows. Everything is already
  loaded, so a page is a slice of one sorted list: no rows repeat or go
  missing when one is added between pages. A split is one row (its parts
  come with it); a day cut short keeps its heading and full net, and the
  next rows continue under it. Edits keep the rows shown and the scroll
  position. A different account (or All accounts) starts at 100.
- Row (grid 22px | 16px | payee | envelope | 84px): a checkbox ("Select
  ⟨payee⟩, ⟨amount⟩"); a bank icon (`role="img"`): grey outline "Not
  reconciled", green and filled "Reconciled" (imported or typed makes no
  difference; there is no third, "cleared" state, decided 2026-12-10);
  payee over account and the row's tags (small coloured pills, alphabetical;
  a transfer shows its side's tags, both sides' on All accounts; v0.39.0)
  (a button, "Edit ⟨payee⟩, ⟨amount⟩, ⟨account⟩, tagged ⟨tags⟩", that
  opens the edit dialog; the payee is regular weight, bold
  only while the row is to review; the amount is always bold); the envelope,
  Income, Transfer, Card credit, On card debt (v0.61.0), or Uncategorized
  (amber label); the amount
  ("−$X" red, "+$X" green, a transfer the same by its side in the open
  account, or on All accounts by the side it is shown from, usually "−$X"; a
  split's parts the same). Closed accounts keep their name.
- Selecting rows (reconciling): a selected row is highlighted. While any is
  selected, a purple toolbar ("Selected transactions") sits under the info
  pane, in two rows (v0.62.2): first "N selected", their total (signed) and
  × to clear (top right); a faint line and some space (v0.68.2) part it from
  the tools below, so × is not mistaken for Delete under it; then its tools, centred, each a small icon over one word, on
  the purple with nothing behind them (the word underlines on hover and
  while Tags is open): Reconcile ("Mark reconciled" to screen readers, when
  one is not), Unreconcile ("Mark unreconciled", when one is), Tags, and in
  an open account Envelope ("Put in an envelope", not on a tracking
  account) and Payee ("Change payee", both v0.67.0), Date ("Change date"),
  Move, Merge (from two selected rows, v0.63.0) and Delete. As many as fit stay
  on that one line in that order; the rest go under a More button after
  them, whose list shows their full names and
  drops down under it (closed by choosing, Escape or a tap outside; arrow
  keys move in it). How many fit is `fittingCount` in
  `src/models/toolbarFit.ts`, measured again when the width changes. The
  count is announced (`aria-live`). Tags (v0.39.0, `tagSelected` in
  `useAccountView`) opens a row of every tag under the bar, each marked ✓
  (every selected row has it), – (some do) or + (none do); tapping one adds it
  to every selected row, or takes it off them all when every row has it
  (`tag_transactions`), and the rows stay selected. "New tag" + Add creates a
  tag and puts it on them. Marking saves in one step (`setReconciled`) and
  clears the selection. A split is selected as a whole. A transfer stands for its
  side in the open account, or both sides (adding $0.00) on All accounts; it
  shows reconciled when every side it stands for is. Opening something else
  clears the selection; changing the month does not (v0.62.0). Reconciled is only a
  mark: it changes no budget math and does not stop editing. Mark
  unreconciled asks first when a finished statement covers a selected row
  (v0.66.0, below).
- Changes to a reconciled statement's rows (v0.66.0, warn, never lock): a
  transaction is covered by a statement when it is reconciled, not voided
  and dated on or before a statement of its account (`coveringStatement`
  in `statements.ts`; named by the earliest). Saving the transaction form
  with a new date, amount or account or with Reconciled off (either side
  of a transfer), deleting it, Mark unreconciled and Import CSV matching a
  bank row to it each ask first ("This was reconciled with the statement
  of Oct 31, 2026. Change it anyway?"; `statementWarning`). Change date,
  Move, Delete and Merge show the same in their dialog as a note
  (`statementNote`). Payee, memo, envelope and tags never ask. To review rows
  have no checkboxes. While a search or chip hides some rows, the count,
  total and Mark reconciled cover only the selected rows shown, and selecting
  then drops hidden selections, so nothing out of sight is ever marked.
- Batch actions (v0.54.0, `src/models/batchEdits.ts`, an open account
  only, not a closed one): the bar also offers Change date, Move (when
  another open account of the same kind exists: checking, card or
  tracking) and Delete; since v0.67.0 also Envelope (not on a tracking
  account) and Payee. Each opens a dialog (`BatchDialog`, named by its
  heading: "Put in an envelope", "Change the payee", …; a sheet on a phone,
  the right-hand panel on a desktop since v0.68.1, as Merge does) with the new date, the account to move to, an envelope
  (`EnvelopePicker`, "has $X" this month, never a card's payment
  envelope) or a payee (`PayeePicker`, saved payees suggested). Change
  date, Move and Delete change only basic transactions: never a transfer
  or a split; Move only typed-in ones (no import key) dated on or after
  the target opened; Change date never before the account opened.
  Envelope puts the whole amount of each row in the one envelope,
  replacing any envelope it had (outflows, and inflows as refunds); it
  leaves out transfers, splits, card credits, Income and purchases on
  card debt. Payee sets one name (trimmed, 1 to 200 characters) on every
  selected row, a transfer's side in this account (never the other side)
  and a split as a whole too; the name joins the saved payees. Selected
  rows an action leaves out are listed, each with a sentence saying why
  (v0.67.0, `batchExclusion`: "Can’t include this transfer because it
  moves money between your own accounts, so it never takes an
  envelope."), and "Deselect these N rows"; nothing is skipped quietly. The batch never prompts to cover: when it would leave an
  envelope further below $0.00 (Remaining, or a later month's Saved after
  its release) or the budget further Over Assigned, in any month
  (`batchShortfalls` in `budgetMath.ts`), the dialog says so ("Groceries
  would be $12.40 short in October 2026") with "Deselect the N rows causing
  this" (the rows taking money from it in that month or earlier).
  Confirming is possible only once nothing is listed. Delete takes imported
  rows too and says importing that file again won't bring them back (v0.72.0). Each saves in one all-or-nothing step (`delete_transactions`,
  `move_transactions`, `redate_transactions`, `set_transactions_envelope`,
  `set_transactions_payee`), clears the selection and shows a notice ("3 rows
  put in Groceries", "Payee set to Corner Market on 3 rows").
- Merge duplicates (v0.63.0, `src/models/transactionMerge.ts`,
  `docs/proposals/merge-transactions.md`, an open account only): selected
  rows that are one transaction recorded more than once (typed in and
  imported, or imported twice) become one. Merge on the bar shows once two
  or more are selected and opens "Merge duplicates" (`MergeDialog`; in the
  right-hand panel on a desktop, v0.68.1): "Kept"
  (payee, signed amount, date, what it will be given and where it came
  from: From the bank, Typed in or Transfer, plus its memo) and "Merged
  into it" (the others). Rows merge only in one account, with exactly the
  same amount, at most one of them a transfer, and when the rows given
  something agree (the same envelopes and amounts, or all Income, or all
  on card debt; a transfer only with rows given nothing); otherwise the
  dialog says why and Merge stays disabled. The one kept is a transfer,
  else an imported row, else a typed one (latest date, then smallest id);
  it keeps its date, amount, import key and transfer link and takes what
  the others were given, payee and memo from a typed row when it came from
  the bank (a transfer keeps its own), every tag (at most 20) and the
  reconciled mark if any had it. The others are voided
  (`transactions.voided`): they leave every list, count toward nothing,
  lose their envelope, Income, card debt mark and tags, and keep their
  import keys, so the next import never adds them again. Like the batch
  actions it never prompts to cover: a merge that would leave something
  short (`batchShortfalls`) is refused until more is assigned. Saved with
  `merge_transactions`, all or nothing; the selection clear. A merge cannot be
  undone in the app.
- A transfer is one row: its money-out side's date and payee, "From → To".
- A split shows a "Split (N)" pill (`aria-expanded`, "Close/Open split for
  ⟨payee⟩", chevron) instead of an envelope, and its parts underneath (dashed
  top border, "↳ ⟨envelope⟩", envelope, signed amount). Every split starts
  open; closing is kept until something else opens.

**Desktop** (see Desktop layout):

- No month band (v0.62.0): the card debt strip at the top, the month picker
  in the info box or pane. The panel pins to the top of the page.
- The list: in a card on the left; the panel on the right holds "Add an
  account" ("No accounts yet. Add your checking account on the right."); no
  - Add account button.
- The list: the info box sits at the top of the card, above All accounts.
- Something open: the info pane (scrolling away except today's balances,
  which pin to the top with the search and sort row and the selected-rows
  bar under them, v0.62.1; the right panel stays pinned beside them, short
  enough to stay so at the end of the page), the search and sort row, the selected-rows bar and the rows sit in a
  card: checkbox | bank icon | payee over account
  | envelope | memo (muted, cut short with …) | amount; a split's parts line
  up below.
- The panel shows the To review card (same content and buttons; "Nothing to
  review…" when empty) until something is chosen: a transaction (in the
  list or in To review; the row is highlighted), the pencil ("Edit ⟨name⟩",
  focus returns to the pencil after), Reconcile ("Reconcile ⟨name⟩") or
  Import CSV ("Import CSV into ⟨name⟩"). "‹ Back to To review", Save, Cancel and Delete return to To
  review; closing the account returns to the list.
- Add transaction opens the form in the panel (see above), starting in the
  open account.

### Transaction dialog (add and edit)

Fields: Outflow/Inflow, Amount (> 0), Payee, Envelope, Account, Date (default
today), Memo, Tags, Reconciled. The chosen Outflow or Inflow button is
tinted pale red or pale green with red or green text (v0.53.1, display
only). Reconciled (v0.53.0) is a small on/off
switch (`role="switch"`, green when on) for the same mark as Mark
reconciled: off for a new transaction, showing the saved mark when editing
(a transfer's switch is this side's only; a new other side starts off).
Adding (dialog or desktop panel), Amount has the focus
with its text selected, ready to type (v0.44.1; `focusMarked` in
`src/views/focusMarked.ts`); in a tracking account there is no Envelope and Memo is called
Notes. Adding, the Account picker lists every open account (budget accounts,
then tracking ones; choosing a tracking account drops the envelope), and a
new transaction starts in the open account, else the first open budget
account. Editing, it lists only tracking accounts for a tracking account's
transaction and only budget accounts otherwise, so a saved transaction never
moves between the two. Then Save (adding) / Save
changes, Cancel, and (editing) Delete transaction / Delete transfer (for one from a
bank file, the question adds that importing that file again won't bring it back).

Payee (v0.45.0, `PayeePicker`): free text (≤ 200 characters) whose saved
payees drop down under it (a combobox, "Suggestions") once something is
typed: up to 8 names containing the text, ignoring case, those starting
with it first, then the most used (by how many transactions carry the
name), then A–Z; a name exactly as typed is left out (`suggestPayees` in
`src/models/payees.ts`). Tap one, or use the arrows and Enter; nothing is
highlighted at first, so Enter saves the form as usual. Escape closes the
list only. Picking a payee fills only the Payee field (no envelope,
direction or amount). Saving lists a new payee (see the trigger in §3);
imported bank descriptions are not listed until edited in the form.

Envelopes are chosen with the envelope picker (`EnvelopePicker`, used for the
Envelope field, split lines, the cover prompt and the Assign dialog): a text
field (a combobox) whose matches drop down under it, grouped under their group
names, each with "has $X" on the right. Every typed word must start a word of
the envelope's name or group, in any order ("car ins"; `matchOptions` in
`src/models/envelopeSearch.ts`). Tap a match, use the arrows and Enter, or type
the full name (Enter or leaving the field picks it); anything else puts the
choice back. Escape closes the list only. Pressing the list anywhere but a
match (its scrollbar, a group name) keeps it open (v0.68.1), so it can be
scrolled with the mouse. The chosen envelope shows its "has
$X" in the field, which leaves room for it so a long name ends in "…"
(v0.42.0); split lines and the cover prompt's lines are too narrow, so they
show it only in the list.

Envelope choices: Uncategorized; Income (to Available to Assign) — disabled for
outflows; Split across envelopes; Transfer — needs two open budget accounts
(tracking accounts are never offered as the other account); then each
group's envelopes (payment envelopes excluded), each with "has $X", its
Remaining in the month of the form's Date as the
Budget page shows it now (before this save; `useEnvelopeRemaining`). The split lines' envelope
choices show the same amounts. On a credit card with Inflow,
only "Card credit (lowers what you owe)" and Transfer are offered (so card
purchases can be split, card credits cannot).

Put on card debt (v0.61.0): on a credit card with Outflow, a switch above
Envelope. On, it hides Envelope (the purchase has no envelope) and notes
that no envelope pays for it, it adds to what the card owes, and a tag and
memo should say what it was for. Switching to Inflow or another kind of
account turns it off. Saved, the purchase is not to review and shows "On
card debt" on Accounts; nothing else changes (CLAUDE.md → Credit cards).
When the cover prompt cannot cover a card purchase, it says to go back and
turn this on (instead of saving it as Uncategorized).

Split shows lines of envelope + amount (positive; the transaction's direction
applies to every line), starting with two (the envelope already chosen fills
the first). "+ Add line" (up to 50), × removes a line (at least two stay),
a live "$X left to split" / "$X too much" / "Adds up", and "Put the rest in the
last line". Saving needs the lines to add up, each line an envelope and an
amount above $0.00, and no envelope twice (`src/models/splits.ts`). Picking a
single envelope (or anything else) again undoes the split. Editing a split
loads all its lines.

Tags (v0.39.0, `TagPicker` in `src/views/Tags.tsx`): the chosen tags as
pills with × ("Remove tag ⟨name⟩"), and a field (a combobox) whose matches
(tags whose name contains the text, alphabetical, chosen ones left out)
drop down under it. Tap one, or use the arrows and Enter; Enter on a name a
tag has picks it. Typing a name no tag has offers "Add tag “⟨name⟩”", which
saves the tag at once (in the first colour no tag uses yet, grey last;
`nextTagColor`) and adds it. The list closes after each pick; Backspace in
the empty field takes the last tag off. At most 20 tags; the field hides
at 20. A transfer's tags are the edited side's only: the other side keeps
its own (`planTransfer` never copies them).

Transfer adds "To account" (outflow) / "From account" (inflow), an "Other side"
choice when there are candidates (bank rows up to 31 days away, "Keep …", "Add a
new transaction instead"), and a note saying what will happen ("Links to the
⟨account⟩ transaction on DATE (PAYEE), so it is not added twice.", "Also adds
the matching inflow in ⟨account⟩.", "Also updates the ⟨account⟩ side.").

### Manage

Named Settings until v0.46.0 (`src/views/pages/ManagePage.tsx`; list
redesigned in v0.52.0). A list of options, each opening its own page at its
own address (`#manage/tags`). The page shows no title or introduction (its
"Manage" heading is for screen readers only). Over the list, after the
Credit card debt strip, a greeting in large type: "Hi, ⟨display name⟩", or
"Hi, ⟨email⟩" when no display name is set (`greeting` in
`src/models/signInDetails.ts`).

- Groups, each a small uppercase heading over a rounded list. Every option
  is a row with an icon, its name, one short line saying what it does, and
  a chevron:
  - **Settings:** Appearance ("Light, dark or match this device", v0.48.0:
    Match system, Light or Dark, and the theme colour since v0.49.0; see
    §8), Install on Phone ("Put EnoughMoney on your home screen",
    v0.68.5, below), Account Info ("Your display name, email and password", below),
    and Sign Out
    ("Leave EnoughMoney on this device", a button with no chevron; a
    phone also has it in the page menu).
  - **Budget:** Budgets (v0.77.0, Household under Settings before; its
    line is the open budget's name; below), Envelopes (`#manage/groups`, "Add, rename and order groups
    and envelopes"), Import Envelope Plan ("Upload Planned amounts for a
    month"), Backup ("Save all your data to a file"), and Restore from
    Backup ("Make a new budget from a backup file"; no longer red, since it
    replaces nothing, v0.77.0).
  - **Transactions:** Payees ("Names suggested when you add a
    transaction"), Tags ("Labels for your transactions"), Income Rules
    ("Mark matching deposits as Income").
  - **Information:** About EnoughMoney ("What the app is for"; a short
    page saying what the app is, with a link to enoughmoney.app and the
    version), Getting Started ("Setting up a budget, step by step";
    v0.70.0, `GettingStartedHelp` in `src/views/GettingStartedHelp.tsx`:
    the steps in order, from setting a password through the setup overlay
    to assigning and installing, each with a
    phone screenshot from `public/help/`, made by `npm run
help:screenshots` from `help-screenshots/shots.spec.ts` on the memory
    store; since v0.76.0 it links to the full guide on the landing site,
    `/getting-started.html`, for everything after setup), Give Feedback ("Report a problem or suggest an idea";
    v0.47.0), and Version with the version number (not a link).

Bank CSVs are imported from each account (Accounts → Import CSV, §6); Manage
has no Import transactions since v0.46.0.

**Install on Phone** (`#manage/install`, v0.68.5, `src/views/InstallApp.tsx`,
display only; which case shows is `installHelp` in `src/models/installHelp.ts`):

- Running from the home screen already (or just installed): "EnoughMoney is
  installed on this device" and nothing else.
- The browser offers installing (Chrome on Android or a computer, the same
  offer as the header's Install button): an Install EnoughMoney button.
- An iPhone or iPad (whose browsers never offer it; an iPad asking for the
  desktop site is told apart from a Mac by touch): Safari's steps, Share,
  Add to Home Screen, Add.
- Anything else: the steps for iPhone or iPad and for Android (Chrome's
  menu, Add to Home screen, Install).

**Install overlay** (v0.70.0, `src/views/InstallOffer.tsx`, display only;
`installOffer` in `src/models/installOffer.ts`): the first time the app
opens on a device with a budget set up (never over naming it or over the
setup overlay, after Finish or Cancel setup, nor over the steps for
planning a month), a sheet
"Install EnoughMoney" offers Install (the browser's offer, phone or
computer) or, on an iPhone, iPad or an Android browser with no offer, "Show
me how", which opens Install on Phone; Cancel closes it. A computer with no
offer gets none. Closing it in any way is remembered per device (one
localStorage key, not per user), so it never shows there again; Install on
Phone stays. The UI tests start with it seen
(`scripts/installOfferSeen.ts`).

**Account Info** (`#manage/account`, v0.52.0, `src/views/SignInSettings.tsx`;
the old `#manage/password` and `#manage/email` open it) shows four cards
one under another: Display name, Change email, Change password and Delete
account.

- **Display name:** one field (at most 50 characters) and Save name. It is
  what Manage greets the user by; trimmed with runs of spaces made one
  (`cleanDisplayName`), and empty removes it. It is kept with the sign-in
  in Supabase Auth's user metadata (`display_name`), not in the household,
  so other members never see it and Backup does not carry it. Saved, it
  says "Your display name was saved." and the greeting changes at once.

Change password and Change email (v0.51.0, checks in
`src/models/signInDetails.ts`) both ask for the current
password, which the store checks by signing in with it again (wrong:
"Your current password is not right."), so an unlocked device is not
enough to take the account over.

- **Change password:** Current password, New password
  (at least 12 characters) and Confirm new password, like Choose a password
  (`checkNewPassword`), and not the same as the current one. Saved, the
  fields clear, every other device signed in as this user is signed out
  (`signOut({ scope: "others" })`), and it says "Your password was changed.
  Other devices signed in as you are signed out."
- **Change email:** New email and Current password. The
  email is trimmed and lower-cased, and must look like an email and differ
  from the current one (`checkNewEmail`). One account per email: Supabase
  Auth refuses an email another account uses, and the app says "Another
  account already uses that email." Otherwise Supabase emails a link to
  both addresses and the page says to open each; until both are opened the
  old email still signs in (see Sign in). The household's data does not
  store the email, so nothing else changes.
- **Delete account** (v0.79.0, `src/views/DeleteAccount.tsx`,
  `src/models/deleteAccount.ts`, `docs/proposals/delete-account.md`):
  "Delete account…" opens the form in the page's place. "Name your budget"
  offers it too, for someone with no budget. Each budget has a box:
  - one of theirs alone is deleted: Save a backup, and its name to type;
  - one of theirs that is shared: "Give it to ⟨email⟩" for each member or
    "Delete it for everyone" (with the same Save a backup and name), nothing
    chosen beforehand;
  - someone else's: they leave it, and it stays for the others.

  Then Your password and "Delete my account for good", off until every budget
  has its choice and its name. The `delete-account` Edge Function checks the
  password and deletes everything at once; there is no undo. This device
  forgets every setting of theirs, and "Your account is deleted" says by
  which day the encrypted backup copies are gone (31 days). Another device
  signed in as them loses unsaved month plans when its session ends, and
  their settings too if the app opens there while its token still works (up
  to an hour); otherwise choices of display stay there under a random id.

**Budgets** (`#manage/budgets`, v0.77.0, Household before;
`BudgetsPage` in `src/views/Budgets.tsx`, `useBudgets`;
`docs/proposals/multiple-budgets.md`). A person may have several budgets, each
a household of its own: no number in one depends on another. Three parts:

- **Your budgets:** each with its name and "Only you" or "Shared with N
  people", newest first, the open one ticked and marked Open. Tapping
  another opens it on the Budget page in today's month. Which one is open is
  remembered per device and user (localStorage `em.budget.open.<userId>`,
  `src/models/currentBudget.ts`); when it is gone, the newest opens. Opening
  one remounts the pages (`OpenBudget` in `App.tsx`, keyed by the household),
  so no sheet, search or draft carries over. With two or more, a phone's
  header shows the open one's name under "EnoughMoney" (a link here); with
  one, the header is unchanged.
- **New budget** (`NewBudget`, in the page's place): how it starts, its name
  (filled in until typed: last year's year turned over, or the year added,
  `newBudgetName`), "Share it with the same people" (on, shown when the open
  budget is shared) and Create budget, which opens it.
  - **From scratch:** the starter envelopes and the setup overlay.
  - **Copy my accounts and envelopes** (`src/models/budgetCopy.ts`): the
    open budget's backup made smaller (`copySetup`), then loaded like any
    file. It keeps open accounts (tracking ones and CSV settings too), groups,
    envelopes, due dates, goals still ahead or repeating, tags, payees and
    income rules; not transactions, Planned, Expected income, Assigned,
    Saved, statements, closed accounts (with their rules) or archived goals.
    "Starts on" (today or earlier; the first of this month filled in): each
    account opens with its balance that morning (`accountBalance`), so what
    the bank accounts held is all Available to Assign and every envelope,
    a card's payment envelope too, is at $0.00. The form names both amounts,
    how many transactions from that day on are not copied, and that the new
    budget refuses bank rows dated before it starts. Afterwards the assign
    notice shows.
  - **From a backup file:** see Restore from Backup, below.
- **This budget:** its name in a form (Budget name, Save, Cancel; 1–100
  characters once trimmed, `useHousehold`, `renameHousehold`), its people
  (below) and, for the owner, "Delete this budget…": what is lost and who
  else loses it, Save a backup, and Delete for good once the budget's name is
  typed. The newest budget left opens, or Name your budget.

In a phone's sheet, Save and Cancel under the name close the sheet. Beside
the desktop list, saving says "The budget’s name was saved." and Cancel or
Escape put the name back.

Below the name (v0.60.0, `src/models/household.ts`,
`useHouseholdPeople`, `HouseholdPeople`), **People** ("N of 5") lists the
members by email (the owner first, "Owner" or "Member", "(you)" after the
user's own) and then the emails invited ("Invited, not joined yet").
Everyone in a budget sees and changes the same one; it
holds at most 5 people, counting invites. Display names are never shown
to other members. Only the owner (who made the budget) sees "Invite
someone by email" and Send invite, Remove on each member (with a
confirmation) and Cancel invite on each invite; once full, the form is
off and says "The budget is full: 5 people, counting invites." A
member sees Leave budget instead (with a confirmation), after which
their newest budget left opens (or Create household, with any invites). The owner
cannot leave or be removed, and ownership cannot be handed on.

Send invite calls the `invite-household-member` Edge Function
(`supabase/functions/invite-household-member/`, deployed by hand): as the
user it records the invite (`invite_household_member`, which checks
everything), then with the project's secret key asks Supabase Auth to send
its Invite user email (the same template as the dashboard's, through
Bird). It says "Invite sent to ⟨email⟩." An email that already has an
account gets no email ("… already has an EnoughMoney account, so no email
was sent. They'll see the invite the next time they sign in. Let them
know."). If the email can't be sent, the invite is taken back.

The invited person follows the link as in Sign in (You're invited, Choose
a password) and then sees the invite on the Create household page. Someone
who already has a budget sees "Invites to you" on Manage → Budgets. Joining
adds the budget to theirs and opens it; their own stays as it is (v0.77.0;
before, their own had to be empty and was deleted). A joined member
can do everything in the budget but what only the owner may: invite, remove
people and delete it.

On a phone (v0.52.0) an option opens in a bottom sheet over the list,
which stays behind it with the greeting and Credit card debt strip: a
handle, a "Manage" eyebrow and a × Close button head the option's page,
whose cards lose their frame inside the sheet and are parted by a line.
Close, Escape or Back close the sheet. One opened from the list goes Back;
one opened by a link from elsewhere (Give Feedback, Edit groups, an old
`#settings…` link) shows the list at `#manage` instead. A sheet inside it
(Envelopes → a group) closes only itself. On a desktop the list stays in
a left column and the option opens beside it, its row highlighted; with
none chosen, Envelopes is open.

- **Envelopes** (its page is headed Envelope groups): list with envelope counts. The card payments group
  (when there is one) is pinned first with a card icon in place of a handle
  and "Always first on Budget · N envelopes"; it cannot be dragged, and the
  others always save after it (v0.42.2). The rest have a six-dot drag handle on the
  left of each row (mouse, touch, or keyboard: Space, arrows, Space) to reorder
  the groups on the Budget page, and "Group name" + Add group. Tapping a group
  opens its bottom sheet: the name with a pencil button to rename it, its
  envelopes with drag handles to reorder them (tap a name to rename it; a
  "Move to…" picker moves it to the bottom of another group and says "Moved
  ⟨name⟩ to ⟨group⟩."; a card's payment envelope can do neither), and Delete
  group (confirm) when
  it has no envelopes ("Only an empty group can be deleted." otherwise). A
  new order shows at once and is saved for the whole list.
- **Import transactions:** see §6.
- **Income rules:** list ("Contains “TEXT”", account or Any account, Delete);
  "Description contains" + "In account" + Add rule; when waiting inflows match:
  "N inflows waiting for review match your rules. Mark them as Income".
- **Import envelope plan:** month (default current), CSV file, preview with
  new groups/envelopes and Planned changes, invalid rows by line, then Import.
- **Tags** (v0.39.0, `useTags`, `TagSettings`): a short explanation; the
  tags alphabetically, each a pill with "N transactions" (or "Not used
  yet"), Edit (in place: Name, Colour swatches, Save, Cancel; Escape
  cancels) and Delete (confirm, saying how many transactions it comes off;
  they stay); then "New tag" + Colour (preset to the next free colour) +
  Add tag. Names are trimmed (inner spaces squeezed), 1–30 characters and
  unique ignoring case ("There is already a tag called “⟨name⟩”.").
- **Payees** (v0.45.0, `usePayees`, `PayeeSettings`): a short
  explanation; "Find a payee" (filters by part of the name, ignoring
  case); the saved payees alphabetically, 50 at a time ("Show N more (M
  left)"), each a checkbox, its name and "N transactions" (or "No
  transactions"), and Delete (no Rename or Merge links since v0.60.2).
  Tapping the name renames it in place (Name, "Also renames it on its N
  transactions.", Save, Cancel; Escape cancels) and renames the payee on
  every transaction with its name (`rename_payee`); a name another payee
  has (ignoring case) asks first ("“X” is already a payee. Merge “Y” into
  it? N transactions will be named “X”.") and merges the two. Delete asks
  ("Stop suggesting “X”? Its N transactions keep the name.") and only
  takes it off the list; typing the name again lists it again.
  Merging (v0.58.0, `merge_payees`; a sheet since v0.60.2): selected payees
  (kept through a search) show a bar, "N selected", with Merge… from two on
  and × to deselect. Merge… opens the "Merge payees" sheet over the list
  ("Merge N payees", × in the corner): "Name they will all take", each
  selected name with its count (the most used chosen first) or Another name
  (typed), what will happen ("N payees become one. “Z” is already a payee
  and joins in. N transactions will be named “X”."), Merge and Cancel.
  ×, Cancel and Escape close it and keep the selection; a merge deselects them.
  A merge keeps the payee that has the name (else the first) and renames
  every transaction with one of their names, imported ones too.
- **Backup** (`src/models/backup.ts`, `useBackup`, `BackupExport` in
  `src/views/Backup.tsx`): "Export all data" saves `enough-money-backup-YYYY-MM-DD.json` (format
  `enough-money-backup`, version 1; files made before v0.59.0 say
  `budget-buddy-backup`, which Restore still reads) and
  says what it holds (counts and the
  months with transactions or a stored Planned/Assigned/Released). The file
  mirrors the tables without `household_id`: household name, accounts (closed
  ones, `import_format`), groups, envelopes (`card_account_id`, `due_day`;
  files from before v0.57.0 have none; `due_repeat`, `due_every`,
  `due_day2`, `due_on`, none before v0.69.0, read as monthly or none), envelope
  months, transactions (`reconciled`, `voided`, `import_key`, `source`,
  `transfer_id`, `is_income`, `created_at`), allocations, income rules,
  tags and transaction tags (files from before v0.39.0 have no tag lists
  and restore with none; still version 1), and envelope goals, archived
  ones too (`envelope_goals`; files from before v0.44.0 have none), and
  saved payees (`payees`: name and `created_at`; a file from before
  v0.45.0 has none and restores with the payees of its typed transactions,
  as the trigger lists them), and each month's Expected income
  (`month_plans`: month and `expected_income`; a file from before v0.55.0
  has none), and finished bank statements (`account_statements`: account,
  end date, balance and `created_at`, restored as they were even when no
  longer matching; a file from before v0.66.0 has none).
- **Restore from Backup** (`#manage/restore`, `RestorePage`; since v0.77.0
  the New budget form with From a backup file chosen) makes a new budget from
  a file and never changes another. It checks every database rule first
  (`validateBackup`: types and limits, unique ids/months/split
  envelopes/import keys per account, tag and payee names ignoring case, tags per
  transaction (≤ 20), links, due dates (`dueRuleFrom`: days 1–31, each kind with exactly its columns, or none), goals (amount above $0.00, each kind with exactly its columns (`goalFrom`; no kind is by a date), one active per
  envelope, never on a payment envelope), one payment envelope per card and
  none allocated to, transfer pairs, split sums and signs, Income and card
  credits) and shows what it holds (Cancel then makes nothing, so this is also
  how to check a file). The name is the file's, with "(restored)" when a
  budget already has it (`restoredName`). Every row gets a fresh id
  (`withFreshIds`), and `create_budget` makes the household and loads the
  file in one step, so a refused file leaves no budget behind.
  Collapsed groups and layout preferences (localStorage) are not included.
- **Give Feedback** (v0.47.0, `useFeedback`, `Feedback` in
  `src/views/Feedback.tsx`, `#manage/feedback`): also opened by the plain
  "Give Feedback" link that ends every page (a muted footer link at the
  bottom of Budget, Accounts and Manage, once there is a household; bold
  while the form is open). A short explanation (the message is emailed to
  the app's owner, who can reply to the sign-in email; only what is
  written is sent), a Message box (at most 5,000 characters, `MAX_FEEDBACK`
  in `src/models/feedback.ts`), and Send (off while the message is blank;
  "Sending…" while it goes). Once sent: "Thanks! Your feedback was sent."
  (a status line) and the box clears; on failure the error shows and the
  text stays. `DataStore.sendFeedback` calls the `send-feedback` Edge
  Function (`supabase/functions/send-feedback/`), which checks the user is
  signed in (Supabase Auth), checks the message, and sends it through
  Bird's email API (`POST /v1/email/messages`, the Bird workspace that
  sends the sign-in emails): plain text, the fixed subject "EnoughMoney
  feedback", the sender's email and the time under the message, Reply-To
  the sender. The Bird key and the addresses are function secrets
  (`BIRD_API_KEY`, `FEEDBACK_TO`, `FEEDBACK_FROM`; see the function's
  README); it answers browsers only from `https://enoughmoney.app` and
  localhost. The memory store checks the message the same way and sends
  nothing. No app data, no history kept, no send limit beyond sign-in.
- **Desktop:** group sheets stay sheets.

## 6. Bank CSV import

1. Choose an open account and a `.csv` (≤ 2 MB). RFC 4180 parsing; a UTF-8 BOM
   is ignored.
2. **Table:** the most common number of cells per row decides the table; rows
   above it (bank titles, date ranges) are skipped. The first row is a header
   unless a cell looks like a date. At most 2000 rows.
3. **Format** (saved per account and reused when the headers match): columns
   are matched by normalized header name (lowercase letters and digits only):
   - Date: `date, transactiondate, transdate, posteddate, postingdate, postdate`
   - Amount: `amount, transactionamount, amountusd`; else Money out `debit,
debits, withdrawal, withdrawals, moneyout, debitamount, outflow` with Money
     in `credit, credits, deposit, deposits, moneyin, creditamount, inflow`
   - Description: `description, payee, name, merchant, details,
transactiondescription, originaldescription, merchantname`
   - Notes: `memo, notes, note, extendeddescription`
   - Bank transaction ID: `transactionid, referencenumber, reference, refnumber,
fitid, transactionnumber, id`
   - Without a match: a column where 80%+ of values look like dates/amounts
     (skipping a `balance` column); description = the longest remaining text.
   - Date order: month-first unless a value proves day-first (first part > 12)
     or year-first (4-digit first part). Two-digit years mean 20YY. Also reads
     "Oct 12, 2026".
   - Amounts accept `-$18.62`, `1,234.56`, `+5`, `(18.62)` (negative), `−`.
   - "Spending is shown as positive: flip signs" for card exports; a hint shows
     when 70%+ of amounts (3 or more) are positive.
4. **Preview:** "N new transactions from DATE to DATE: $X in, $Y out." plus
   duplicates skipped, rows before the opening date skipped, invalid rows (by
   line, with the reason), how many inflows income rules will mark, and how
   many rows will be matched to transactions you entered. Description over
   200 characters is kept whole in the memo. The button says what it does:
   "Import N transactions", "Match N transactions" or "Import N and match M".
5. **Duplicates:** key `id:⟨bank ID⟩`, or without one
   `fp:⟨date⟩|⟨cents⟩|⟨description lowercased⟩|⟨n⟩` (n counts identical rows in
   the file). Keys already in the account, or repeated bank IDs, are skipped.
   So are the keys of transactions deleted or merged away (`voided`; v0.72.0
   for deleted ones), listed as "Deleted or merged before". One deleted by
   mistake is typed in again.
6. **Matching typed transactions** (`findImportMatches`): a new row matches a
   transaction typed into the same account (no import key, not voided; transfer
   sides and splits too) with the same amount, dated within
   `IMPORT_MATCH_DAYS` (10). Each side matches once; the closest dates pair
   first, then file order. Matches are listed in the preview ("Matched to
   transactions you entered": your payee and amount, "You entered DATE · bank:
   DATE, DESCRIPTION", a Match checkbox, selected). A matched row adds nothing:
   the typed transaction takes its import key (so the
   row is a duplicate next time) and keeps everything entered (date, payee,
   memo, envelopes, Income, transfer). Deselected, the row is imported as new.
   If a typed transaction changed before saving, the import fails with "A
   transaction to match has changed since the preview. Choose the file again."
7. Import adds everything else as Uncategorized (to review) except card
   credits; income-rule matches arrive as Income.
8. **Reconciled** (v0.73.1, `reconciledByImport` in `statements.ts`): new and
   matched transactions are marked reconciled, since the bank lists them (for a
   transfer, only the side in this account). One dated on or before the
   account's latest statement keeps the mark it had, by its own date when
   matched: that statement matched without it, so it waits for the next one.
   Pending rows in the file are marked too. Transactions imported before
   v0.73.1 keep the mark they have.

## 7. Envelope plan CSV

Columns `category, group, planned amount` (header optional; with a header the
columns may be in any order: `category|envelope`, `group|categorygroup|
envelopegroup`, `plannedamount|planned|plan|amount`). A first row whose third
cell is an amount is data. ≤ 500 rows; names ≤ 100 characters; planned ≥ 0.
Envelopes not in the file are left alone. One row with category `Income`
or `Expected income` (any case) and an empty group sets the month's
Expected income (v0.55.0; a second such row is invalid; an envelope named
Income with a group is an ordinary row). The preview shows the Expected
income and the month's Planned after the import against it ("Planned after
the import: $X of $Y, $Z left to plan", or over planned by $Z in orange);
the import is allowed when over. The Income row counts in "Import N rows"
and is saved with the plan (`importEnvelopePlan`'s `expectedIncome`).

## 8. Look and feel

- Font: Inter, falling back to the system UI font.
- Short phone screens (v0.70.0; under 1000px wide and at most 700px tall,
  as on an iPhone SE): the big page heading (Sign in, Name your budget),
  the Credit card debt strip, the month band and the Available to Assign
  banner take less room, and the setup overlay fills the screen with a
  smaller title. Body text, fields (16px, or iOS Safari zooms on focus)
  and buttons keep their size; taller phones see no change.
- Every field on a phone has text of at least 16px, menus included (the
  envelope sheet's group and "Move to…" since v0.75.0): below that, iOS
  zooms in on focus and the page then scrolls sideways. The envelope sheet
  opens with focus on its Close button, not on the group menu. Tapping
  Planned in a row scrolls the page so the keyboard does not cover it.
- Light and dark (v0.48.0): Manage → Appearance offers Match system (the
  default), Light and Dark, remembered per device and user in localStorage
  (`em.theme.mode.<user>`, `src/models/theme.ts`; never in Supabase). The
  theme is `data-theme` on `<html>`, set by `useTheme`; the device also
  keeps its last choice (`em.theme.device`), which `public/theme-boot.js`
  (a plain script in `index.html`, before the app loads) applies so the
  sign-in page and a dark device never flash light. Every localStorage key
  the app keeps starts with `em.`; until v0.59.0 they started with `bb.`
  (Budget Buddy), and `theme-boot.js` renames any it finds first, keeping
  an `em.` key already there. Dark changes only the
  colour variables in `01-tokens.css` (`:root[data-theme="dark"]`); the
  browser bar (`meta theme-color`) takes `--browser-bar`. Colours used as
  a fill and as text have a `-text` twin (`--brand-text`), lighter in dark.
- Theme colour (v0.49.0, `src/models/themeColour.ts`, display only): Manage
  → Appearance offers seven ready-made colours (Purple, the default; Blue,
  Teal, Green, Rose, Orange, Slate) and Custom, a picker built into the app
  (a shading square that also takes the arrow keys, a hue slider and a hex
  field). Changes apply at once, so the app is the preview (plus a small one
  on the page); "Back to purple" undoes it. Every variable that carries the
  purple (the brand family and the purple-tinged surfaces, lines and text,
  listed in `PURPLE`) is recoloured for light and dark: hue turned, saturation
  scaled (never above the purple design's) and lightness solved to keep the
  designed luminance, so every contrast holds. The brand itself is the picked
  colour, darkened only until white text on it and it on its tint read
  (WCAG AA, 4.5:1; "Adjusted for readability" then says so). A red or green
  pick shows a warning (they also mean money out and in). Meaning colours
  never change. Kept per device and user (`em.theme.colour.<user>`); the
  device keeps the last colour's variables (`em.theme.colourVars`), which
  `theme-boot.js` sets before the first paint. Purple sets nothing, so the
  CSS is the default.
- Colours (v0.46.4): every colour is a variable named for its role in
  `:root` in `src/styles/01-tokens.css`, the only file with typed-in colours
  (Stylelint fails any other; ESLint fails a typed-in `fill`, `stroke` or
  `color` in a view, so SVG parts are coloured by class). Groups: page and
  surfaces, text, the brand colour and what is drawn on it (`--on-brand`;
  see-through tints use `rgb(var(--brand-rgb) / 0.1)`), Saved and its
  stars, the envelope icon, meaning colours that stay whatever the theme
  (income, spend, danger, success, Assign green, over, review, reconciled),
  card payments, and the nine tag colours. Main values: page `#ece7f2`, app
  background `#faf8fc`, surface `#ffffff`, border `#e3dbe9`, text
  `#281a35`, brand `#4b2a68`, accent `#8051a2`, focus `#d29a3b`; negative
  money and errors red `#b3261e`; Uncategorized label `#ffe2a8` on
  `#6b4500`.
- Cards: white, 1px border, rounded (1–1.35rem), soft purple shadow; page side
  padding 0.5rem on a phone.
- Money shows as `$1,234.56` / `-$12.50`; negative amounts in red.
  Transaction lists on Accounts use their own signs instead: "+$X" (green), "−$X" (a true minus sign, ink),
  transfers too (`formatSignedCents`); every Spent amount shows
  "−$X" in its own colour.
- Saved above $0.00: larger, purple, shimmering gradient text with a twinkling
  ✨; no animation with "reduce motion".
- Modal dialogs: centred sheet up to 28rem wide with a dimmed backdrop.
  On a phone (below 1000px, v0.67.1) every sheet, the bottom sheets too,
  hangs from the top of the screen instead, so the on-screen keyboard covers
  its bottom and not the field being typed in. `Sheet` in
  `src/views/components.tsx` sizes it to the part of the screen the
  keyboard leaves (the visual viewport), and anything below scrolls inside
  it. When the keyboard opens it scrolls the field being typed in back into
  sight (v0.69.1). In first-time setup and in planning a month (v0.74.0) the
  fields before and after stay in sight too, and on a step with a list
  of amounts the bar with Back and Next waits at its end until the keyboard
  closes: an iPhone
  keyboard's arrows skip a field that is scrolled away or covered
  (`src/views/followKeyboard.ts`). A sheet opens at its top and scrolls only up and down:
  date and month fields drop iOS's own look, which drew them wider than the
  form; a swipe stops at the sheet's ends, and the page behind an open sheet
  never scrolls (v0.69.1). The Assigned number pad stays along the bottom
  (it is the keyboard).

## 9. Not built yet

Decided or wanted, but not in the app:

- Desktop: keyboard shortcuts; a group's envelopes beside the group list in
  Manage → Envelope groups instead of a sheet; the accounts list kept as a left column
  while an account is open.

- Import and matching: undoing a match or a merge (to be part of a general
  undo for budget and transaction actions, on hold, ideas in
  `docs/proposals/undo.md`); skipping one
  row in the import preview. Suggesting duplicates by themselves was
  dropped (2026-12-10): duplicates are merged by hand (v0.63.0).
- Bringing back a deleted imported transaction (since v0.72.0 it is voided and
  stays away on the next import; until then it is typed in again).

- Tags: tags per split line (a split shares the transaction's), totals or
  reports by tag, tags set by import or income-style rules, tags in the CSV
  import preview, merging two tags.
- Bulk actions on selected rows on Accounts beyond Mark reconciled, Tags,
  Envelope, Payee (v0.67.0), Change date, Move, Merge and Delete: Mark as
  Income, a cover prompt for a batch (a batch is refused instead),
  batch actions on All accounts (it stays as it is, decided in v0.67.0),
  envelopes for transfers, splits, Income and card debt rows, changing
  the date of or moving transfers and splits, moving imported rows, and
  selecting rows in To review. Open decisions are in
  `docs/proposals/bulk-actions.md`.
- Reconciliation beyond statements (statement reconciliation shipped in
  v0.66.0, `docs/proposals/statement-reconciliation.md`; the sheet
  unmarks rows it suggests since v0.68.0): locking reconciled rows,
  undoing an older statement, a list of every past statement, and closing
  a budget month ("October is done"). A separate cleared status was
  dropped (2026-12-10): one mark, reconciled or not, is enough.
- Reports: nothing built. What they will need is gathered in
  `docs/proposals/reports.md`.
- Assign up to Planned: one tap that assigns each envelope its Planned
  amount from Available to Assign. It changes how assigning works, so it
  needs the owner's approval as a feature version (wanted 2026-12-15,
  `docs/proposals/onboarding.md`).
- First-time setup (`docs/proposals/onboarding.md`; built in v0.70.0
  except): short videos on the help page (screenshots only for now). The
  first bank CSV import is in the full guide since v0.76.0.
- Security: Supabase leaked-password protection (a paid plan).
- Maintenance: dependency updates (minor releases of React, supabase-js,
  Vite, Vitest, Playwright, ESLint; TypeScript 7 is a major upgrade for its
  own branch).
- Tracking accounts: transfers between two tracking accounts, a total for
  the Tracking group, a net worth figure, closing one with a balance left.
- Household people (v0.60.0): handing ownership to a member without leaving
  (deleting one's account can, v0.79.0), an email
  telling someone with an account that they were invited, merging one
  budget into another.
- Several budgets (v0.77.0, `docs/proposals/multiple-budgets.md`): keeping
  each envelope's money in a copied budget; archiving or locking an old one;
  moving transactions between budgets or showing two side by side.
- Editing an income rule (delete and re-add instead).
- Goals: two on one envelope ("$200.00 a month until it holds $5,000.00"),
  and a button that assigns what every goal needs in one tap (left out of
  v0.75.0, `docs/proposals/monthly-goals.md`).
- Budget page: an icon or emoji chosen per envelope, set in the envelope
  sheet, the plain envelope icon when none is chosen (every row shows the
  same envelope icon, `EnvelopeIcon`; Manage shows none); the page menu on a
  desktop (Collapse all groups, Go to this month and Edit groups are phone
  only); more page menu options (show unused envelopes, start or upload a
  plan at any time).
- Payees: rules that turn a bank description into a payee at import
  (e.g. "POS WALMART #1234" → "Walmart", like income rules); adding a
  payee in Manage without a transaction. Decided against for now
  (v0.45.0): picking a payee does not fill the envelope, direction or
  amount.
- Location-based payee suggestions: when adding a transaction, offer the
  payees saved near where the phone is, with each payee's places edited in
  Manage. Needs the browser's location, which the site's permissions
  policy blocks today (`dist/_headers`), and a decision on what location
  data is stored (in Supabase, per household) and when it is asked for.
- Accounts lists: searching or sorting by account on All accounts; a
  Reconciled chip (only Not reconciled exists);
  keeping a search in the URL or across accounts; a "Needs review" queue
  for transfer matches, running balances on each row, swipe
  actions (such as marking cleared), a memo per split part, and charts on the
  info pane.
