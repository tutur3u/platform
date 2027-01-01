-- Days off, days to reach in a week, and earlier plans of a habit, so the
-- desktop app and the phone show the same habit. The Tasks server offers them
-- as soon as the columns exist. Every column has a constant default, so no row
-- is rewritten. The checks read this small table once while it is locked.
set local lock_timeout = '5s';
set local statement_timeout = '15s';

alter table public.workspace_habit_trackers
  add column is_private boolean not null default false,
  add column rest_days smallint[] not null default '{}'::smallint[],
  add column weekly_days smallint,
  add column plan_history jsonb not null default '{}'::jsonb,
  add constraint workspace_habit_trackers_rest_days_check
    check (
      coalesce(array_ndims(rest_days), 1) = 1
      and rest_days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]
      and cardinality(rest_days) <= 6
    ),
  add constraint workspace_habit_trackers_weekly_days_check
    check (weekly_days between 1 and 7),
  add constraint workspace_habit_trackers_plan_history_is_object_check
    check (jsonb_typeof(plan_history) = 'object'),
  add constraint plan_history_strict_payload_size_check
    check (octet_length(plan_history::text) <= 8192);

comment on column public.workspace_habit_trackers.is_private is
  'Only for the person who made the habit. The Tasks server applies it; the database has no rule of its own for it.';
comment on column public.workspace_habit_trackers.rest_days is
  'Weekdays off, 0 is Sunday. They do not break a streak.';
comment on column public.workspace_habit_trackers.weekly_days is
  'Days to reach in a week. Null: nobody has chosen any.';
comment on column public.workspace_habit_trackers.plan_history is
  'Earlier plans, each with its last day, and the periods in which the habit was archived. At most 8192 bytes, as the general limit for this table says.';
