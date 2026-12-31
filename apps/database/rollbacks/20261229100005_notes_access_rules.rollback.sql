-- Reverses apps/database/supabase/migrations/20261229100005_notes_access_rules.sql.
-- No stored row changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter policy "Users can view notes in their workspaces" on public.notes
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.ws_id = notes.ws_id
        and wm.user_id = (select auth.uid())
    )
  );

alter policy "Users can create notes in their workspaces" on public.notes
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.ws_id = notes.ws_id
        and wm.user_id = (select auth.uid())
    )
  );

commit;
