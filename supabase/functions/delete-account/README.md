# delete-account

The Edge Function behind **Manage → Account Info → Delete account** (v0.79.0):
deletes the signed-in person, their budgets and everything else about them.
Why it works this way: `docs/proposals/delete-account.md`.

- `index.ts`: the function (Deno).
  1. Supabase Auth says who is signed in, from their own token, and checks the
     password they typed. It is checked here, not only in the browser, so an
     unlocked phone is not enough.
  2. With the project's secret key it calls `delete_account_data`, which
     deletes each budget they own or hands it to the member they chose, and
     then deletes their invites, leftover sign-in codes and sign-in, all or
     nothing. When the choices no longer fit their budgets, nothing changes
     and the app says so.
  3. Through Bird it emails the owner the person's address, to delete any
     feedback or support emails from them, and then that email. If this fails
     the deletion stands, and the function's log says the owner wasn't told.
- `deletion.ts`: the pure parts (reading the request, Auth's answer, the email),
  unit-tested by `deletion.test.ts` with Vitest.

The app calls it with
`supabase.functions.invoke("delete-account", { body: { password, choices } })`,
where each choice is `{ householdId, name }` (delete it; the name was typed) or
`{ householdId, giveTo }` (a member's user id). It gets `{ deleted: true }`, or
`{ error: "…" }` written for people.

The encrypted backup copies of a deleted budget are not touched here: the
database lists the budget, and `nightly-backup` deletes each copy once its
30-day lock has ended.

## Secrets

None of its own. Supabase gives every function its URL and keys, and
`BIRD_API_KEY`, `FEEDBACK_TO` and `FEEDBACK_FROM` are `send-feedback`'s. The
secret key bypasses Row Level Security, so it is used only for the one
database call, never sent anywhere else and never logged. Neither is the
person's email or id.

## Deploy

Deployed by hand, not by `deploy.yml`, after the `delete_account` migration is
applied and before the app that calls it. Deploy again only when the function
changes, or `send-feedback/email.ts` or `invite-household-member/invite.ts`,
which it shares.

```bash
npx --no-install supabase functions deploy delete-account --remote=kiqbgjgvptgknmboazaq
npx --no-install supabase functions deploy delete-account --remote=lkaurrcarzzkbqdwqfge
```

JWT verification stays on (the default), so Supabase turns away calls with no
valid sign-in before the function runs. The integration tests only ask it to
refuse a wrong password, since a real deletion would email the owner; they
call the SQL function directly for the rest.
