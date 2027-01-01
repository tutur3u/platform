-- Restores the direct reads that signed-in clients had before 20261229100041.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

create policy "Users can view habit trackers in their workspaces"
  on public.workspace_habit_trackers for select
  using (ws_id in (select wm.ws_id from public.workspace_members wm
    where wm.user_id = (select auth.uid())));
create policy "Users can view habit tracker entries in their workspaces"
  on public.workspace_habit_tracker_entries for select
  using (ws_id in (select wm.ws_id from public.workspace_members wm
    where wm.user_id = (select auth.uid())));
create policy "Users can view habit tracker streak actions in their workspaces"
  on public.workspace_habit_tracker_streak_actions for select
  using (ws_id in (select wm.ws_id from public.workspace_members wm
    where wm.user_id = (select auth.uid())));

grant select on table
  public.workspace_habit_trackers,
  public.workspace_habit_tracker_entries,
  public.workspace_habit_tracker_streak_actions
  to authenticated;
-- tuturuuu: reviewed(function-grant): public.get_workspace_habit_tracker_latest_stats(uuid,uuid,uuid[]) review=rollback-restores-signed-in-callers
grant execute on function
  public.get_workspace_habit_tracker_latest_stats(uuid, uuid, uuid[])
  to authenticated;

comment on table public.workspace_habit_trackers is
  'Workspace-scoped trackers. Direct client reads are RLS-scoped; writes must go through server-owned habit tracker routes.';
comment on table public.workspace_habit_tracker_entries is
  'Per-user habit tracker entries. Direct client reads are RLS-scoped; writes must go through server-owned habit tracker routes.';
comment on table public.workspace_habit_tracker_streak_actions is
  'Per-user streak actions. Direct client reads are RLS-scoped; writes must go through server-owned habit tracker routes.';
comment on function
  public.get_workspace_habit_tracker_latest_stats(uuid, uuid, uuid[]) is
  'Returns latest habit stats only when direct authenticated callers are workspace members requesting a current linked workspace member; service_role remains unrestricted for server-owned calls.';
commit;
