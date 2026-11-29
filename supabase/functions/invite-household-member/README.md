# invite-household-member

The Edge Function behind **Manage → Household → Send invite** (v0.60.0).
The household's owner invites an email address into the household.

- `index.ts`: the function (Deno).
  1. As the signed-in user (their own token and the publishable key), it
     calls `invite_household_member`, which checks they are the owner, the
     email and the 5-person limit, and records the invite.
  2. With the project's secret key, it calls Supabase Auth's
     `POST /auth/v1/invite`, which sends the **Invite user** email (the
     template in `supabase/templates/`, through Bird's SMTP), exactly as the
     dashboard's Invite user does. An email that already has an account is
     refused by Auth (`email_exists`): no email goes out, and the app tells
     the owner the person will see the invite when they sign in.
  3. If Auth can't send the email, it cancels the invite again.
- `invite.ts`: the pure parts (reading the request and keys, reading Auth's
  answer), unit-tested by `invite.test.ts` with Vitest.

The app calls it with
`supabase.functions.invoke("invite-household-member", { body: { householdId, email } })`
and gets `{ outcome: "emailed" | "existingAccount" }`, or `{ error: "…" }`
written for people.

## Secrets

None to set. Supabase gives every function `SUPABASE_URL`, the
publishable and secret keys (`SUPABASE_PUBLISHABLE_KEYS`,
`SUPABASE_SECRET_KEYS`; the legacy `SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` are used when the new ones are missing). The
secret key bypasses Row Level Security, so it is used only for the one Auth
call, never sent anywhere else and never logged.

## Deploy

Deployed by hand, not by `deploy.yml`, after the `household_invites`
migration is applied. Deploy again only when the function changes.

```bash
npx --no-install supabase functions deploy invite-household-member --remote=lkaurrcarzzkbqdwqfge
npx --no-install supabase functions deploy invite-household-member --remote=kiqbgjgvptgknmboazaq
```

JWT verification stays on (the default), so Supabase turns away calls with
no valid sign-in before the function runs. On the test project, invites
to made-up addresses would really be emailed: the integration tests call
the SQL functions directly instead.
