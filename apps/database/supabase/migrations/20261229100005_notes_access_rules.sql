set lock_timeout = '5s';
set statement_timeout = '30s';

-- Access rules for notes. No stored row changes.
alter policy "Users can view notes in their workspaces" on public.notes
  using (
    creator_id = (select auth.uid())
    and exists (
      select 1
      from public.workspace_members wm
      where wm.ws_id = notes.ws_id
        and wm.user_id = (select auth.uid())
    )
  );

alter policy "Users can create notes in their workspaces" on public.notes
  with check (
    creator_id = (select auth.uid())
    and exists (
      select 1
      from public.workspace_members wm
      where wm.ws_id = notes.ws_id
        and wm.user_id = (select auth.uid())
    )
  );
