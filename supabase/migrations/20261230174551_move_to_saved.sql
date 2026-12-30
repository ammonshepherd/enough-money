-- Money can move from an envelope's Remaining into its own Saved at any time
-- (v0.73.0, docs/proposals/move-to-saved.md). That is a release from Saved
-- the other way, so a month's `released` may now be below $0.00: more was
-- moved into Saved than released. Its check becomes a limit on size, like
-- `assigned`, and adjust_category_month no longer refuses to go below $0.00.
-- Changes no existing rows (all are $0.00 or more). App versions before
-- v0.73.0 keep working until a month has a negative `released`.
alter table public.category_months
  drop constraint category_months_released_check,
  add constraint category_months_released_check check (abs(released) <= 999999999999);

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
begin
  select household_id into v_household from public.categories where id = p_category_id;
  if not found then
    raise exception 'Envelope not found' using errcode = 'P0002';
  end if;
  insert into public.category_months (household_id, category_id, month)
  values (v_household, p_category_id, p_month)
  on conflict (category_id, month) do nothing;
  update public.category_months
  set assigned = assigned + p_assigned_delta,
      released = released + p_released_delta
  where category_id = p_category_id and month = p_month;
end;
$$;
