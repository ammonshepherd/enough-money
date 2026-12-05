-- v0.63.0: ticked duplicates in an open account can be merged into one
-- (transactionMerge.ts has the rules, and the memory store follows them).
-- One transaction is kept: a transfer, else an imported row, else a typed
-- one; among equals the latest date, then the smallest id. It takes the
-- envelope or split, Income or card debt mark the others were given (rows
-- that were given one must agree), payee and memo from a typed row when it
-- came from the bank (a transfer keeps its own), every tag and the
-- reconciled mark. The others are voided, with their allocations, Income,
-- card debt mark and tags taken off; they keep their import keys, so the
-- bank rows behind them never come back on the next import. All or
-- nothing. Budget checks (no envelope below $0.00, never further Over
-- Assigned) stay in budgetMath.ts, as for the other batch actions.
-- `transactions.voided` existed before but was never set; no existing rows
-- change.

create function public.merge_transactions(p_ids uuid[])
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
    raise exception 'Tick two or more transactions to merge' using errcode = '22023';
  end if;
  if cardinality(v_ids) > 2000 then
    raise exception 'Change at most 2000 transactions at once' using errcode = '22023';
  end if;
  -- Locked, so nothing changes them between the checks and the merge.
  perform 1 from public.transactions where id = any (v_ids) for update;
  if (select count(*) from public.transactions where id = any (v_ids) and not voided)
     <> cardinality(v_ids) then
    raise exception 'A ticked transaction has changed or is gone. Tick them again.'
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

revoke all on function public.merge_transactions(uuid[]) from public, anon;
grant execute on function public.merge_transactions(uuid[]) to authenticated;
