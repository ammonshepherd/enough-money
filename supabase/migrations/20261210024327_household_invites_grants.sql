-- household_invites (v0.60.0) granted SELECT to authenticated but, unlike
-- every other table since income_rules, never revoked Postgres's default
-- table rights first. anon and authenticated kept INSERT, UPDATE, DELETE,
-- TRUNCATE, REFERENCES and TRIGGER on it. Row level security already blocked
-- the writes (the table has only a select policy), but TRUNCATE ignores row
-- level security. Leave only what the app uses: members read their
-- household's invites; every write goes through the security definer
-- functions.
revoke all on public.household_invites from anon, authenticated;
grant select on public.household_invites to authenticated;
