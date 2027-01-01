-- Rollback proof for 20261229100044_habit_plan.sql.
-- verify-task-board-database-contract.mjs runs it on a disposable local stack
-- after the rollback and before it applies the migration again.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

select is(
  (select count(*)::integer from information_schema.columns
    where table_schema = 'public' and table_name = 'workspace_habit_trackers'
      and column_name in ('is_private', 'rest_days', 'weekly_days', 'plan_history')),
  0, 'rollback removes the four columns');
select is(
  (select count(*)::integer from pg_constraint
    where conrelid = 'public.workspace_habit_trackers'::regclass
      and conname in (
        'workspace_habit_trackers_rest_days_check',
        'workspace_habit_trackers_weekly_days_check',
        'workspace_habit_trackers_plan_history_is_object_check',
        'plan_history_strict_payload_size_check')),
  0, 'and their checks');
select ok(
  not has_table_privilege('authenticated', 'public.workspace_habit_trackers',
    'select, insert, update, delete')
  and not has_table_privilege('anon', 'public.workspace_habit_trackers',
    'select, insert, update, delete'),
  'clients still have no direct access');

select * from finish();
rollback;
