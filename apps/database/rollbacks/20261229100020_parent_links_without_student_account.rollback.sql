-- Restores the rule for reading invites from 20261229100012. Nothing else in
-- 100020 is undone. Under that rule members with "Manage users" also read
-- parent portal invites, so turn parent accounts off first.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';
alter policy "Users can view own Tulearn invites" on public.tulearn_parent_invites
  using (
    (select auth.uid()) = parent_user_id
    or public.has_workspace_permission(ws_id, (select auth.uid()), 'manage_users')
  );
commit;
