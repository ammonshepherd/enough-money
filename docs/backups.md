# Checking and restoring a backup

Step-by-step instructions for the owner. In the Claude project, ask "how do I
check a backup?" or "how do I restore a backup?" to get these steps in chat.

Backup files are in three places:

| Where                                             | What                                                                           | Encrypted |
| ------------------------------------------------- | ------------------------------------------------------------------------------ | --------- |
| Cloudflare R2, `enough-money-backups`             | Every night and before every merge: `daily/` kept 35 days, `monthly/` 366 days | Yes       |
| `.backups/` in the enough-money folder on the Mac | Before every merge, the newest 5 runs                                          | No        |
| Your downloads                                    | Files you saved with Manage → Backup                                           | No        |

The copies of a deleted budget go sooner (v0.79.0): each one in R2 is deleted
once it is 30 days old, so all are gone within 31 days. Until then a budget
deleted by mistake can still be restored from its newest copy.

For a file that is not encrypted, skip "Open the file" below.

Never paste the private key into a chat, and use a terminal window of your
own, not one that Claude runs.

## Open the file

1. Sign in to the Cloudflare dashboard, then open R2 object storage →
   `enough-money-backups`.
2. Open `daily/` and the date you want, or `monthly/` and the month. There is
   one file per budget for each run. The name holds the time (UTC) and ends
   with the start of the budget's id. If you can't tell which budget is
   which, open one: the app shows its name when you check it.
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
4. The app checks the whole file and says what it holds: the budget's name,
   when it was saved, how many accounts, envelopes, transactions and income
   rules, and which months. Check that the name, date and months are right.
   An error here means the file is not good: ask Claude to look into it.
5. Press Cancel. Nothing is made until you press Create budget, and even
   then your other budgets stay as they are.
6. Delete the opened file and the download, then empty the Trash. The opened
   file is not encrypted.

## Restore a backup

First, is a restore the right fix? It brings back a whole budget as it was
when the file was saved, and anything entered after that is missing. For one
wrong or deleted thing, ask Claude to look first.

A restore always makes a new budget (since v0.77.0). The ones you have stay as
they are.

1. Open the file (above), and check it as in "Check a backup", steps 2 to 4.
2. Change the budget's name if you like. To share it with the same people,
   leave "Share it with the same people" on; it shows when the budget open now
   is shared.
3. Press Create budget. The restored budget opens. It is all or nothing, so an
   error means nothing was added.
4. Compare it with your bank: each account's balance, then Available to Assign
   and a few envelopes. Enter whatever happened after the backup was saved.
5. Everyone who shares it opens it once on their own device: Manage → Budgets,
   then tap it.
6. When you no longer need the old budget, open it and go to Manage → Budgets →
   Delete this budget. Save a backup of it first. There is no hurry: it does no
   harm in the list.
7. Delete the opened file and the download, then empty the Trash.

No budget at all, for example with a new sign-in? On "Name your budget", press
"Restore from a backup file instead".

Not in a backup: sign-ins, display names, the people in a budget and invites.
