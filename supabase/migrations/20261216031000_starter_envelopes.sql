-- v0.70.0: first-time setup (docs/proposals/onboarding.md).
--
-- households.setup_step: where a budget is in its one-time setup. 'setup'
-- while the setup overlay is to show (a new budget), 'assign' once it is
-- finished and the Budget page's assign notice is to show, 'done' after.
-- Kept with the household, not on a device, so another phone or member
-- never sees the overlay again. Existing households become 'done' (the
-- column's default); no other existing rows change. Members may set it.
--
-- Starter envelopes: every new
-- budget is created with two groups and six envelopes, so a new budget
-- never has to ask for them:
--   Monthly:  Rent/Mortgage, Utilities, Phone
--   Frequent: Groceries, Gas, General
-- Existing households get none: no existing rows change.
--
-- Because a new budget now always has envelopes, a budget that holds only
-- envelopes and groups (with their Planned amounts, goals, due dates and
-- Expected income) still counts as empty: joining another household
-- (accept_household_invite deletes the old one, envelopes included) and
-- Restore from Backup (which now deletes them first, as the caller, so Row
-- Level Security still applies) both still work. The
-- app says so and asks before either. Anything more (accounts,
-- transactions, income rules, tags, payees) is still refused.

alter table public.households
  add column if not exists setup_step text not null default 'done'
    constraint households_setup_step check (setup_step in ('setup', 'assign', 'done'));
grant update (setup_step) on public.households to authenticated;

-- Creates a household owned by the signed-in user, with the starter
-- envelopes, its setup still to do.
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
  if exists (select 1 from public.household_members where user_id = v_user) then
    raise exception 'You already belong to a household' using errcode = '23505';
  end if;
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

-- Empty: no budget beyond envelopes and groups and what only belongs to
-- them (Planned and Assigned per month, goals, Expected income). Used by
-- accept_household_invite; restore_backup checks the same tables itself.
create or replace function private.household_is_empty(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not (
    exists (select 1 from public.accounts where household_id = p_household_id)
    or exists (select 1 from public.transactions where household_id = p_household_id)
    or exists (select 1 from public.income_rules where household_id = p_household_id)
    or exists (select 1 from public.tags where household_id = p_household_id)
    or exists (select 1 from public.payees where household_id = p_household_id)
  );
$$;
revoke all on function private.household_is_empty(uuid) from public;

-- restore_backup (last defined in envelope_due_repeats): an empty household
-- may now hold envelopes, which are cleared first.
create or replace function public.restore_backup(p_household_id uuid, p_backup jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_key text;
begin
  if not private.is_household_member(p_household_id) then
    raise exception 'You are not a member of this household' using errcode = '42501';
  end if;
  if jsonb_typeof(p_backup) <> 'object'
     or p_backup->>'format' is null
     or p_backup->>'format' not in ('enough-money-backup', 'budget-buddy-backup')
     or p_backup->>'version' is distinct from '1' then
    raise exception 'That is not an EnoughMoney backup this version can read'
      using errcode = '22023';
  end if;
  foreach v_key in array array['accounts', 'category_groups', 'categories', 'category_months',
                               'transactions', 'transaction_allocations', 'income_rules'] loop
    if jsonb_typeof(p_backup->v_key) is distinct from 'array' then
      raise exception 'The backup is missing its % list', v_key using errcode = '22023';
    end if;
  end loop;
  -- Optional: files from before v0.39.0 have no tags, before v0.44.0 no
  -- goals, before v0.45.0 no payees, before v0.55.0 no month plans, before
  -- v0.66.0 no statements.
  foreach v_key in array array['tags', 'transaction_tags', 'envelope_goals', 'payees',
                               'month_plans', 'account_statements'] loop
    if p_backup ? v_key and jsonb_typeof(p_backup->v_key) is distinct from 'array' then
      raise exception 'The backup''s % list is not a list', v_key using errcode = '22023';
    end if;
  end loop;
  -- Empty as in private.household_is_empty: envelopes alone don't count.
  if exists (select 1 from public.accounts where household_id = p_household_id)
     or exists (select 1 from public.transactions where household_id = p_household_id)
     or exists (select 1 from public.income_rules where household_id = p_household_id)
     or exists (select 1 from public.tags where household_id = p_household_id)
     or exists (select 1 from public.payees where household_id = p_household_id) then
    raise exception 'A backup can only be restored into an empty household'
      using errcode = '22023';
  end if;
  -- Its envelopes and groups (the starter ones, or any made before
  -- restoring) go, with their months and goals (cascade) and Expected
  -- income; the app asked first.
  delete from public.categories where household_id = p_household_id;
  delete from public.category_groups where household_id = p_household_id;
  delete from public.month_plans where household_id = p_household_id;

  update public.households
    set name = left(trim(p_backup->'household'->>'name'), 100)
    where id = p_household_id
      and length(trim(coalesce(p_backup->'household'->>'name', ''))) > 0;

  insert into public.category_groups (id, household_id, name, position, created_at)
    select x.id, p_household_id, x.name, x.position, coalesce(x.created_at, now())
    from jsonb_to_recordset(p_backup->'category_groups')
      as x(id uuid, name text, position integer, created_at timestamptz);

  -- Closed for now, so the payment envelopes the trigger adds can be removed.
  insert into public.accounts (id, household_id, name, type, opening_balance, opening_date,
                               on_budget, closed_at, import_format, created_at)
    select x.id, p_household_id, x.name, x.type, x.opening_balance, x.opening_date,
           coalesce(x.on_budget, true), now(), x.import_format, coalesce(x.created_at, now())
    from jsonb_to_recordset(p_backup->'accounts')
      as x(id uuid, name text, type text, opening_balance bigint, opening_date date,
           on_budget boolean, import_format jsonb, created_at timestamptz);

  delete from public.categories
    where household_id = p_household_id and card_account_id is not null;
  delete from public.category_groups g
    where g.household_id = p_household_id
      and g.id not in (select (e->>'id')::uuid
                         from jsonb_array_elements(p_backup->'category_groups') e);

  insert into public.categories (id, household_id, group_id, name, position, card_account_id,
                                 due_day, due_repeat, due_every, due_day2, due_on, created_at)
    select x.id, p_household_id, x.group_id, x.name, x.position, x.card_account_id,
           x.due_day, x.due_repeat, x.due_every, x.due_day2, x.due_on,
           coalesce(x.created_at, now())
    from jsonb_to_recordset(p_backup->'categories')
      as x(id uuid, group_id uuid, name text, position integer, card_account_id uuid,
           due_day smallint, due_repeat text, due_every smallint, due_day2 smallint,
           due_on date, created_at timestamptz);

  insert into public.category_months (household_id, category_id, month, assigned, released,
                                      planned)
    select p_household_id, x.category_id, x.month, coalesce(x.assigned, 0),
           coalesce(x.released, 0), coalesce(x.planned, 0)
    from jsonb_to_recordset(p_backup->'category_months')
      as x(category_id uuid, month text, assigned bigint, released bigint, planned bigint);

  insert into public.transactions (id, household_id, account_id, date, amount, payee, memo,
                                   is_transfer, is_income, transfer_id, voided, import_key,
                                   reconciled, source, on_card_debt, created_at)
    select x.id, p_household_id, x.account_id, x.date, x.amount, coalesce(x.payee, ''),
           coalesce(x.memo, ''), coalesce(x.is_transfer, false), coalesce(x.is_income, false),
           x.transfer_id, coalesce(x.voided, false), x.import_key,
           coalesce(x.reconciled, false), coalesce(x.source, 'manual'),
           coalesce(x.on_card_debt, false), coalesce(x.created_at, now())
    from jsonb_to_recordset(p_backup->'transactions')
      as x(id uuid, account_id uuid, date date, amount bigint, payee text, memo text,
           is_transfer boolean, is_income boolean, transfer_id uuid, voided boolean,
           import_key text, reconciled boolean, source text, on_card_debt boolean,
           created_at timestamptz);

  insert into public.transaction_allocations (household_id, transaction_id, category_id, amount)
    select p_household_id, x.transaction_id, x.category_id, x.amount
    from jsonb_to_recordset(p_backup->'transaction_allocations')
      as x(transaction_id uuid, category_id uuid, amount bigint);

  insert into public.income_rules (household_id, pattern, account_id, created_at)
    select p_household_id, x.pattern, x.account_id, coalesce(x.created_at, now())
    from jsonb_to_recordset(p_backup->'income_rules')
      as x(pattern text, account_id uuid, created_at timestamptz);

  insert into public.tags (id, household_id, name, color, created_at)
    select x.id, p_household_id, x.name, coalesce(x.color, 'grey'), coalesce(x.created_at, now())
    from jsonb_to_recordset(coalesce(p_backup->'tags', '[]'::jsonb))
      as x(id uuid, name text, color text, created_at timestamptz);

  insert into public.transaction_tags (household_id, transaction_id, tag_id)
    select p_household_id, x.transaction_id, x.tag_id
    from jsonb_to_recordset(coalesce(p_backup->'transaction_tags', '[]'::jsonb))
      as x(transaction_id uuid, tag_id uuid);

  insert into public.envelope_goals (household_id, category_id, amount, goal_date, archived_at,
                                     created_at)
    select p_household_id, x.category_id, x.amount, x.goal_date, x.archived_at,
           coalesce(x.created_at, now())
    from jsonb_to_recordset(coalesce(p_backup->'envelope_goals', '[]'::jsonb))
      as x(category_id uuid, amount bigint, goal_date date, archived_at timestamptz,
           created_at timestamptz);

  -- The transactions' trigger listed their typed payees; a file with a list
  -- of its own replaces that with exactly its list.
  if p_backup ? 'payees' then
    delete from public.payees where household_id = p_household_id;
    insert into public.payees (household_id, name, created_at)
      select p_household_id, x.name, coalesce(x.created_at, now())
      from jsonb_to_recordset(p_backup->'payees') as x(name text, created_at timestamptz);
  end if;

  insert into public.month_plans (household_id, month, expected_income)
    select p_household_id, x.month, x.expected_income
    from jsonb_to_recordset(coalesce(p_backup->'month_plans', '[]'::jsonb))
      as x(month text, expected_income bigint);

  -- Statements are restored as they were, even one an edit had broken.
  insert into public.account_statements (household_id, account_id, end_date, balance,
                                         created_at, created_by)
    select p_household_id, x.account_id, x.end_date, x.balance, coalesce(x.created_at, now()),
           null
    from jsonb_to_recordset(coalesce(p_backup->'account_statements', '[]'::jsonb))
      as x(account_id uuid, end_date date, balance bigint, created_at timestamptz);

  update public.accounts a
    set closed_at = x.closed_at
    from jsonb_to_recordset(p_backup->'accounts') as x(id uuid, closed_at timestamptz)
    where a.id = x.id and a.household_id = p_household_id;

  -- Run the deferred checks now (transfer pairs, split sums), so a broken
  -- file fails here with a readable message instead of at commit.
  set constraints all immediate;
end;
$$;

-- Setup's last screen can take back an account added by mistake. Accounts
-- are otherwise closed, never deleted; this deletes one only while its
-- budget's setup is still to do ('setup') and nothing uses it (no
-- transactions, income rules or statements). A card's payment envelope
-- goes with it (closed first, so its protecting trigger lets it go), and
-- the "Credit card payments" group once it is empty. Security definer to
-- delete without a delete grant on accounts; checks membership itself.
create or replace function public.remove_setup_account(p_account_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household uuid;
  v_group uuid;
begin
  select a.household_id into v_household
    from public.accounts a
    where a.id = p_account_id and private.is_household_member(a.household_id);
  if v_household is null then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.households where id = v_household and setup_step = 'setup'
  ) then
    raise exception 'An account can only be removed during setup; close it instead'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.transactions where account_id = p_account_id)
     or exists (select 1 from public.income_rules where account_id = p_account_id)
     or exists (select 1 from public.account_statements where account_id = p_account_id) then
    raise exception 'It is still in use. Close it instead.' using errcode = '22023';
  end if;

  select group_id into v_group from public.categories where card_account_id = p_account_id;
  update public.accounts set closed_at = now() where id = p_account_id;
  delete from public.categories where card_account_id = p_account_id;
  delete from public.accounts where id = p_account_id;
  if v_group is not null and not exists (
    select 1 from public.categories where group_id = v_group
  ) then
    delete from public.category_groups where id = v_group;
  end if;
end;
$$;
revoke all on function public.remove_setup_account(uuid) from public, anon;
grant execute on function public.remove_setup_account(uuid) to authenticated;
