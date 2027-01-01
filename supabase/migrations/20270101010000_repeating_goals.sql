-- v0.75.0: goals that repeat (docs/proposals/monthly-goals.md).
--
-- A goal gets a kind: 'by_date' (an amount by a date, as before, and now
-- optionally again every `repeat_months` months), 'set_aside' (an amount
-- assigned every month) or 'refill' (up to an amount every month). The two
-- monthly kinds have no date. Display only: no budget math changes.
-- Existing goals become 'by_date' without a repeat (the column's default);
-- nothing else in existing rows changes. Backups carry the new columns;
-- files without them still restore.

alter table public.envelope_goals
  add column kind text not null default 'by_date',
  add column repeat_months smallint,
  alter column goal_date drop not null,
  add constraint envelope_goals_kind check (
    case kind
      when 'by_date' then goal_date is not null
        and (repeat_months is null or repeat_months in (2, 3, 4, 6, 12))
      when 'set_aside' then goal_date is null and repeat_months is null
      when 'refill' then goal_date is null and repeat_months is null
      else false
    end
  );

-- As in 20261215010605_envelope_due_repeats.sql, with each goal's kind and repeat.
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
        'due_repeat', c.due_repeat, 'due_every', c.due_every, 'due_day2', c.due_day2,
        'due_on', c.due_on,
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
        'kind', g.kind, 'repeat_months', g.repeat_months,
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

-- As in 20261216031000_starter_envelopes.sql, with each goal's kind and repeat.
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

  insert into public.envelope_goals (household_id, category_id, kind, amount, goal_date,
                                     repeat_months, archived_at, created_at)
    select p_household_id, x.category_id, coalesce(x.kind, 'by_date'), x.amount, x.goal_date,
           x.repeat_months, x.archived_at, coalesce(x.created_at, now())
    from jsonb_to_recordset(coalesce(p_backup->'envelope_goals', '[]'::jsonb))
      as x(category_id uuid, kind text, amount bigint, goal_date date, repeat_months smallint,
           archived_at timestamptz, created_at timestamptz);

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
