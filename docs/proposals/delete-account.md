# Proposal: delete your account and everything in it

Status: **approved 2027-01-02, shipped in v0.79.0.** Written 2027-01-02 against
v0.77.0.

Picture (made-up people): `docs/mockups/delete-account.png`.

## The request

A person can delete their budgets and their account completely, from the app.
It wipes everything about them stored anywhere, except on the owner's Mac.

## In short

- **Budget math: no change.**
- Manage → Account Info gets Delete account. The person says what happens to
  each budget, types their password, and it is done at once.
- Everything in the live database goes immediately. Two things can't:
  encrypted backups, which are locked for 30 days, and feedback emails already
  in the owner's inbox.
- It needs one migration, one new Edge Function and a change to the nightly
  backup function.

## Where a person's data is, and what happens to it

| Where                                                                | Today, if only the sign-in is deleted                   | With this                                                                                                                                                               |
| -------------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Their budgets (Supabase)                                             | **Stay**, with nobody able to open them                 | Deleted at once, or given to someone who shares them                                                                                                                    |
| Sign-in: email, password, display name, sessions with IP and browser | Deleted                                                 | Deleted at once                                                                                                                                                         |
| Leftover sign-in codes (`auth.flow_state`)                           | **Stay**, with the person's id                          | Deleted at once                                                                                                                                                         |
| Invites sent to their email                                          | **Stay**                                                | Deleted at once                                                                                                                                                         |
| Budgets someone else owns                                            | They leave; the budget stays                            | The same                                                                                                                                                                |
| Nightly backups (Cloudflare R2, encrypted)                           | Stay up to 35 days, monthly copies 366                  | Each copy deleted the day its 30-day lock ends: all gone within 31 days                                                                                                 |
| This device: open budget, layout, theme, unsaved plan                | Stay                                                    | Deleted at once                                                                                                                                                         |
| Their other devices                                                  | Stay                                                    | Unsaved plans deleted when the sign-in there ends (within an hour of use). Display choices too if the app opens within that hour; otherwise they stay under a random id |
| Feedback and support emails (owner's inbox)                          | Stay                                                    | Deleted by the owner, whom an email reminds                                                                                                                             |
| Bird (sends the emails)                                              | Expire by themselves                                    | The same: email content and traffic data after 72 hours, by [its terms](https://bird.com/legal/dpa). Usage records may stay longer                                      |
| Supabase's logs                                                      | [1 day](https://supabase.com/docs/guides/platform/logs) | The same                                                                                                                                                                |
| The owner's Mac (`.backups/`)                                        | Until 5 newer runs replace them                         | The same                                                                                                                                                                |
| Backup files the person saved                                        | Stay                                                    | The same: they are the person's own, and the last screen says so                                                                                                        |

Checked on production: Supabase keeps no sign-in history in the database
(`auth.audit_log_entries` is empty), and no files are stored in Supabase
Storage. Supabase makes no backups of its own on the Free plan. The audit log
setting must stay off, or that table would keep emails and IP addresses after
a deletion.

## What the person sees

1. **Manage → Account Info → Delete account…**, at the bottom. Someone with no
   budget finds it on "Name your budget" too.
2. **Each budget, and what happens to it:**
   - Theirs alone: deleted, with Save a backup beside it.
   - Every budget to be deleted, shared or not, has its own "Type “⟨name⟩” to
     delete it" field, as Delete this budget has (decided 2027-01-01). One
     given away or left needs no typing.
   - Theirs and shared: they choose, for each one, to give it to someone who
     shares it or to delete it for everyone.
   - Someone else's: they leave, and it stays for the others. What they
     entered there stays too, and nothing shows who entered it.
3. **Their password**, then Delete my account for good, which stays off until
   every name matches. There is no undo and no waiting period.
4. **A last screen** says it is done and by which date the backups are gone.

They can come back later only if invited again, as a new person.

## Decided

### 1. How fast should the backups go?

Decided 2027-01-01: A.

The lock is there so that nobody, not even someone who steals the function's
key, can destroy the backups. So nothing can delete a copy in its first 30
days without weakening that.

| Option                                                           | Everything gone within | What it costs                                                                     |
| ---------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------- |
| **A. Keep the 30-day lock, delete each copy the day it unlocks** | **31 days**            | **Nothing**                                                                       |
| B. Shorten the lock to 7 days, then the same                     | 8 days                 | An attack or a bad bug not noticed for a week could cost every budget its backups |
| C. Remove the lock and delete the copies at once                 | The same day           | A stolen key could delete every budget's backups                                  |
| D. Change nothing                                                | 366 days               | Not what was asked for                                                            |

With A a budget deleted by mistake can also still be rescued for 30 days: the
owner opens the newest copy and sends the person the file.

This covers **Delete this budget** (v0.77.0) as well, whose monthly copies now
stay for up to a year.

### 2. What happens to a shared budget when its owner leaves?

Decided 2027-01-01: A.

- **A. The owner of the budget chooses for each one: give it to someone who
  shares it, or delete it for everyone.** Nothing is chosen
  beforehand, so it is always a decision. The new owner is told by seeing
  "Owner" in Manage → Budgets.
- B. It is always deleted for everyone. Simple, but one person's choice can
  erase a partner's years of records.
- C. It always goes to the member who joined first. Nobody loses anything,
  but the person leaving can't wipe what they entered.

## How it would be built

**The order matters.** The Edge Function does these in turn:

1. Checks the sign-in and the password with Supabase Auth. It is checked here
   and not only in the browser, so an unlocked phone is not enough.
2. Calls one SQL function that, all or nothing, deletes or hands over the
   budgets, and removes memberships, invites, leftover codes and the sign-in.
3. Emails the owner.

If step 2 fails, nothing has changed. If step 3 fails, the deletion still
counts.

Changed while building: the sign-in was to be deleted afterwards through
Supabase Auth's admin API. In the same database step, nobody can be left half
deleted.

**Database (one migration, no existing rows change)**

- `delete_account_data(user, choices)`, for the service role only. It refuses
  when a typed name isn't the budget's name, when the new owner isn't a
  member, and when the choices don't match the budgets the person owns now,
  for example because someone joined one a minute ago.
- `private.deleted_households`: the random id of each deleted budget and the
  day it was deleted, filled by a trigger, so Delete this budget is covered
  too. No name, no email. A row goes once its last copy is gone.
- Two service-role functions let the nightly backup read that list and clear a
  row.

**Edge Functions**

- `delete-account`, new, as described above.
- `nightly-backup` then also deletes the listed budgets' copies older than 30
  days, from `daily/` and `monthly/`.
  - It works only from the list, never from "this budget is missing", so a
    damaged or emptied database can't make it delete backups.
  - File names carry only the first 8 characters of a budget's id. If another
    budget shares them, it deletes nothing and emails the owner.
  - Its bucket listing stops at 1,000 names today, so it must learn to read
    further pages.
  - A failure is reported to the owner like any other backup problem.

**The email to the owner** names the address, and asks to delete that
person's feedback and support emails and then this one. It is the only
message kept about them.

**App**

- `src/models/deleteAccount.ts` (what happens to each budget, when it is
  ready), a controller, and the page. The memory store enforces the same
  rules.
- Clearing a device removes every saved setting with the person's id, and the
  unsaved plan draft. Sign out keeps today's behaviour.
- Another device can't tell a deleted account from any other ended sign-in
  once its token has run out, so then it forgets only unsaved plans, which
  hold amounts (found while building).
- After a deletion, a token on another device works for up to an hour, but it
  reaches nothing: Row Level Security finds no budget for it.

**Tests**

- Someone who shares a budget, or doesn't, can't delete another person.
- A wrong password deletes nothing, and neither does a missing or wrong budget
  name.
- After a deletion no table holds the person's id or email, checked against
  every table, so a table added later can't be forgotten.
- A handed-over budget is whole and its new owner can invite and delete.
- Copies younger than 30 days, and every other budget's copies, are never
  deleted.

It is a feature version, in one release. The migration and both functions go
to the test project first, and to production only with the owner's yes.

**Once, after it ships:** budgets deleted before then are not on the list, so
their old copies are looked for and added by hand, with the owner's yes.

## Also changes

- The privacy policy: its parts on deletion, how long backups are kept and who
  gets a shared budget. Until this ships, deletion stays by hand on request.
- SPEC.md, CLAUDE.md, `docs/backups.md` and the Getting Started guide.

## Left out for now

- **Stopping the backups on the Mac.** A separate decision; the backup before
  each merge stays until then.
- **Handing a budget to someone without leaving.** The same SQL could do it
  later.
- **Invited people who never signed in.** Their unused sign-in stays when the
  invite is cancelled or its budget deleted, as today. It belongs with the
  planned limit on invites.
