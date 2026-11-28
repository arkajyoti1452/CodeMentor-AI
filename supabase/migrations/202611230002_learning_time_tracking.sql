-- Track authenticated, foreground workspace time by the user's local calendar day.
create table if not exists public.learning_time (
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_date date not null,
  seconds integer not null default 0 check (seconds between 0 and 86400),
  last_heartbeat_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, activity_date)
);

alter table public.learning_time enable row level security;
drop policy if exists "learning_time_select_own" on public.learning_time;
create policy "learning_time_select_own" on public.learning_time
  for select to authenticated using (user_id = (select auth.uid()));

revoke all privileges on table public.learning_time from anon, authenticated;
grant select on table public.learning_time to authenticated;

create or replace function public.record_learning_heartbeat(p_activity_date date, p_reset boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_seconds integer;
begin
  if v_user_id is null then
    raise exception 'Sign in is required to record learning time';
  end if;
  if p_activity_date < (current_date - 1) or p_activity_date > (current_date + 1) then
    raise exception 'Activity date must be today in the user''s local timezone';
  end if;

  if p_reset then
    insert into public.learning_time (user_id, activity_date, seconds, last_heartbeat_at, updated_at)
    values (v_user_id, p_activity_date, 0, now(), now())
    on conflict (user_id, activity_date) do update
      set last_heartbeat_at = now(), updated_at = now()
    returning seconds into v_seconds;
    return v_seconds;
  end if;

  insert into public.learning_time (user_id, activity_date, seconds, last_heartbeat_at, updated_at)
  values (v_user_id, p_activity_date, 0, now(), now())
  on conflict (user_id, activity_date) do update
    set seconds = least(86400, public.learning_time.seconds + least(60, greatest(0, floor(extract(epoch from (now() - public.learning_time.last_heartbeat_at)))::integer))),
        last_heartbeat_at = now(),
        updated_at = now()
  returning seconds into v_seconds;
  return v_seconds;
end;
$$;

revoke all on function public.record_learning_heartbeat(date, boolean) from public, anon;
grant execute on function public.record_learning_heartbeat(date, boolean) to authenticated;
