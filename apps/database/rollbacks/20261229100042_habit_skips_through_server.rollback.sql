-- Restores the direct access that signed-in clients had before 20261229100042.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

create policy "Users can view skipped habit occurrences in their workspaces"
  on public.habit_skipped_occurrences
  for select
  using (
    ws_id in (
      select ws_id
      from public.workspace_members
      where user_id = auth.uid()
    )
  );
create policy "Users can manage skipped habit occurrences in their workspaces"
  on public.habit_skipped_occurrences
  for all
  using (
    ws_id in (
      select ws_id
      from public.workspace_members
      where user_id = auth.uid()
    )
  )
  with check (
    ws_id in (
      select ws_id
      from public.workspace_members
      where user_id = auth.uid()
    )
  );

grant select, insert, update, delete on table public.habit_skipped_occurrences
  to authenticated;

comment on table public.habit_skipped_occurrences is
  'Stores per-occurrence habit skips so skipped days do not get auto-rescheduled until explicitly revoked.';
commit;
