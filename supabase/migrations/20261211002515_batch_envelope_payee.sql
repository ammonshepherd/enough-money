-- v0.67.0: selected transactions in an open account can be given one
-- envelope, or one payee name, all at once (batchEdits.ts). Each function
-- is all or nothing, like the v0.54.0 batch functions: a list naming a row
-- the action cannot take, or one the caller cannot see, changes nothing.
-- Budget checks (no envelope below $0.00, never further Over Assigned) stay
-- in budgetMath.ts, as for single edits. Existing rows are not changed.

-- Puts basic transactions (private.batch_transactions: open account, not a
-- transfer, not a split) wholly in one envelope, replacing any envelope they
-- had. Income, card credits and purchases on card debt are refused here; a
-- card's payment envelope, a tracking account and an envelope of another
-- household are refused by the allocation triggers and policies as for any
-- save. Payee, memo, date, tags and the reconciled mark stay.
create function public.set_transactions_envelope(p_ids uuid[], p_envelope_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_count integer;
begin
  v_ids := array(select b.id from private.batch_transactions(p_ids) b);

  if not exists (select 1 from public.categories where id = p_envelope_id) then
    raise exception 'Envelope not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.transactions t
    join public.accounts a on a.id = t.account_id
    where t.id = any (v_ids)
      and (t.is_income or t.on_card_debt or (a.type = 'credit_card' and t.amount > 0))
  ) then
    raise exception
      'Income, card credits and purchases on card debt are given an envelope one at a time'
      using errcode = '22023';
  end if;

  -- Only rows not already wholly in this envelope change.
  v_ids := array(
    select t.id from public.transactions t
    where t.id = any (v_ids)
      and not exists (
        select 1 from public.transaction_allocations al
        where al.transaction_id = t.id and al.category_id = p_envelope_id
      )
  );
  delete from public.transaction_allocations where transaction_id = any (v_ids);
  insert into public.transaction_allocations (household_id, transaction_id, category_id, amount)
    select t.household_id, t.id, p_envelope_id, t.amount
    from public.transactions t
    where t.id = any (v_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.set_transactions_envelope(uuid[], uuid) from public, anon;
grant execute on function public.set_transactions_envelope(uuid[], uuid) to authenticated;

-- Gives transactions one payee name (trimmed, 1 to 200 characters). Any row
-- in an open account takes it: a transfer's side alone (never the other
-- side), a split as a whole. The remember_payee trigger lists the name, as
-- for any typed payee change (never from a transfer).
create function public.set_transactions_payee(p_ids uuid[], p_payee text)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ids uuid[] := array(select distinct x from unnest(coalesce(p_ids, '{}')) as x);
  v_payee text := trim(coalesce(p_payee, ''));
  v_count integer;
begin
  if length(v_payee) not between 1 and 200 then
    raise exception 'A payee name is 1 to 200 characters' using errcode = '22023';
  end if;
  if cardinality(v_ids) > 2000 then
    raise exception 'Change at most 2000 transactions at once' using errcode = '22023';
  end if;
  if (select count(*) from public.transactions where id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'A selected transaction has changed or is gone. Select them again.'
      using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.transactions t
    join public.accounts a on a.id = t.account_id
    where t.id = any (v_ids) and a.closed_at is not null
  ) then
    raise exception 'Transactions in a closed account cannot be changed' using errcode = '22023';
  end if;

  update public.transactions
    set payee = v_payee
    where id = any (v_ids) and payee <> v_payee;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.set_transactions_payee(uuid[], text) from public, anon;
grant execute on function public.set_transactions_payee(uuid[], text) to authenticated;

-- The app now says "select" everywhere it said "tick" (v0.67.0), so the
-- refusals the batch, merge and statement functions raise change wording.
-- Only the messages change: each function is otherwise as before.

create or replace function private.batch_transactions(p_ids uuid[])
returns setof public.transactions
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_ids uuid[] := array(select distinct x from unnest(coalesce(p_ids, '{}')) as x);
begin
  if cardinality(v_ids) > 2000 then
    raise exception 'Change at most 2000 transactions at once' using errcode = '22023';
  end if;
  if (select count(*) from public.transactions where id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'A selected transaction has changed or is gone. Select them again.'
      using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.transactions t
    where t.id = any (v_ids)
      and (t.is_transfer
           or (select count(*) from public.transaction_allocations a
               where a.transaction_id = t.id) > 1)
  ) then
    raise exception 'Transfers and splits are changed one at a time' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.transactions t
    join public.accounts a on a.id = t.account_id
    where t.id = any (v_ids) and a.closed_at is not null
  ) then
    raise exception 'Transactions in a closed account cannot be changed' using errcode = '22023';
  end if;
  return query select * from public.transactions where id = any (v_ids);
end;
$$;

create or replace function public.merge_transactions(p_ids uuid[])
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ids uuid[] := array(select distinct x from unnest(coalesce(p_ids, '{}')) as x);
  v_keep public.transactions;
  v_decided public.transactions;
  v_typed public.transactions;
  v_others uuid[];
  v_lines jsonb := '[]'::jsonb;
begin
  if cardinality(v_ids) < 2 then
    raise exception 'Select two or more transactions to merge' using errcode = '22023';
  end if;
  if cardinality(v_ids) > 2000 then
    raise exception 'Change at most 2000 transactions at once' using errcode = '22023';
  end if;
  -- Locked, so nothing changes them between the checks and the merge.
  perform 1 from public.transactions where id = any (v_ids) for update;
  if (select count(*) from public.transactions where id = any (v_ids) and not voided)
     <> cardinality(v_ids) then
    raise exception 'A selected transaction has changed or is gone. Select them again.'
      using errcode = 'P0002';
  end if;
  if (select count(distinct account_id) from public.transactions where id = any (v_ids)) > 1 then
    raise exception 'Only transactions in one account can merge' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.transactions t
    join public.accounts a on a.id = t.account_id
    where t.id = any (v_ids) and a.closed_at is not null
  ) then
    raise exception 'Transactions in a closed account cannot be changed' using errcode = '22023';
  end if;
  if (select count(distinct amount) from public.transactions where id = any (v_ids)) > 1 then
    raise exception 'Only transactions with the same amount can merge' using errcode = '22023';
  end if;
  if (select count(*) from public.transactions where id = any (v_ids) and is_transfer) > 1 then
    raise exception 'Only one transfer can be in a merge' using errcode = '22023';
  end if;
  -- What each was given; those given something must agree.
  if (
    select count(distinct d.decision)
    from (
      select case
               when t.is_transfer then 'transfer'
               when t.is_income then 'income'
               when t.on_card_debt then 'card-debt'
               else (select string_agg(a.category_id::text || ':' || a.amount, ',' order by a.category_id)
                     from public.transaction_allocations a where a.transaction_id = t.id)
             end as decision
      from public.transactions t where t.id = any (v_ids)
    ) d
    where d.decision is not null
  ) > 1 then
    raise exception 'These transactions have different envelopes, Income or card debt. Make them the same, or leave all but one Uncategorized.'
      using errcode = '22023';
  end if;
  if (select count(distinct tag_id) from public.transaction_tags where transaction_id = any (v_ids))
     > 20 then
    raise exception 'Together they have more than 20 tags' using errcode = '22023';
  end if;

  select * into v_keep from public.transactions where id = any (v_ids)
    order by is_transfer desc, (import_key is not null) desc, date desc, id
    limit 1;
  select t.* into v_decided from public.transactions t where t.id = any (v_ids)
      and (t.is_transfer or t.is_income or t.on_card_debt
           or exists (select 1 from public.transaction_allocations a where a.transaction_id = t.id))
    order by t.is_transfer desc, (t.import_key is not null) desc, t.date desc, t.id
    limit 1;
  v_typed := v_keep;
  if not v_keep.is_transfer and v_keep.import_key is not null then
    select * into v_typed from public.transactions
      where id = any (v_ids) and import_key is null
      order by date desc, id
      limit 1;
    if not found then
      v_typed := v_keep;
    end if;
  end if;
  v_others := array(select x from unnest(v_ids) as x where x <> v_keep.id);

  -- The lines the kept row takes, read before the others lose theirs.
  if not v_keep.is_transfer and v_decided.id is not null and v_decided.id <> v_keep.id then
    v_lines := (select coalesce(jsonb_agg(jsonb_build_object('category_id', a.category_id,
                                                             'amount', a.amount)), '[]'::jsonb)
                from public.transaction_allocations a where a.transaction_id = v_decided.id);
  end if;

  -- The others: voided and given nothing; their tags move to the kept row.
  delete from public.transaction_allocations where transaction_id = any (v_others);
  insert into public.transaction_tags (household_id, transaction_id, tag_id)
    select distinct v_keep.household_id, v_keep.id, x.tag_id
    from public.transaction_tags x where x.transaction_id = any (v_others)
    on conflict do nothing;
  delete from public.transaction_tags where transaction_id = any (v_others);
  update public.transactions
    set voided = true, is_income = false, on_card_debt = false
    where id = any (v_others);

  -- The kept row had no lines of its own (they agree), so it takes these.
  insert into public.transaction_allocations (household_id, transaction_id, category_id, amount)
    select v_keep.household_id, v_keep.id, x.category_id, x.amount
    from jsonb_to_recordset(v_lines) as x(category_id uuid, amount bigint);
  update public.transactions
    set payee = case when coalesce(v_typed.payee, '') <> '' then v_typed.payee else payee end,
        memo = case when coalesce(v_typed.memo, '') <> '' then v_typed.memo else memo end,
        is_income = case when v_decided.id is null or v_keep.is_transfer then false
                         else v_decided.is_income end,
        on_card_debt = case when v_decided.id is null or v_keep.is_transfer then false
                            else v_decided.on_card_debt end,
        reconciled = (select bool_or(reconciled) from public.transactions where id = any (v_ids))
    where id = v_keep.id;
  return v_keep.id;
end;
$$;

create or replace function public.finish_statement(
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
    raise exception 'A selected transaction is not in this account on or before the statement date'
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
