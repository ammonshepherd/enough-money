-- v0.67.0: ticked transactions in an open account can be given one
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
    raise exception 'A ticked transaction has changed or is gone. Tick them again.'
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
