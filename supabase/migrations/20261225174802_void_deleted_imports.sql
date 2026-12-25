-- v0.72.0: a deleted transaction that came from a bank file is voided
-- instead of removed, as merging already does with duplicates. It leaves
-- every list and counts toward nothing, but keeps its import key, so the
-- next bank file covering its date no longer adds it again. Typed-in
-- transactions (no import key) are still removed. Existing rows are not
-- changed: transactions deleted before this have no key left to recognise.

-- Takes transactions out for good: voids those with an import key, with
-- their allocations, Income, card debt mark and tags taken off, and deletes
-- the rest. The caller has already released them from any transfer.
create function private.remove_transactions(p_ids uuid[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_voided integer;
  v_deleted integer;
begin
  delete from public.transaction_allocations a
    using public.transactions t
    where t.id = a.transaction_id and t.id = any (p_ids) and t.import_key is not null;
  delete from public.transaction_tags x
    using public.transactions t
    where t.id = x.transaction_id and t.id = any (p_ids) and t.import_key is not null;
  update public.transactions
    set voided = true, is_income = false, on_card_debt = false
    where id = any (p_ids) and import_key is not null and not voided;
  get diagnostics v_voided = row_count;
  delete from public.transactions where id = any (p_ids) and import_key is null;
  get diagnostics v_deleted = row_count;
  return v_voided + v_deleted;
end;
$$;

revoke all on function private.remove_transactions(uuid[]) from public, anon;
grant execute on function private.remove_transactions(uuid[]) to authenticated;

-- Deletes one transaction of any kind. A transfer's other side is released
-- first: deleted when typed in, kept as Uncategorized when imported. One
-- already gone, or that the caller cannot see, is left alone.
create function public.delete_transaction(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.release_transfer(p_id);
  perform private.remove_transactions(array[p_id]);
end;
$$;

revoke all on function public.delete_transaction(uuid) from public, anon;
grant execute on function public.delete_transaction(uuid) to authenticated;

-- delete_transactions (last defined in batch_transactions) voids imported rows.
create or replace function public.delete_transactions(p_ids uuid[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return private.remove_transactions(array(select b.id from private.batch_transactions(p_ids) b));
end;
$$;

-- private.batch_transactions (last defined in batch_envelope_payee): a
-- voided row counts as gone, as it does to merge_transactions.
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
  if (select count(*) from public.transactions where id = any (v_ids) and not voided)
     <> cardinality(v_ids) then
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

-- Saving a transaction that was deleted meanwhile (on another device) is
-- refused, as it was when the row was gone. Only the columns a save sets:
-- renaming a payee still reaches voided rows.
create function private.refuse_voided_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Transaction not found' using errcode = 'P0002';
end;
$$;

create trigger transactions_refuse_voided_change
  before update of account_id, date, amount on public.transactions
  for each row when (old.voided)
  execute function private.refuse_voided_change();
