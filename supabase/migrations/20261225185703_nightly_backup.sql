-- Nightly backups (docs/proposals/nightly-backups.md): each night the
-- database starts the nightly-backup Edge Function, which exports every
-- household with nightly_backup_export, encrypts each file and uploads it to
-- Cloudflare R2. Adds functions only: no table and no existing row changes,
-- and nothing runs until schedule_nightly_backup is called on the project
-- (supabase/functions/nightly-backup/README.md).

-- pg_cron is the timer; pg_net lets the database call a web address.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Every household's backup, the same JSON as Manage → Backup. Runs as its
-- owner, so only the service role (the Edge Function) may call it, and only
-- with the start password that schedule_nightly_backup keeps in Vault: the
-- Edge Function's address is public, and this is what turns strangers away.
create function public.nightly_backup_export(p_secret text)
returns table (household_id uuid, backup jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member record;
begin
  if not exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'nightly_backup_secret' and s.decrypted_secret = p_secret
  ) then
    raise exception 'Wrong backup password' using errcode = '28P01';
  end if;
  -- export_backup exports only for a member, so each household is exported
  -- as its owner (else a member), one statement at a time.
  for v_member in
    select distinct on (m.household_id) m.household_id, m.user_id
    from public.household_members m
    order by m.household_id, (m.role = 'owner') desc, m.user_id
  loop
    perform set_config(
      'request.jwt.claims',
      json_build_object('sub', v_member.user_id, 'role', 'authenticated')::text,
      true
    );
    household_id := v_member.household_id;
    backup := public.export_backup(v_member.household_id);
    return next;
  end loop;
  perform set_config('request.jwt.claims', '', true);
end;
$$;

revoke all on function public.nightly_backup_export(text) from public, anon, authenticated;
grant execute on function public.nightly_backup_export(text) to service_role;

-- What the timer runs: calls the Edge Function with the start password.
create function private.start_nightly_backup(p_function_url text)
returns bigint
language sql
security invoker
set search_path = ''
as $$
  select net.http_post(
    url := p_function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-backup-secret', (
        select s.decrypted_secret from vault.decrypted_secrets s
        where s.name = 'nightly_backup_secret'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
$$;

revoke all on function private.start_nightly_backup(text)
  from public, anon, authenticated, service_role;

-- Turns the nightly run on (or moves it to another address): makes the start
-- password if there is none, then sets the timer for 07:00 UTC. Run once per
-- project, in the SQL editor. Turn it off with
-- select cron.unschedule('nightly-backup');
create function private.schedule_nightly_backup(p_function_url text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_function_url !~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/nightly-backup$' then
    raise exception 'Not a nightly-backup address: %', p_function_url using errcode = '22023';
  end if;
  if not exists (
    select 1 from vault.decrypted_secrets s where s.name = 'nightly_backup_secret'
  ) then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'nightly_backup_secret',
      'Starts the nightly-backup Edge Function; can do nothing else'
    );
  end if;
  perform cron.schedule(
    'nightly-backup',
    '0 7 * * *',
    format('select private.start_nightly_backup(%L)', p_function_url)
  );
end;
$$;

revoke all on function private.schedule_nightly_backup(text)
  from public, anon, authenticated, service_role;
