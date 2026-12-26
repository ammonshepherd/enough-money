# Checking and restoring a backup

Step-by-step instructions for the owner. In the Claude project, ask "how do I
check a backup?" or "how do I restore a backup?" to get these steps in chat.

Backup files are in three places:

| Where                                             | What                                                                           | Encrypted |
| ------------------------------------------------- | ------------------------------------------------------------------------------ | --------- |
| Cloudflare R2, `enough-money-backups`             | Every night and before every merge: `daily/` kept 35 days, `monthly/` 366 days | Yes       |
| `.backups/` in the enough-money folder on the Mac | Before every merge, the newest 5 runs                                          | No        |
| Your downloads                                    | Files you saved with Manage → Backup                                           | No        |

For a file that is not encrypted, skip "Open the file" below.

Never paste the private key into a chat, and use a terminal window of your
own, not one that Claude runs.

## Open the file

1. Sign in to the Cloudflare dashboard, then open R2 object storage →
   `enough-money-backups`.
2. Open `daily/` and the date you want, or `monthly/` and the month. There is
   one file per household for each run. The name holds the time (UTC) and ends
   with the start of the household's id. If you can't tell which household is
   yours, open one: the app shows its name when you check it.
3. Download the file. Its name ends in `.json.age`.
4. Open Terminal and go to the enough-money folder on the Mac.
5. Type `npm run backup:open ` with a space after it, drag the downloaded file
   into the window and press Return.
6. Copy the private key from your password manager, paste it and press Return.
   Nothing shows while you paste.
7. It says "Opened:" and where the file is: `.backups/opened-….json`.

If it won't open, the key or the download is wrong. Download the file again
and check that the key is the private one, which starts with
`AGE-SECRET-KEY-1`.

## Check a backup

This changes nothing in your budget. Do it every few months.

1. Open the file (above).
2. In EnoughMoney on the Mac, go to Manage → Restore from Backup.
3. Under Backup file, choose the opened file. `.backups` is a hidden folder:
   press Command + Shift + . (period) in the file window to see it.
4. The app checks the whole file and says what it holds: the household's name,
   when it was saved, how many accounts, envelopes, transactions and income
   rules, and which months. Check that the name, date and months are right.
   An error here means the file is not good: ask Claude to look into it.
5. Press Cancel. While your budget holds anything, there is no Restore button,
   so you can't overwrite it by accident.
6. Delete the opened file and the download, then empty the Trash. The opened
   file is not encrypted.

## Restore a backup

First, is a restore the right fix? It brings back a whole budget as it was
when the file was saved, and anything entered after that is missing. For one
wrong or deleted thing, ask Claude to look first.

A backup loads only into an empty budget: no accounts, transactions, income
rules, tags or payees. If yours still holds any, restore into a new sign-in.
The old budget stays as it is.

1. Save what is there now: Manage → Backup → Export all data.
2. Open the file (above), and check it as in "Check a backup", steps 2 to 5.
3. Get an empty budget:
   - **Yours is already empty:** use it, and go to step 4.
   - **Yours still holds something:** in the Supabase dashboard, open the
     production project → Authentication → Users → Invite user, with an email
     address that has no EnoughMoney account. Open the link in that email, set
     a password and create a budget. When setup starts, press Cancel setup on
     its first screen.
4. In the empty budget, go to Manage → Restore from Backup and choose the
   opened file.
5. Press Restore this backup. If it asks to delete this budget's groups and
   envelopes, agree: the backup's own take their place.
6. Wait for "Restored" and the counts. It is all or nothing, so an error means
   nothing was added.
7. Compare it with your bank: each account's balance, then Available to Assign
   and a few envelopes. Enter whatever happened after the backup was saved.
8. If other people share the budget, they leave the old household (Manage →
   Household → Leave household). Then invite them from the restored one. An
   invite to someone who already has an account sends no email; it shows on
   their Create household page.
9. Delete the opened file and the download, then empty the Trash.

Not in a backup: sign-ins, display names, household members and invites.
