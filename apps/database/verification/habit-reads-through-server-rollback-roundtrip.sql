-- Rollback proof for 20261229100041_habit_reads_through_server.sql.
-- verify-database-contracts.mjs task-board runs it on a disposable local stack
-- after the rollback and before it applies the migration again.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

select is(
  (select count(*)::integer from pg_policies
    where schemaname = 'public' and cmd = 'SELECT'
      and (tablename, policyname) in (
        ('workspace_habit_trackers',
          'Users can view habit trackers in their workspaces'),
        ('workspace_habit_tracker_entries',
          'Users can view habit tracker entries in their workspaces'),
        ('workspace_habit_tracker_streak_actions',
          'Users can view habit tracker streak actions in their workspaces'))),
  3, 'rollback restores the three read policies');

select ok(
  (select bool_and(has_table_privilege('authenticated', name, 'select')
      and not has_table_privilege('authenticated', name, 'insert, update, delete'))
    from unnest(array['public.workspace_habit_trackers',
      'public.workspace_habit_tracker_entries',
      'public.workspace_habit_tracker_streak_actions']) as name),
  'rollback restores reads and no writes for signed-in clients');

select ok(
  (select not bool_or(has_table_privilege('anon', name, 'select, insert, update, delete'))
    from unnest(array['public.workspace_habit_trackers',
      'public.workspace_habit_tracker_entries',
      'public.workspace_habit_tracker_streak_actions']) as name),
  'rollback gives signed-out clients nothing');

select ok(
  has_function_privilege('authenticated',
    'public.get_workspace_habit_tracker_latest_stats(uuid,uuid,uuid[])', 'execute')
  and not has_function_privilege('anon',
    'public.get_workspace_habit_tracker_latest_stats(uuid,uuid,uuid[])', 'execute'),
  'rollback restores the statistics function for signed-in clients only');

select * from finish();
rollback;
