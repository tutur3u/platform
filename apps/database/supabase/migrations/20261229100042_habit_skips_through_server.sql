-- Skipped habit days are read and written through the Tasks and Calendar
-- servers, which admit full members of the workspace. Signed-in clients have
-- no direct access; every app already uses the servers.
set local lock_timeout = '5s';
set local statement_timeout = '15s';

drop policy if exists "Users can view skipped habit occurrences in their workspaces"
  on public.habit_skipped_occurrences;
drop policy if exists "Users can manage skipped habit occurrences in their workspaces"
  on public.habit_skipped_occurrences;

revoke all on table public.habit_skipped_occurrences
  from public, anon, authenticated;

comment on table public.habit_skipped_occurrences is
  'Days on which a scheduled habit is skipped, so that it is not scheduled again until the skip is undone. Clients read and write them through the server only.';
