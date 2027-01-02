-- Removes the plan of habits again. It stops while any habit has one, because
-- the columns are the only copy on the server.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

lock table public.workspace_habit_trackers in access exclusive mode;
-- tuturuuu: reviewed(dynamic-sql-review): read-only guard query; it raises while a habit has a plan, no EXECUTE or input.
do $$
begin
  if exists (
    select 1 from public.workspace_habit_trackers
    where is_private or rest_days <> '{}' or weekly_days is not null
      or plan_history <> '{}'
  ) then
    raise exception 'Habits with a plan exist. Keep a copy of the four columns first.';
  end if;
end
$$;

alter table public.workspace_habit_trackers
  drop column is_private,
  drop column rest_days,
  drop column weekly_days,
  drop column plan_history;
commit;
