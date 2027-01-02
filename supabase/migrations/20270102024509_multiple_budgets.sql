-- More than one budget per person (docs/proposals/multiple-budgets.md). A
-- budget is a household, so this only lets a person belong to several: it
-- drops the one-household rule and adds create_budget and delete_budget.
-- Joining by invite now adds a budget instead of replacing the person's own.
-- No existing rows change, and every Row Level Security policy stays as it
-- is: each already checks membership of the row's own household.

-- The unique constraint was also the index that finds a person's households.
alter table public.household_members
  drop constraint household_members_user_id_key;
create index household_members_user_id_idx on public.household_members (user_id);

-- A person can be in at most 20 budgets, so a mistake or a loop can't make
-- hundreds. Raises when p_user_id has no room for one more.
create function private.check_budget_room(p_user_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.household_members where user_id = p_user_id) >= 20 then
    if p_user_id = (select auth.uid()) then
      raise exception 'You already have 20 budgets, the most a person can have'
        using errcode = '23514';
    end if;
    raise exception 'Someone you share with already has 20 budgets, the most a person can have'
      using errcode = '23514';
  end if;
end;
$$;
revoke all on function private.check_budget_room(uuid) from public;

-- Creates a household owned by the signed-in user, with the starter
-- envelopes, its setup still to do. Was: refused a second one.
create or replace function public.create_household(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_household uuid;
  v_monthly uuid;
  v_frequent uuid;
begin
  if v_user is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  perform private.check_budget_room(v_user);
  insert into public.households (name, setup_step) values (p_name, 'setup')
    returning id into v_household;
  insert into public.household_members (household_id, user_id, role)
    values (v_household, v_user, 'owner');

  insert into public.category_groups (household_id, name, position)
    values (v_household, 'Monthly', 0) returning id into v_monthly;
  insert into public.category_groups (household_id, name, position)
    values (v_household, 'Frequent', 1) returning id into v_frequent;
  insert into public.categories (household_id, group_id, name, position)
    values (v_household, v_monthly, 'Rent/Mortgage', 0),
           (v_household, v_monthly, 'Utilities', 1),
           (v_household, v_monthly, 'Phone', 2),
           (v_household, v_frequent, 'Groceries', 0),
           (v_household, v_frequent, 'Gas', 1),
           (v_household, v_frequent, 'General', 2);
  return v_household;
end;
$$;

-- Makes a budget and returns its id, all or nothing. Without p_backup it
-- starts from scratch (create_household). With one it holds what the file
-- holds, under p_name, and setup is skipped: 'assign' when p_to_assign (a
-- copied budget, whose money is all still to assign), else 'done'. With
-- p_people_of, the other members of that household, which the caller must
-- belong to, join as members.
create function public.create_budget(
  p_name text,
  p_backup jsonb default null,
  p_people_of uuid default null,
  p_to_assign boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_household uuid;
  v_person uuid;
begin
  if v_user is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_people_of is not null and not private.is_household_member(p_people_of) then
    raise exception 'You are not a member of this budget' using errcode = '42501';
  end if;

  if p_backup is null then
    v_household := public.create_household(p_name);
  else
    perform private.check_budget_room(v_user);
    insert into public.households (name, setup_step)
      values (p_name, case when p_to_assign then 'assign' else 'done' end)
      returning id into v_household;
    insert into public.household_members (household_id, user_id, role)
      values (v_household, v_user, 'owner');
    -- It checks the file, and names the household as the file does.
    perform public.restore_backup(v_household, p_backup);
    update public.households set name = p_name where id = v_household;
  end if;

  for v_person in
    select user_id from public.household_members
    where household_id = p_people_of and user_id <> v_user
  loop
    perform private.check_budget_room(v_person);
    insert into public.household_members (household_id, user_id, role)
      values (v_household, v_person, 'member');
  end loop;
  return v_household;
end;
$$;
revoke all on function public.create_budget(text, jsonb, uuid, boolean) from public, anon;
grant execute on function public.create_budget(text, jsonb, uuid, boolean) to authenticated;

-- The owner deletes a budget with everything in it, for everyone in it.
create function public.delete_budget(p_household_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_household_owner(p_household_id) then
    raise exception 'Only the budget''s owner can delete it' using errcode = '42501';
  end if;
  delete from public.households where id = p_household_id;
end;
$$;
revoke all on function public.delete_budget(uuid) from public, anon;
grant execute on function public.delete_budget(uuid) to authenticated;

-- Joins the invite's household as a member and returns its id. Was: a
-- household of one's own had to be empty, and was deleted.
create or replace function public.accept_household_invite(p_invite_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_target uuid;
begin
  if v_user is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select household_id into v_target from public.household_invites
    where id = p_invite_id and email = private.my_email();
  if v_target is null then
    raise exception 'Invite not found' using errcode = 'P0002';
  end if;
  perform 1 from public.households where id = v_target for update;

  if not exists (
    select 1 from public.household_members where household_id = v_target and user_id = v_user
  ) then
    perform private.check_budget_room(v_user);
    -- The invite already held a place, so the household has room.
    insert into public.household_members (household_id, user_id, role)
      values (v_target, v_user, 'member');
  end if;
  delete from public.household_invites where id = p_invite_id;
  return v_target;
end;
$$;

-- Only accept_household_invite used it.
drop function private.household_is_empty(uuid);

-- Was: no check, since a person had one household. The functions that change
-- several rows already refused to mix households; this one relied on that.
create or replace function public.move_between_envelopes(
  p_from_category_id uuid, p_to_category_id uuid, p_month text, p_amount bigint
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_amount <= 0 then
    raise exception 'Amount must be positive' using errcode = '22023';
  end if;
  if (select household_id from public.categories where id = p_from_category_id)
     is distinct from (select household_id from public.categories where id = p_to_category_id) then
    raise exception 'Both envelopes must be in the same budget' using errcode = '22023';
  end if;
  perform public.adjust_category_month(p_from_category_id, p_month, -p_amount, 0);
  perform public.adjust_category_month(p_to_category_id, p_month, p_amount, 0);
end;
$$;

-- The app says "budget" where it said "household", so the messages these
-- raise do too. Nothing else in them changes.
create or replace function public.invite_household_member(p_household_id uuid, p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_email text := lower(trim(coalesce(p_email, '')));
  v_people int;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if not private.is_household_owner(p_household_id) then
    raise exception 'Only the budget''s owner can invite people' using errcode = '42501';
  end if;
  if length(v_email) not between 3 and 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  -- One invite at a time per household, so two can't both take the last place.
  perform 1 from public.households where id = p_household_id for update;
  if exists (
    select 1 from public.household_members m join auth.users u on u.id = m.user_id
    where m.household_id = p_household_id and lower(trim(u.email)) = v_email
  ) then
    raise exception 'They already share this budget' using errcode = '23505';
  end if;
  if exists (
    select 1 from public.household_invites where household_id = p_household_id and email = v_email
  ) then
    raise exception 'They are already invited' using errcode = '23505';
  end if;
  select (select count(*) from public.household_members where household_id = p_household_id)
       + (select count(*) from public.household_invites where household_id = p_household_id)
    into v_people;
  if v_people >= 5 then
    raise exception 'A budget can have at most 5 people, counting invites'
      using errcode = '23514';
  end if;
  insert into public.household_invites (household_id, email, invited_by)
    values (p_household_id, v_email, v_user)
    returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.remove_household_member(p_household_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_household_owner(p_household_id) then
    raise exception 'Only the budget''s owner can remove people' using errcode = '42501';
  end if;
  delete from public.household_members
    where household_id = p_household_id and user_id = p_user_id and role <> 'owner';
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.leave_household(p_household_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if exists (
    select 1 from public.household_members
    where household_id = p_household_id and user_id = v_user and role = 'owner'
  ) then
    raise exception 'The owner can''t leave the budget' using errcode = '23514';
  end if;
  delete from public.household_members where household_id = p_household_id and user_id = v_user;
  if not found then
    raise exception 'You are not a member of this budget' using errcode = '42501';
  end if;
end;
$$;
