-- Merging payees (v0.58.0): several saved payees become one, named as
-- given, and every transaction carrying one of their names (ignoring case
-- and outer spaces) takes that name. A payee outside the list that already
-- has the name joins the merge, as with rename_payee. The payee kept is
-- the one that has the name, else the first in the list. Returns its id.

create function public.merge_payees(p_ids uuid[], p_name text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_ids uuid[];
  v_household uuid;
  v_found int;
  v_households int;
  v_keep uuid;
  v_names text[];
begin
  if length(v_name) not between 1 and 200 then
    raise exception 'A payee name is 1 to 200 characters' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(p_ids) as x where x is not null;
  if cardinality(v_ids) < 2 then
    raise exception 'Choose at least two payees to merge' using errcode = '22023';
  end if;
  if cardinality(v_ids) > 500 then
    raise exception 'Merge at most 500 payees at once' using errcode = '22023';
  end if;

  -- Row Level Security hides other households' payees, so a missing one
  -- is not found rather than merged across households.
  select count(*), count(distinct household_id), min(household_id::text)::uuid
    into v_found, v_households, v_household
    from public.payees where id = any(v_ids);
  if v_found <> cardinality(v_ids) then
    raise exception 'Payee not found' using errcode = 'P0002';
  end if;
  if v_households <> 1 then
    raise exception 'Payees are from different households' using errcode = '22023';
  end if;

  -- Another payee already named so joins in.
  v_ids := v_ids || coalesce((
    select array_agg(id) from public.payees
      where household_id = v_household and lower(name) = lower(v_name) and id <> all(v_ids)
  ), '{}');

  select coalesce(
      (select id from public.payees where id = any(v_ids) and lower(name) = lower(v_name) limit 1),
      (select x from unnest(p_ids) with ordinality as u(x, n) where x is not null order by n limit 1)
    ) into v_keep;
  select array_agg(lower(name)) into v_names from public.payees where id = any(v_ids);

  delete from public.payees where id = any(v_ids) and id <> v_keep;
  -- The list first, so the transactions' trigger finds the new name listed.
  update public.payees set name = v_name where id = v_keep;
  update public.transactions
    set payee = v_name
    where household_id = v_household
      and lower(trim(payee)) = any(v_names || lower(v_name))
      and payee <> v_name;
  return v_keep;
end;
$$;

revoke all on function public.merge_payees(uuid[], text) from public, anon;
grant execute on function public.merge_payees(uuid[], text) to authenticated;
