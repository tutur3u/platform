-- Restores the rules for reading invites and links from 20261229100012. Nothing
-- else in 100020 is undone. Under those rules members with "Manage users" also
-- read parent portal invites and links, so turn parent accounts off first.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';
alter policy "Users can view own Tulearn invites" on public.tulearn_parent_invites
  using (
    (select auth.uid()) = parent_user_id
    or public.has_workspace_permission(ws_id, (select auth.uid()), 'manage_users')
  );
alter policy "Parents and linked students can view Tulearn links" on public.tulearn_parent_student_links
  using (
    (select auth.uid()) = parent_user_id
    or (select auth.uid()) = student_platform_user_id
    or public.has_workspace_permission(ws_id, (select auth.uid()), 'manage_users')
  );
commit;
