-- Reverses apps/database/supabase/migrations/20261223060060_email_invite_delete_permission.sql.
-- Restores the previous policy.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop policy workspace_email_invites_delete_permitted on public.workspace_email_invites;
create policy "Enable delete for organization members and current user"
on public.workspace_email_invites for delete to authenticated
using (
  lower((select auth.email())) = lower(email)
  or public.is_org_member((select auth.uid()), ws_id)
);
commit;
