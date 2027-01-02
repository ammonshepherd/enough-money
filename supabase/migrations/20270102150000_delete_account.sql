-- Deleting an account and everything in it (docs/proposals/delete-account.md).
-- Adds delete_account_data, which the delete-account Edge Function calls once
-- it has checked the password, and a list of deleted budgets (random ids and
-- dates only) from which the nightly backup deletes their copies in R2 as
-- each copy's 30-day lock ends. No existing rows change.

-- Budgets deleted in any way (delete_budget too) whose backup copies are
-- still to be deleted. Never a name or an email. A row goes once its last
-- copy is gone.
create table private.deleted_households (
  household_id uuid primary key,
  deleted_at timestamptz not null default now()
);
-- No policies: only the functions below, which run as its owner, reach it.
alter table private.deleted_households enable row level security;
revoke all on private.deleted_households from public, anon, authenticated, service_role;

create function private.remember_deleted_household()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.deleted_households (household_id) values (old.id)
    on conflict (household_id) do nothing;
  return null;
end;
$$;
revoke all on function private.remember_deleted_household() from public, anon, authenticated;

create trigger households_remember_deleted
  after delete on public.households
  for each row execute function private.remember_deleted_household();

-- Deletes a person: their sign-in and every trace of them, all or nothing.
-- p_choices says what happens to each budget they own, one object each:
--   {"household_id": "…", "name": "…"}     delete it; the name was typed
--   {"household_id": "…", "give_to": "…"}  that member becomes its owner
-- Budgets other people own stay, without them. It trusts p_user_id, so only
-- the service role (the Edge Function) may call it.
--
-- The sign-in goes in the same transaction (and with it, by cascade, its
-- sessions and memberships) instead of through Supabase Auth's admin API
-- afterwards, so a person is never left half deleted, and a budget they make
-- in the same moment on another device can't outlive them.
create function public.delete_account_data(p_user_id uuid, p_choices jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_choice record;
  v_name text;
begin
  select lower(trim(email)) into v_email from auth.users where id = p_user_id for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_choices) is distinct from 'array' then
    raise exception 'Say what happens to each budget' using errcode = '22023';
  end if;

  -- Joining locks the household too, so nobody joins one halfway through.
  perform 1 from public.households h
    where h.id in (
      select household_id from public.household_members where user_id = p_user_id and role = 'owner'
    )
    order by h.id
    for update;
  if (
    select array_agg(household_id order by household_id) from public.household_members
    where user_id = p_user_id and role = 'owner'
  ) is distinct from (
    select array_agg((c ->> 'household_id')::uuid order by (c ->> 'household_id')::uuid)
    from jsonb_array_elements(p_choices) c
  ) then
    raise exception 'Your budgets have changed. Go back and check them again.'
      using errcode = '23514';
  end if;

  for v_choice in
    select (c ->> 'household_id')::uuid as household_id,
           (c ->> 'give_to')::uuid as give_to,
           c ->> 'name' as name
    from jsonb_array_elements(p_choices) c
  loop
    if v_choice.give_to is not null then
      update public.household_members set role = 'owner'
        where household_id = v_choice.household_id and user_id = v_choice.give_to
          and user_id <> p_user_id;
      if not found then
        raise exception 'The person you chose no longer shares that budget. Go back and check again.'
          using errcode = '23514';
      end if;
    else
      select name into v_name from public.households where id = v_choice.household_id;
      if trim(v_choice.name) is distinct from trim(v_name) then
        raise exception 'Type the name of each budget you are deleting' using errcode = '23514';
      end if;
      delete from public.households where id = v_choice.household_id;
    end if;
  end loop;

  -- Neither of these goes with the sign-in.
  delete from public.household_invites where email = v_email;
  delete from auth.flow_state where user_id = p_user_id;
  delete from auth.users where id = p_user_id;
end;
$$;
revoke all on function public.delete_account_data(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.delete_account_data(uuid, jsonb) to service_role;

-- For the nightly backup: the deleted budgets that may still have copies.
-- Copies are named by the first 8 characters of the id, so `name_shared`
-- says another budget's copies look the same, and then none are deleted.
create function public.deleted_households_to_purge()
returns table (household_id uuid, deleted_at timestamptz, name_shared boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select d.household_id, d.deleted_at, exists (
    select 1 from public.households h
    where left(h.id::text, 8) = left(d.household_id::text, 8)
  )
  from private.deleted_households d
  order by d.deleted_at, d.household_id;
$$;
revoke all on function public.deleted_households_to_purge() from public, anon, authenticated;
grant execute on function public.deleted_households_to_purge() to service_role;

-- And: the last copy of one is gone.
create function public.forget_deleted_household(p_household_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.deleted_households where household_id = p_household_id;
$$;
revoke all on function public.forget_deleted_household(uuid) from public, anon, authenticated;
grant execute on function public.forget_deleted_household(uuid) to service_role;
