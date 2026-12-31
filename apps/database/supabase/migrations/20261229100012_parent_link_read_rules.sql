set lock_timeout = '5s';
set statement_timeout = '30s';

-- Parent links and invites follow the same rule as the Learn API: the people
-- named on a row see it, and so do members with "Manage users".
alter policy "Users can view own Tulearn invites"
on public.tulearn_parent_invites
using (
  (select auth.uid()) = parent_user_id
  or public.has_workspace_permission(ws_id, (select auth.uid()), 'manage_users')
);

alter policy "Parents and linked students can view Tulearn links"
on public.tulearn_parent_student_links
using (
  (select auth.uid()) = parent_user_id
  or (select auth.uid()) = student_platform_user_id
  or public.has_workspace_permission(ws_id, (select auth.uid()), 'manage_users')
);
