-- Lets adjust_category_month take money back out of Released from Saved
-- (v0.60.3). The cover prompt's "Undo $X of ⟨month⟩'s release from Saved"
-- (v0.41.0) passes a negative released delta. The old function upserted the
-- delta itself (insert … on conflict do update), and Postgres checks the row
-- it would insert (released = the negative delta) against
-- category_months_released_check before it finds the existing row, so every
-- undo failed. Now the month's row is made first (at $0.00), then the deltas
-- are added; released may still never go below $0.00.
create or replace function public.adjust_category_month(
  p_category_id uuid,
  p_month text,
  p_assigned_delta bigint default 0,
  p_released_delta bigint default 0
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_household uuid;
  v_released bigint;
begin
  select household_id into v_household from public.categories where id = p_category_id;
  if not found then
    raise exception 'Envelope not found' using errcode = 'P0002';
  end if;
  insert into public.category_months (household_id, category_id, month)
  values (v_household, p_category_id, p_month)
  on conflict (category_id, month) do nothing;
  select released into v_released
  from public.category_months
  where category_id = p_category_id and month = p_month
  for update;
  if v_released + p_released_delta < 0 then
    raise exception 'Released from Saved can’t go below $0.00.' using errcode = '23514';
  end if;
  update public.category_months
  set assigned = assigned + p_assigned_delta,
      released = released + p_released_delta
  where category_id = p_category_id and month = p_month;
end;
$$;
