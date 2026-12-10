-- v0.66.0: statement reconciliation. An account is matched to a bank
-- statement by its end date and ending balance: finish_statement marks the
-- ticked transactions reconciled and saves the statement, but only when the
-- reconciled balance on the end date (opening balance plus reconciled,
-- non-voided transactions dated on or before it) equals the statement's
-- balance exactly. No adjustment transaction is ever made. Only a record,
-- like the reconciled mark: no budget math. Nothing is locked; the app warns
-- before changing a transaction a statement covers, and shows a statement an
-- edit broke as no longer matching. Only an account's latest statement can
-- be undone (undo_statement); its transactions keep their mark. Statements
-- are kept per account in date order (each ends after the one before).
-- Backups carry them. No existing rows change.

create table public.account_statements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  account_id uuid not null,
  end_date date not null,
  -- Signed like the account's balance: a card's is negative when it owes.
  balance bigint not null check (balance between -999999999999 and 999999999999),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  unique (account_id, end_date),
  foreign key (household_id, account_id)
    references public.accounts (household_id, id) on delete cascade
);

create index account_statements_account_idx
  on public.account_statements (household_id, account_id);
create index account_statements_created_by_idx on public.account_statements (created_by);

alter table public.account_statements enable row level security;

create policy member_all on public.account_statements
  for all to authenticated
  using (private.is_household_member(household_id))
  with check (private.is_household_member(household_id));

-- Written only through the functions below and restore_backup.
revoke all on public.account_statements from anon, authenticated;
grant select, insert, delete on public.account_statements to authenticated;

-- Finishes reconciling an account to a statement, all or nothing. The
-- messages match STATEMENT_MESSAGES in src/models/statements.ts.
create function public.finish_statement(
  p_account_id uuid,
  p_end_date date,
  p_balance bigint,
  p_ids uuid[]
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_household uuid;
  v_opening bigint;
  v_opening_date date;
  v_closed timestamptz;
  v_ids uuid[] := coalesce(p_ids, '{}');
  v_found integer;
  v_reconciled bigint;
  v_id uuid;
begin
  select household_id, opening_balance, opening_date, closed_at
    into v_household, v_opening, v_opening_date, v_closed
    from public.accounts where id = p_account_id
    for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  if v_closed is not null then
    raise exception 'A closed account can''t be reconciled' using errcode = '22023';
  end if;
  if p_end_date is null then
    raise exception 'Enter the statement''s end date' using errcode = '22023';
  end if;
  if p_end_date < v_opening_date then
    raise exception 'The statement can''t end before the account opened' using errcode = '22023';
  end if;
  if exists (select 1 from public.account_statements
             where account_id = p_account_id and end_date >= p_end_date) then
    raise exception 'A statement must end after the account''s latest statement'
      using errcode = '22023';
  end if;
  if cardinality(v_ids) > 2000 then
    raise exception 'Reconcile at most 2000 transactions at once' using errcode = '22023';
  end if;
  select count(*) into v_found
    from public.transactions
    where id = any (v_ids) and account_id = p_account_id and not voided and date <= p_end_date;
  if v_found <> (select count(distinct x) from unnest(v_ids) as x) then
    raise exception 'A ticked transaction is not in this account on or before the statement date'
      using errcode = '22023';
  end if;

  update public.transactions set reconciled = true
    where id = any (v_ids) and not reconciled;

  select v_opening + coalesce(sum(amount), 0) into v_reconciled
    from public.transactions
    where account_id = p_account_id and reconciled and not voided and date <= p_end_date;
  if v_reconciled <> p_balance then
    raise exception 'The reconciled balance doesn''t match the statement yet'
      using errcode = '22023';
  end if;

  insert into public.account_statements (household_id, account_id, end_date, balance)
    values (v_household, p_account_id, p_end_date, p_balance)
    returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.finish_statement(uuid, date, bigint, uuid[]) from public, anon;
grant execute on function public.finish_statement(uuid, date, bigint, uuid[]) to authenticated;

-- Removes an open account's latest statement. Its transactions keep their
-- reconciled mark, so it can be done again.
create function public.undo_statement(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_account uuid;
  v_end date;
begin
  select account_id, end_date into v_account, v_end
    from public.account_statements where id = p_id;
  if not found then
    raise exception 'Statement not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.accounts where id = v_account and closed_at is not null) then
    raise exception 'A closed account can''t be reconciled' using errcode = '22023';
  end if;
  if exists (select 1 from public.account_statements
             where account_id = v_account and end_date > v_end) then
    raise exception 'Only the account''s latest statement can be undone' using errcode = '22023';
  end if;
  delete from public.account_statements where id = p_id;
end;
$$;

revoke all on function public.undo_statement(uuid) from public, anon;
grant execute on function public.undo_statement(uuid) to authenticated;

-- export_backup (last defined in card_debt_purchases) adds account_statements.
create or replace function public.export_backup(p_household_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not private.is_household_member(p_household_id) then
    raise exception 'You are not a member of this household' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'format', 'enough-money-backup',
    'version', 1,
    'exported_at', now(),
    'household', (select jsonb_build_object('name', h.name)
                    from public.households h where h.id = p_household_id),
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'name', a.name, 'type', a.type,
        'opening_balance', a.opening_balance, 'opening_date', a.opening_date,
        'on_budget', a.on_budget, 'closed_at', a.closed_at,
        'import_format', a.import_format, 'created_at', a.created_at
      ) order by a.created_at, a.id)
      from public.accounts a where a.household_id = p_household_id), '[]'::jsonb),
    'category_groups', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'position', g.position, 'created_at', g.created_at
      ) order by g.position, g.id)
      from public.category_groups g where g.household_id = p_household_id), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'group_id', c.group_id, 'name', c.name, 'position', c.position,
        'card_account_id', c.card_account_id, 'due_day', c.due_day,
        'created_at', c.created_at
      ) order by c.group_id, c.position, c.id)
      from public.categories c where c.household_id = p_household_id), '[]'::jsonb),
    'category_months', coalesce((
      select jsonb_agg(jsonb_build_object(
        'category_id', m.category_id, 'month', m.month, 'assigned', m.assigned,
        'released', m.released, 'planned', m.planned
      ) order by m.month, m.category_id)
      from public.category_months m where m.household_id = p_household_id), '[]'::jsonb),
    'transactions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'account_id', t.account_id, 'date', t.date, 'amount', t.amount,
        'payee', t.payee, 'memo', t.memo, 'is_transfer', t.is_transfer,
        'is_income', t.is_income, 'transfer_id', t.transfer_id, 'voided', t.voided,
        'import_key', t.import_key, 'reconciled', t.reconciled, 'source', t.source,
        'on_card_debt', t.on_card_debt, 'created_at', t.created_at
      ) order by t.date, t.created_at, t.id)
      from public.transactions t where t.household_id = p_household_id), '[]'::jsonb),
    'transaction_allocations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'transaction_id', x.transaction_id, 'category_id', x.category_id, 'amount', x.amount
      ) order by x.transaction_id, x.category_id)
      from public.transaction_allocations x where x.household_id = p_household_id),
      '[]'::jsonb),
    'income_rules', coalesce((
      select jsonb_agg(jsonb_build_object(
        'pattern', r.pattern, 'account_id', r.account_id, 'created_at', r.created_at
      ) order by r.created_at, r.id)
      from public.income_rules r where r.household_id = p_household_id), '[]'::jsonb),
    'tags', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'color', g.color, 'created_at', g.created_at
      ) order by g.created_at, g.id)
      from public.tags g where g.household_id = p_household_id), '[]'::jsonb),
    'transaction_tags', coalesce((
      select jsonb_agg(jsonb_build_object(
        'transaction_id', x.transaction_id, 'tag_id', x.tag_id
      ) order by x.transaction_id, x.tag_id)
      from public.transaction_tags x where x.household_id = p_household_id), '[]'::jsonb),
    'envelope_goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'category_id', g.category_id, 'amount', g.amount, 'goal_date', g.goal_date,
        'archived_at', g.archived_at, 'created_at', g.created_at
      ) order by g.created_at, g.id)
      from public.envelope_goals g where g.household_id = p_household_id), '[]'::jsonb),
    'payees', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', p.name, 'created_at', p.created_at
      ) order by lower(p.name), p.id)
      from public.payees p where p.household_id = p_household_id), '[]'::jsonb),
    'month_plans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'month', mp.month, 'expected_income', mp.expected_income
      ) order by mp.month)
      from public.month_plans mp where mp.household_id = p_household_id), '[]'::jsonb),
    'account_statements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'account_id', s.account_id, 'end_date', s.end_date, 'balance', s.balance,
        'created_at', s.created_at
      ) order by s.account_id, s.end_date)
      from public.account_statements s where s.household_id = p_household_id), '[]'::jsonb)
  );
end;
$$;

-- restore_backup (last defined in card_debt_purchases) reads
-- account_statements (none when a file has no list, made before v0.66.0).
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
  if exists (select 1 from public.accounts where household_id = p_household_id)
     or exists (select 1 from public.category_groups where household_id = p_household_id)
     or exists (select 1 from public.categories where household_id = p_household_id)
     or exists (select 1 from public.category_months where household_id = p_household_id)
     or exists (select 1 from public.transactions where household_id = p_household_id)
     or exists (select 1 from public.income_rules where household_id = p_household_id)
     or exists (select 1 from public.tags where household_id = p_household_id)
     or exists (select 1 from public.payees where household_id = p_household_id)
     or exists (select 1 from public.month_plans where household_id = p_household_id) then
    raise exception 'A backup can only be restored into an empty household'
      using errcode = '22023';
  end if;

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
                                 due_day, created_at)
    select x.id, p_household_id, x.group_id, x.name, x.position, x.card_account_id,
           x.due_day, coalesce(x.created_at, now())
    from jsonb_to_recordset(p_backup->'categories')
      as x(id uuid, group_id uuid, name text, position integer, card_account_id uuid,
           due_day smallint, created_at timestamptz);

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
