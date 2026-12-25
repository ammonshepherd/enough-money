# Testing and the test database

EnoughMoney has two Supabase projects. Automated tests only ever touch the
test project. Every script that writes test data checks its target first
(`scripts/testTarget.ts`) and refuses anything but the test project or a
local Supabase.

|               | Production                                | Test                                     |
| ------------- | ----------------------------------------- | ---------------------------------------- |
| Name          | `enough-money`                            | `enough-money-test`                      |
| Project ref   | `lkaurrcarzzkbqdwqfge`                    | `kiqbgjgvptgknmboazaq`                   |
| Used by       | the app on enoughmoney.app, `npm run dev` | integration tests, `test:ui:db`, seeding |
| Settings file | `.env.local` / Actions **variables**      | `.env.test` / Actions **secrets**        |
| Supabase CLI  | never linked                              | linked (`supabase/.temp`, not committed) |

## Which command uses what

| Command                       | Data                                    | Needs                                 |
| ----------------------------- | --------------------------------------- | ------------------------------------- |
| `npm run dev`, `build`        | production (`.env.local`)               |                                       |
| `npm test` / `test:unit`      | none (pure functions)                   | nothing                               |
| `npm run test:ui`             | in-memory store                         | nothing                               |
| `npm run db:seed:test`        | test project (writes)                   | `.env.test` with the service-role key |
| `npm run test:integration`    | test project (reseeds first)            | `.env.test`                           |
| `npm run test:ui:db`          | test project, as user A                 | `.env.test`, seeded data              |
| `npm run landing:screenshots` | test project (reseeds first), as user A | `.env.test`, `cwebp`                  |

If `.env.test` is missing or incomplete, the integration and `test:ui:db`
tests are skipped with a message saying what is missing. Unit tests never
need a database.

## Setting up `.env.test`

1. `cp .env.test.example .env.test` (it is gitignored).
2. Paste the test project's **secret / service-role key** into
   `SUPABASE_SERVICE_ROLE_KEY` (Supabase dashboard → `enough-money-test` →
   Project Settings → API Keys).
3. Run `npm run db:seed:test`. The first run generates strong passwords for
   the two test users and writes them into `.env.test`.

`.env.test` is read by the scripts and tests (`scripts/testEnv.ts`) and by
Vite in `test` mode (`vite --mode test`, `vite build --mode test`). Only
variables starting with `VITE_` ever reach the browser, so the service-role
key must **never** get a `VITE_` prefix: it bypasses Row Level Security.
`vite.config.ts` refuses to build if a `VITE_` variable looks like a secret,
or if a production build points at the test project.

## Seeding and resetting

`npm run db:seed:test` (`scripts/seed-test-db.ts`) resets the test database:

- deletes the households of the two test users (everything in them goes too)
  and any leftover household with the same name;
- creates or updates the users with `auth.admin.createUser` / `updateUserById`
  and `email_confirm: true` (no confirmation email, so no SMTP);
- signs in as each user with the publishable key and writes the data through
  the same tables and SQL functions the app uses (`create_household`,
  `adjust_category_month`, `save_transaction`, `save_transfer`, …), so the
  same triggers and policies apply.

| User                      | Household        | Data                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test-a@enoughmoney.test` | Test Household A | Test Checking ($2,500.00 opening) and Test Visa ($300.00 owed); Bills (Rent, Utilities) and Everyday (Groceries, Dining Out, Fun Money) with Planned and Assigned last month and this month and $3,000.00 of Expected income in each; salary income and a "salary" income rule; categorized spending; an Uncategorized charge; a split; a card payment (transfer); a card credit |
| `test-b@enoughmoney.test` | Test Household B | B Checking, one envelope (B Groceries), income and one expense: used to prove A cannot see or change it                                                                                                                                                                                                                                                                          |

Run it again any time; the integration tests run it before every run.

## Running the tests

```sh
npm run format:check && npm run lint   # style
npm test                                # unit tests (no database)
npm run test:ui                         # UI tests, in-memory store
npm run test:integration                # reseeds, then integration + RLS tests
npm run test:ui:db                      # UI test signed in as user A
```

- `integration/rls.test.ts` signs in as each user and checks every household
  table (`HOUSEHOLD_TABLES`): they read only their own rows, get none from
  the other household, and cannot add, change or delete its rows, directly
  or through any SQL function that writes. Each side first adds a tag,
  goal, statement, invite, income rule and month plan (taken away after),
  and its household must then read exactly as before. A new table or
  write function is added to this file. It also checks that a user can't
  run the nightly backup's export.
- `integration/supabaseStore.test.ts` runs the app's real data store as user A.
- `integration/storeRules.test.ts` runs the shared rule tests
  (`src/models/storeRules.shared.ts`) against the database as user A; the
  unit tests run the same ones against the in-memory store, so the two
  stay alike.
- `npm run test:ui` runs every phone spec twice, in Chromium on a Pixel 7
  (`mobile-chromium`) and in WebKit, Safari's engine, on an iPhone SE
  (`mobile-webkit`), and the `*.desktop.spec.ts` specs in desktop Chromium.
  Add `--project=mobile-webkit` to run only one. A spec that must not see
  an iPhone sets its own `userAgent` (as `e2e/install.spec.ts` does).
- `e2e-db/` holds UI tests against the test database
  (`playwright.db.config.ts`); the everyday UI tests in `e2e/` use the
  in-memory store. One of them saves a change (gives the seeded Mystery
  Charge an envelope), reads it back after a reload, then puts it back.

## Previewing with sample data

To look at the app without a database or clicking through sign-in, start
the in-memory preview and open it with `?sample` before the `#`:

```sh
VITE_DATA_STORE=memory npx vite --port 5199 --strictPort
```

Then open http://localhost:5199/app/?sample (`.claude/launch.json` has this
as `app-memory`). The app opens signed in as `test@example.com` in a
household "Sample Home" (`src/models/sampleData.ts`): a checking account, a
credit card with debt, a car loan (tracking), three envelope groups with
Planned and Assigned for last month and this month, and about 30
transactions (paychecks marked Income by an income rule, a split, card
payments, a few to review, tags, last month reconciled), all dated relative
to today. It is written through the memory store's own operations, so its
rules hold. Every page load starts from the same sample again (the memory
store forgets on reload). Without `?sample` the memory store starts empty,
as the UI tests expect. A normal build leaves all of this out.

## Testing on iPhones (iOS Simulator)

Playwright's WebKit is Safari's engine but not iOS: it has no on-screen
keyboard, no touch scrolling or momentum, no notch or home bar and no Home
Screen app. Those need the iOS Simulator (Xcode, on the owner's Mac). Most
changes don't: use it only when a change touches

- the on-screen keyboard and what it leaves: sheets, dialogs, text fields,
  the number pad, anything sized by `visualViewport`;
- scrolling: lists that scroll inside sheets, sticky or fixed parts (the
  Available to Assign banner, an account's pinned balances, the + button,
  the bottom bar), the page behind a sheet;
- the notch, Dynamic Island and home bar (`safe-area-inset`);
- the installed app: manifest, service worker, the update banner, Install
  on Phone;
- Safari's own inputs: date pickers, zooming in on small text fields,
  autofill.

Everything else (layout, flows, wording, money) is checked by the unit and
UI tests and a Playwright screenshot.

How:

1. Start `app-memory` (`.claude/launch.json`, port 5199) and leave it
   running: Safari in the simulator picks up each edit, so nothing is
   rebuilt between tries. Only the installed app and the service worker
   need a build (`vite build` + `vite preview`).
2. Open http://localhost:5199/app/?sample in the simulator's Safari
   (`xcrun simctl openurl booted "http://localhost:5199/app/?sample"`): it
   opens signed in with the sample household, so nothing is set up by hand.
   The first load after starting the server is blank for a few seconds
   while Vite prepares the app; wait before tapping.
3. Check on two iPhones, which cover the range: **iPhone SE (3rd
   generation)** (the smallest screen, a home button, the least room
   beside the keyboard) and **iPhone 16 Pro Max** (the largest, with
   Dynamic Island and the home bar). Others only for a bug reported on one.
4. Repeat the exact steps the change is about (open the sheet, tap the
   field, scroll, close) and take screenshots for the pull request. Take a
   screenshot after a tap before typing: text typed right after a tap can
   be lost.
5. Before a release that changes the installed app, add it to the Home
   Screen on one simulator and check it opens and offers the update.

## GitHub Actions

`deploy.yml` (format, lint, unit tests, build; deploys `main` to Pages) uses
the production **variables** `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
`tests.yml` runs the UI tests and, on pull requests, the test-database tests
with these repository **secrets** (Settings → Secrets and variables →
Actions → Secrets):

| Secret                           | Value                                      |
| -------------------------------- | ------------------------------------------ |
| `TEST_SUPABASE_URL`              | `https://kiqbgjgvptgknmboazaq.supabase.co` |
| `TEST_SUPABASE_ANON_KEY`         | the test project's publishable key         |
| `TEST_SUPABASE_SERVICE_ROLE_KEY` | the test project's service-role key        |
| `TEST_USER_A_PASSWORD`           | `TEST_USER_A_PASSWORD` from `.env.test`    |
| `TEST_USER_B_PASSWORD`           | `TEST_USER_B_PASSWORD` from `.env.test`    |

Without them the test-database job skips its tests.

## Changing the database: test first, then production

1. Write the migration as a new file in `supabase/migrations/`.
2. Apply it to the **test** project. The CLI is linked to test, so
   `npx supabase db push` goes there (check with
   `npx supabase projects list`: the linked project is marked). Or apply it
   with the Supabase MCP tool using project `kiqbgjgvptgknmboazaq`.
3. Run `npm run test:integration` and `npm run test:ui:db`.
4. Apply the same file to **production** (`lkaurrcarzzkbqdwqfge`) with the
   Supabase MCP tool, as CLAUDE.md describes, and name the file after the
   version production assigns. Keep the test project's history in step
   (same version and name).
5. Regenerate `src/models/database.types.ts`.

Never run `db push`, `db reset` or the seed script against production.

## Optional: a local Supabase (Docker)

The hosted test project is the default; Docker is not required. With Docker
running:

```sh
npx supabase start          # starts Postgres, Auth and the API locally
npx supabase db reset       # applies supabase/migrations/ to the local database
npx supabase status         # shows the local API URL and keys
```

Put the local API URL (`http://127.0.0.1:54321`), the local publishable/anon
key and the local service-role key into `.env.test`, then
`npm run db:seed:test` and the tests run against the local database. The
safety check allows `127.0.0.1` and `localhost`. `npx supabase stop` shuts it
down. `db reset` is only ever for the local database.
