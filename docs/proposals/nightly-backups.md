# Proposal: nightly encrypted backups to Cloudflare R2

Status: **approved 2026-12-25, on in production since that day.**
Written against v0.72.0. Setup steps:
`supabase/functions/nightly-backup/README.md`.

## The request

Back up every household each night to a private Cloudflare R2 bucket
(Cloudflare's file storage), without needing the owner's Mac. Today the only
backups are the files `npm run backup` leaves on that Mac before a merge.
Supabase makes [automatic backups on paid plans
only](https://supabase.com/docs/guides/platform/backups), and the project is
on the Free plan.

## How it works

1. Every night at 07:00 UTC (2 AM Eastern, 3 AM in summer) the production
   database starts a new Edge Function, `nightly-backup`. The timer is
   Postgres's own scheduler (`pg_cron`, with `pg_net` to make the call).
2. The function exports each household with `export_backup`, the same SQL
   function as Manage → Backup, so the files hold the same data.
3. It encrypts each file in memory with
   [age](https://github.com/FiloSottile/typage), a standard file encryption
   tool. Encrypting uses a public key. Opening needs a private key that only
   the owner has: not Supabase, Cloudflare, GitHub or Claude.
4. It uploads the encrypted files to R2 under `daily/`. The first run of
   each month also saves a copy under `monthly/`.

File names hold the date and the start of the household's id, never its name.

## Where it runs, and why

| Option                         | New access to production data                             | Verdict                                                                                                                                                 |
| ------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Supabase Edge Function**     | None: Supabase already gives its functions the secret key | **Recommended.** The data leaves Supabase only once encrypted                                                                                           |
| Cloudflare Worker with a timer | A production key stored at Cloudflare                     | The Free plan allows [10 ms of processor time](https://developers.cloudflare.com/workers/platform/limits/) a run; encrypting 1 MB took about 95 ms here |
| GitHub Actions on a schedule   | A production key stored at GitHub                         | The repo and its logs are public, so one careless log line would expose data                                                                            |
| The Mac                        | None: uses the Supabase CLI's sign-in                     | Runs only when the Mac is on, which this is meant to fix                                                                                                |

Supabase allows a function [2 seconds of processor time and 256
MB](https://supabase.com/docs/guides/functions/limits), plenty at today's size.

## Keeping and deleting

- **Daily copies:** deleted after 35 days, so at least 30 are always there
  and the monthly email can count the whole month before.
- **Monthly copies:** deleted after 366 days, so 12 are always there.
- **A deleted budget's copies** (v0.79.0, `delete-account.md`): each deleted
  once it is 30 days old, all within 31 days.
- **Bucket lock:** for its first 30 days no copy can be
  [overwritten or deleted](https://developers.cloudflare.com/r2/buckets/bucket-locks/),
  even with the function's own R2 key. The owner can still remove the lock
  in the Cloudflare dashboard.
- **Cost:** expected $0. R2 includes [10 GB a
  month](https://developers.cloudflare.com/r2/pricing/), and all households
  together are under 1 MB a night. Cloudflare may ask for a payment card
  when R2 is turned on.
- **Deleted data:** what someone deletes in the app stays in the encrypted
  copies until they expire, up to a year. If a person asks to be erased,
  their monthly copies can be deleted by hand once they are 30 days old.

## Knowing it works

- An email through Bird when a run fails, or when the previous night's copy
  is missing.
- A short email on the 1st of each month: how many nights were saved. If it
  doesn't arrive, the timer itself has stopped.
- Logs and emails hold only counts, dates and sizes.

## Getting data back

1. Download the household's file from R2 in the Cloudflare dashboard.
2. Run `npm run backup:open <file>` on the Mac and paste the private key when
   it asks. It writes the normal backup JSON to `.backups/`.
3. Load that with Manage → Restore from Backup in an empty budget.

**Not included,** as with today's backups: sign-ins (emails and passwords),
display names, who belongs to which household, and pending invites. If the
whole Supabase project were lost, people would be invited again and each
budget restored from its file.

**The private key can't be replaced.** If it is lost, every copy in R2 is
unreadable. Keep it in a password manager, with a second copy somewhere else.

## What gets built

- `supabase/functions/nightly-backup/`, with its pure parts unit-tested and a
  README.
- A migration: turns on `pg_cron` and `pg_net`, and adds a SQL function that
  exports every household and that only the project's secret key may call.
  It changes no existing rows. The timer is set separately on each project.
- A random start password, made and kept in Supabase Vault, where the database
  checks it. It can only start a backup, so the project's secret key is never
  put in the timer.
- `npm run backup:key` (makes the key pair) and `npm run backup:open`.
- CLAUDE.md, SPEC.md and `docs/testing.md` updates.

The app itself doesn't change, so there is no version bump or what's new
note. `npm run backup` before each merge stays, and since
2026-12-25 this function is also started by hand then, for a copy in R2 from
just before the update.

## Steps, and who does them

1. **Claude:** build it and test it on the test project with made-up data,
   including opening a copy and restoring it.
2. **Owner:** turn on R2, make a private bucket for production and one for
   testing, and make a key for each that reaches only that bucket.
3. **Owner:** run `npm run backup:key` and save the private key. Never paste
   it into a chat.
4. **Owner:** enter the R2 keys as Supabase function secrets.
5. **Claude, after a separate go-ahead:** apply the migration to production,
   deploy the function, run it once, and check the files arrived.
6. **Owner and Claude:** open one real copy and restore it into an empty test
   budget. Until that works, the backups aren't proven.

The exact steps are in `supabase/functions/nightly-backup/README.md`.
