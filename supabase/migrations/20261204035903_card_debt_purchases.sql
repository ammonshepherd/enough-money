-- v0.61.0: a card purchase can be put on card debt.
--
-- transactions.on_card_debt marks a card purchase (an outflow on a credit
-- card, in no envelope) that the household decided to carry as card debt:
-- it is no longer "to review". The money math is unchanged: like any card
-- purchase in no envelope, it only raises what the card owes. What it was
-- for is kept with a tag and the memo.
--
-- The flag is cleared by itself when the transaction stops being a card
-- purchase in the same account kind (made a transfer or Income, or turned
-- into an inflow); the allocation check refuses it on any other account or
-- next to an envelope. save_transaction takes p_on_card_debt; Backup
-- carries the column (old files read as false). Every existing row gets
-- false; no other rows change.

alter table public.transactions
  add column on_card_debt boolean not null default false;

-- A transfer, Income or an inflow is never a card purchase on debt.
create function private.clear_card_debt()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.is_transfer or new.is_income or new.amount >= 0 then
    new.on_card_debt := false;
  end if;
  return new;
end;
$$;

create trigger transactions_clear_card_debt
  before insert or update on public.transactions
  for each row execute function private.clear_card_debt();

-- The allocation check (last defined in tracking_accounts) also refuses the
-- card debt mark anywhere but on a card purchase in no envelope.
create or replace function private.assert_allocations_balance(p_transaction_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_amount bigint;
  v_is_transfer boolean;
  v_is_income boolean;
  v_on_card_debt boolean;
  v_is_card boolean;
  v_on_budget boolean;
  v_count integer;
  v_sum bigint;
  v_wrong_sign integer;
begin
  select t.amount, t.is_transfer, t.is_income, t.on_card_debt, a.type = 'credit_card',
         a.on_budget
    into v_amount, v_is_transfer, v_is_income, v_on_card_debt, v_is_card, v_on_budget
  from public.transactions t join public.accounts a on a.id = t.account_id
  where t.id = p_transaction_id;
  if not found then
    return; -- the transaction was deleted
  end if;

  select count(*), coalesce(sum(amount), 0), count(*) filter (where sign(amount) <> sign(v_amount))
    into v_count, v_sum, v_wrong_sign
  from public.transaction_allocations where transaction_id = p_transaction_id;

  if not v_on_budget and (v_count > 0 or v_is_income or v_is_transfer) then
    raise exception 'A tracking account stands alone: no envelopes, Income or transfers'
      using errcode = '23514';
  end if;
  if v_on_card_debt and (not v_is_card or v_count > 0) then
    raise exception 'Only a card purchase without an envelope can be put on card debt'
      using errcode = '23514';
  end if;
  if v_is_card and v_is_income then
    raise exception 'A card credit lowers what you owe; it cannot be Income'
      using errcode = '23514';
  end if;
  if v_count > 0 and v_is_transfer then
    raise exception 'A transfer cannot be assigned to an envelope' using errcode = '23514';
  end if;
  if v_count > 0 and v_is_income then
    raise exception 'Income goes to Available to Assign, not to an envelope'
      using errcode = '23514';
  end if;
  if v_count > 0 and v_is_card and v_amount > 0 then
    raise exception 'A card credit lowers what you owe; it cannot go in an envelope'
      using errcode = '23514';
  end if;
  if v_wrong_sign > 0 then
    raise exception 'Every line of a split goes the same way as the transaction'
      using errcode = '23514';
  end if;
  if v_count > 0 and v_sum <> v_amount then
    raise exception 'Allocations (%) must sum to the transaction amount (%)', v_sum, v_amount
      using errcode = '23514';
  end if;
end;
$$;

drop trigger transaction_allocations_balance on public.transactions;
create constraint trigger transaction_allocations_balance
  after update of amount, is_transfer, is_income, account_id, on_card_debt
  on public.transactions
  deferrable initially deferred
  for each row execute function private.on_transaction_change();

-- A new transaction is otherwise checked through its allocations; one put
-- on card debt has none, so it is checked itself.
create constraint trigger transactions_card_debt_check
  after insert on public.transactions
  deferrable initially deferred
  for each row when (new.on_card_debt)
  execute function private.on_transaction_change();

-- save_transaction (last defined in save_reconciled) takes p_on_card_debt.
drop function public.save_transaction(uuid, uuid, date, bigint, text, text, boolean, boolean,
                                      jsonb, uuid[], boolean);

create function public.save_transaction(
  p_id uuid,
  p_account_id uuid,
  p_date date,
  p_amount bigint,
  p_payee text,
  p_memo text,
  p_is_transfer boolean,
  p_is_income boolean default false,
  p_allocations jsonb default '[]'::jsonb,
  p_tag_ids uuid[] default null,
  p_reconciled boolean default null,
  p_on_card_debt boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_household uuid;
  v_id uuid := p_id;
  v_lines jsonb := coalesce(p_allocations, '[]'::jsonb);
begin
  if p_is_transfer then
    raise exception 'Transfers are saved with both sides at once (save_transfer)'
      using errcode = '22023';
  end if;
  if jsonb_typeof(v_lines) <> 'array' then
    raise exception 'Split lines must be a list' using errcode = '22023';
  end if;
  if jsonb_array_length(v_lines) > 50 then
    raise exception 'Split into at most 50 envelopes' using errcode = '22023';
  end if;
  if (select count(distinct x.category_id) <> count(*)
      from jsonb_to_recordset(v_lines) as x(category_id uuid)) then
    raise exception 'Each envelope can appear only once in a split' using errcode = '22023';
  end if;
  if p_is_income and (p_amount <= 0 or jsonb_array_length(v_lines) > 0) then
    raise exception 'Income is money coming in, without an envelope' using errcode = '22023';
  end if;
  if coalesce(p_on_card_debt, false)
     and (p_amount >= 0 or p_is_income or jsonb_array_length(v_lines) > 0) then
    raise exception 'Only a card purchase without an envelope can be put on card debt'
      using errcode = '22023';
  end if;
  select household_id into v_household from public.accounts where id = p_account_id;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;

  if v_id is null then
    insert into public.transactions
      (household_id, account_id, date, amount, payee, memo, is_transfer, is_income, reconciled,
       on_card_debt)
    values (v_household, p_account_id, p_date, p_amount, p_payee, p_memo, false, p_is_income,
            coalesce(p_reconciled, false), coalesce(p_on_card_debt, false))
    returning id into v_id;
  else
    perform private.release_transfer(v_id);
    -- Remove the old allocations first so the balance check never sees the
    -- new amount next to the old split.
    delete from public.transaction_allocations where transaction_id = v_id;
    update public.transactions
      set account_id = p_account_id, date = p_date, amount = p_amount,
          payee = p_payee, memo = p_memo, is_transfer = false, is_income = p_is_income,
          reconciled = coalesce(p_reconciled, reconciled),
          on_card_debt = coalesce(p_on_card_debt, false)
      where id = v_id and household_id = v_household;
    if not found then
      raise exception 'Transaction not found' using errcode = 'P0002';
    end if;
  end if;

  insert into public.transaction_allocations (household_id, transaction_id, category_id, amount)
  select v_household, v_id, x.category_id, x.amount
  from jsonb_to_recordset(v_lines) as x(category_id uuid, amount bigint);
  perform private.set_transaction_tags(v_household, v_id, p_tag_ids);
  return v_id;
end;
$$;

revoke all on function public.save_transaction(uuid, uuid, date, bigint, text, text, boolean,
                                               boolean, jsonb, uuid[], boolean, boolean)
  from public, anon;
grant execute on function public.save_transaction(uuid, uuid, date, bigint, text, text, boolean,
                                                  boolean, jsonb, uuid[], boolean, boolean)
  to authenticated;

-- export_backup (last defined in backup_format_name) adds on_card_debt.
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
      from public.month_plans mp where mp.household_id = p_household_id), '[]'::jsonb)
  );
end;
$$;

-- restore_backup (last defined in backup_format_name) reads on_card_debt
-- (false when a file has none).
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
  -- goals, before v0.45.0 no payees, before v0.55.0 no month plans.
  foreach v_key in array array['tags', 'transaction_tags', 'envelope_goals', 'payees',
                               'month_plans'] loop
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

  update public.accounts a
    set closed_at = x.closed_at
    from jsonb_to_recordset(p_backup->'accounts') as x(id uuid, closed_at timestamptz)
    where a.id = x.id and a.household_id = p_household_id;

  -- Run the deferred checks now (transfer pairs, split sums), so a broken
  -- file fails here with a readable message instead of at commit.
  set constraints all immediate;
end;
$$;
