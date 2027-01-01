-- Habits are read through the Tasks server, which admits full members of the
-- workspace. Signed-in clients have no direct access to these tables or to the
-- statistics function; every app already uses the server.
set local lock_timeout = '5s';
set local statement_timeout = '15s';

drop policy if exists "Users can view habit trackers in their workspaces"
  on public.workspace_habit_trackers;
drop policy if exists "Users can view habit tracker entries in their workspaces"
  on public.workspace_habit_tracker_entries;
drop policy if exists "Users can view habit tracker streak actions in their workspaces"
  on public.workspace_habit_tracker_streak_actions;

revoke all on table
  public.workspace_habit_trackers,
  public.workspace_habit_tracker_entries,
  public.workspace_habit_tracker_streak_actions
  from public, anon, authenticated;

revoke all on function
  public.get_workspace_habit_tracker_latest_stats(uuid, uuid, uuid[])
  from public, anon, authenticated;
grant execute on function
  public.get_workspace_habit_tracker_latest_stats(uuid, uuid, uuid[])
  to service_role;

comment on table public.workspace_habit_trackers is
  'Habits of a workspace. Clients read and write them through the Tasks server only.';
comment on table public.workspace_habit_tracker_entries is
  'Habit entries, each of one person. Clients read and write them through the Tasks server only.';
comment on table public.workspace_habit_tracker_streak_actions is
  'Days on which a person kept a streak. Clients read and write them through the Tasks server only.';
comment on function
  public.get_workspace_habit_tracker_latest_stats(uuid, uuid, uuid[]) is
  'Returns the latest habit entry and the totals of one person. Only the Tasks server calls it.';
