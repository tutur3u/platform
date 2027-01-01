-- Rollback proof for 20261229100042_habit_skips_through_server.sql.
-- verify-database-contracts.mjs task-board runs it on a disposable local stack
-- after the rollback and before it applies the migration again.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

-- Both rules let in people who belong to the workspace, and nobody else.
select is(
  (select count(*)::integer from pg_policies
    where schemaname = 'public' and tablename = 'habit_skipped_occurrences'
      and permissive = 'PERMISSIVE'),
  2, 'rollback restores two rules');
select is(
  (select count(*)::integer from pg_policies
    where schemaname = 'public' and tablename = 'habit_skipped_occurrences'
      and permissive = 'PERMISSIVE'
      and regexp_replace(qual, '\s', '', 'g') = '(ws_idIN(SELECTworkspace_members.ws_idFROMworkspace_membersWHERE(workspace_members.user_id=auth.uid())))'
      and ((cmd = 'SELECT' and with_check is null
          and policyname = 'Users can view skipped habit occurrences in their workspaces')
        or (cmd = 'ALL' and with_check = qual
          and policyname = 'Users can manage skipped habit occurrences in their workspaces'))),
  2, 'with the same names, commands and conditions');
select ok(
  (select bool_and(has_table_privilege('authenticated',
      'public.habit_skipped_occurrences', operation))
    from unnest(array['select', 'insert', 'update', 'delete']) as operation),
  'rollback restores the rights of signed-in clients');
select ok(
  not has_table_privilege('anon', 'public.habit_skipped_occurrences',
    'select, insert, update, delete'),
  'rollback gives signed-out clients nothing');

select * from finish();
rollback;
