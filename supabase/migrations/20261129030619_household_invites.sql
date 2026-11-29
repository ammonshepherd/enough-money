-- Inviting people into a household (v0.60.0). The household's owner
-- invites an email address (Manage → Household); the invite-household-member
-- Edge Function records it here and sends Supabase's Invite user email. The
-- invited person sees the invite once signed in and joins as a member, which
-- needs their own household (if any) to hold no budget and nobody else. A
-- household holds at most 5 people, counting invites. Only the owner invites,
-- cancels invites and removes members; a member may leave. Membership changes
-- no budget data.

create table public.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  -- Kept lowercased and trimmed, so matching an account's email is exact.
  email text not null check (
    email = lower(trim(email)) and length(email) between 3 and 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
  ),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (household_id, email)
);

create index household_invites_email_idx on public.household_invites (email);
create index household_invites_invited_by_idx on public.household_invites (invited_by);

alter table public.household_invites enable row level security;
-- Members see their household's invites. Every write goes through the
-- functions below.
create policy member_select on public.household_invites
  for select to authenticated using (private.is_household_member(household_id));
grant select on public.household_invites to authenticated;

create function private.is_household_owner(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.household_members
    where household_id = p_household_id and user_id = (select auth.uid()) and role = 'owner'
  );
$$;
revoke all on function private.is_household_owner(uuid) from public;
grant execute on function private.is_household_owner(uuid) to authenticated;

-- The same tables restore_backup checks: a household holding none of them
-- has no budget yet.
create function private.household_is_empty(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not (
    exists (select 1 from public.accounts where household_id = p_household_id)
    or exists (select 1 from public.category_groups where household_id = p_household_id)
    or exists (select 1 from public.categories where household_id = p_household_id)
    or exists (select 1 from public.category_months where household_id = p_household_id)
    or exists (select 1 from public.transactions where household_id = p_household_id)
    or exists (select 1 from public.income_rules where household_id = p_household_id)
    or exists (select 1 from public.tags where household_id = p_household_id)
    or exists (select 1 from public.payees where household_id = p_household_id)
    or exists (select 1 from public.envelope_goals where household_id = p_household_id)
    or exists (select 1 from public.month_plans where household_id = p_household_id)
  );
$$;
revoke all on function private.household_is_empty(uuid) from public;

-- The signed-in user's email as Supabase Auth has it now, lowercased.
create function private.my_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(trim(email)) from auth.users where id = (select auth.uid());
$$;
revoke all on function private.my_email() from public;

-- Records an invite and returns its id. Only the owner; at most 5 people.
create function public.invite_household_member(p_household_id uuid, p_email text)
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
    raise exception 'Only the household''s owner can invite people' using errcode = '42501';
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
    raise exception 'They already belong to this household' using errcode = '23505';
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
    raise exception 'A household can have at most 5 people, counting invites'
      using errcode = '23514';
  end if;
  insert into public.household_invites (household_id, email, invited_by)
    values (p_household_id, v_email, v_user)
    returning id into v_id;
  return v_id;
end;
$$;

-- The owner takes an invite back.
create function public.cancel_household_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.household_invites
    where id = p_invite_id and private.is_household_owner(household_id);
  if not found then
    raise exception 'Invite not found' using errcode = 'P0002';
  end if;
end;
$$;

-- The household's people with their emails (members only), owner first.
create function public.household_people(p_household_id uuid)
returns table (user_id uuid, email text, role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_household_member(p_household_id) then
    raise exception 'You are not a member of this household' using errcode = '42501';
  end if;
  return query
    select m.user_id, coalesce(u.email, '')::text, m.role
    from public.household_members m left join auth.users u on u.id = m.user_id
    where m.household_id = p_household_id
    order by m.role = 'owner' desc, lower(u.email);
end;
$$;

-- Invites to the signed-in user's email, with the household's name and who
-- sent each.
create function public.my_household_invites()
returns table (id uuid, household_name text, invited_by_email text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, h.name, coalesce(u.email, '')::text, i.created_at
  from public.household_invites i
    join public.households h on h.id = i.household_id
    left join auth.users u on u.id = i.invited_by
  where i.email = private.my_email()
  order by i.created_at;
$$;

-- Joins the invite's household as a member and returns its id. A household
-- of one's own goes first, but only while it holds no budget and nobody else.
create function public.accept_household_invite(p_invite_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_target uuid;
  v_current uuid;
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

  select household_id into v_current from public.household_members where user_id = v_user;
  if v_current = v_target then
    delete from public.household_invites where id = p_invite_id;
    return v_target;
  end if;
  if v_current is not null then
    if exists (
      select 1 from public.household_members where household_id = v_current and user_id <> v_user
    ) then
      raise exception 'You already share a household with other people. Leave it first (Manage → Household).'
        using errcode = '23514';
    end if;
    if not private.household_is_empty(v_current) then
      raise exception 'Your own household already holds a budget, so you can''t join another. Only an empty household can be swapped for an invite.'
        using errcode = '23514';
    end if;
    -- Its invites go with it.
    delete from public.households where id = v_current;
  end if;

  -- The invite already held a place, so the household has room.
  delete from public.household_invites where id = p_invite_id;
  insert into public.household_members (household_id, user_id, role)
    values (v_target, v_user, 'member');
  return v_target;
end;
$$;

-- The invited person says no.
create function public.decline_household_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.household_invites where id = p_invite_id and email = private.my_email();
  if not found then
    raise exception 'Invite not found' using errcode = 'P0002';
  end if;
end;
$$;

-- The owner takes a member out of the household (never the owner).
create function public.remove_household_member(p_household_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_household_owner(p_household_id) then
    raise exception 'Only the household''s owner can remove people' using errcode = '42501';
  end if;
  delete from public.household_members
    where household_id = p_household_id and user_id = p_user_id and role <> 'owner';
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
end;
$$;

-- A member leaves; the owner cannot.
create function public.leave_household(p_household_id uuid)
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
    raise exception 'The owner can''t leave the household' using errcode = '23514';
  end if;
  delete from public.household_members where household_id = p_household_id and user_id = v_user;
  if not found then
    raise exception 'You are not a member of this household' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.invite_household_member(uuid, text) from public, anon;
revoke all on function public.cancel_household_invite(uuid) from public, anon;
revoke all on function public.household_people(uuid) from public, anon;
revoke all on function public.my_household_invites() from public, anon;
revoke all on function public.accept_household_invite(uuid) from public, anon;
revoke all on function public.decline_household_invite(uuid) from public, anon;
revoke all on function public.remove_household_member(uuid, uuid) from public, anon;
revoke all on function public.leave_household(uuid) from public, anon;
grant execute on function public.invite_household_member(uuid, text) to authenticated;
grant execute on function public.cancel_household_invite(uuid) to authenticated;
grant execute on function public.household_people(uuid) to authenticated;
grant execute on function public.my_household_invites() to authenticated;
grant execute on function public.accept_household_invite(uuid) to authenticated;
grant execute on function public.decline_household_invite(uuid) to authenticated;
grant execute on function public.remove_household_member(uuid, uuid) to authenticated;
grant execute on function public.leave_household(uuid) to authenticated;
