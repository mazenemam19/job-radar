-- Hardening follow-up for source_schedule_state (#184, C3 review).
-- Maintains updated_at on future writers and makes service_role table
-- privileges explicit. Rollback: drop trigger/function, revoke delete; the
-- table itself remains standalone (drop table if exists public.source_schedule_state).

create or replace function public.touch_source_schedule_state_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function public.touch_source_schedule_state_updated_at() from public, anon, authenticated;
grant execute on function public.touch_source_schedule_state_updated_at() to service_role;

drop trigger if exists source_schedule_state_touch_updated_at on public.source_schedule_state;

create trigger source_schedule_state_touch_updated_at
  before update on public.source_schedule_state
  for each row
  execute function public.touch_source_schedule_state_updated_at();

grant delete on table public.source_schedule_state to service_role;
