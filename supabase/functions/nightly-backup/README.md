# nightly-backup

Saves every household to a private Cloudflare R2 bucket each night,
encrypted before it leaves Supabase. Why it works this way:
`docs/proposals/nightly-backups.md`.

- `index.ts`: the function (Deno).
  1. At 07:00 UTC the database calls it with a start password
     (`private.start_nightly_backup`, run by `pg_cron`).
  2. It calls `nightly_backup_export` with the project's secret key and that
     password. The database checks the password, then returns every
     household's `export_backup`.
  3. It encrypts each file with the public key and uploads it to
     `daily/<date>/`, and to `monthly/<month>/` when that household has no
     copy this month.
  4. It deletes the copies of budgets that were deleted (v0.79.0), from
     `daily/` and `monthly/`, once each copy is 30 days old and its lock has
     ended. It works only from the database's list of deleted budgets
     (`deleted_households_to_purge`), never from a budget being missing, and
     takes a budget off the list when its last copy is gone. File names hold
     only the start of a budget's id: if another budget shares it, nothing is
     deleted and the owner is emailed.
  5. It emails the owner when something failed or the night before has no
     copy, and on the 1st with last month's count. Emails and logs hold only
     counts, dates and the start of a household's id.
- `backup.ts`: the pure parts, unit-tested by `backup.test.ts` with Vitest.

## Secrets

Set in Supabase → Edge Functions → Secrets, on each project. Never commit
them, paste them into a chat or give them a `VITE_` prefix.

| Name                   | What                                                           |
| ---------------------- | -------------------------------------------------------------- |
| `BACKUP_PUBLIC_KEY`    | The public key from `npm run backup:key` (`age1…`)             |
| `R2_ACCOUNT_ID`        | The Cloudflare account ID                                      |
| `R2_BUCKET`            | `enough-money-backups`, or `enough-money-backups-test` on test |
| `R2_ACCESS_KEY_ID`     | From an R2 token that reaches only that bucket                 |
| `R2_SECRET_ACCESS_KEY` | From the same token                                            |

`BIRD_API_KEY`, `FEEDBACK_TO` and `FEEDBACK_FROM` are shared with
`send-feedback`. Without them the backup still runs, but emails nobody.

The start password needs no step: `schedule_nightly_backup` makes it and
keeps it in Supabase Vault.

## Setup (test project first, then production)

1. **Turn on R2:** Cloudflare dashboard → R2 object storage.
2. **Make the bucket** with the name above. Leave public access off.
3. **Bucket → Settings → Bucket lock rules → Add rule:** no prefix, keep for
   30 days. (Skip on the test bucket, so it can be emptied.)
4. **Bucket → Settings → Object Lifecycle Rules → Add rule,** twice: prefix
   `daily/`, delete after 35 days; prefix `monthly/`, delete after 366 days.
5. **R2 → Account Details → Manage (API Tokens) → Create Account API token:**
   permission Object Read & Write, only this bucket. The secret is shown once.
6. **Run `npm run backup:key`** (once, for both projects). Save the private
   key in a password manager and a second safe place.
7. **Set the secrets** above.
8. **Apply the migration** `nightly_backup`, then deploy. Sign-in checking is
   off for this function (`verify_jwt` in `supabase/config.toml`), because
   the start password takes its place.

   ```bash
   npx --no-install supabase functions deploy nightly-backup --remote=<project ref>
   ```

9. **Turn on the timer** in the SQL editor:

   ```sql
   select private.schedule_nightly_backup(
     'https://<project ref>.supabase.co/functions/v1/nightly-backup');
   ```

   On the test project, turn it off again after trying it:
   `select cron.unschedule('nightly-backup');`

10. **Run it once now** and check the function's logs and the bucket:

    ```sql
    select private.start_nightly_backup(
      'https://<project ref>.supabase.co/functions/v1/nightly-backup');
    ```

## Before a merge

After `npm run backup`, save a copy to R2 as well (decided 2026-12-25). In
production's SQL editor, start a run:

```sql
select private.start_nightly_backup(
  'https://lkaurrcarzzkbqdwqfge.supabase.co/functions/v1/nightly-backup');
```

About 15 seconds later, read its answer (kept for about 6 hours):

```sql
select status_code, content, created from net._http_response
order by id desc limit 1;
```

Merge only when `status_code` is 200, `saved` is the number of households
and `problems` is empty. `purged` counts deleted budgets' old copies cleaned up
by that run, usually 0. The files join that day's `daily/` folder, with the
time (UTC) in their names, and are deleted after 35 days like the others.

## If the public key is lost

It can be worked out from the private key, so no new pair is needed. In the
repo folder on a Mac, in a terminal of your own, as one line:

```bash
read -s "K?Private key: " && echo && printf %s "$K" | node --input-type=module -e 'import { identityToRecipient as r } from "age-encryption"; let k = ""; for await (const c of process.stdin) k += c; console.log(await r(k.trim()))'; unset K
```

## Check or restore a backup

Step by step, from the download to the restored budget: `docs/backups.md`.
