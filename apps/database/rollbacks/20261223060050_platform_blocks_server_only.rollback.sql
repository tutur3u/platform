-- Reverses apps/database/supabase/migrations/20261223060050_platform_blocks_server_only.sql.
-- Restores the previous policies. Use it only if a reader was missed, and fix
-- that reader next.
--
-- It restores the two previous policies and grants select, insert, update and
-- delete on both tables to signed-in users. Nothing else is granted.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create policy "Allow root workspace users to manage blocked_ips"
on public.blocked_ips for all to authenticated
using (exists (
  select 1 from public.workspace_user_linked_users
  where workspace_user_linked_users.platform_user_id = (select auth.uid())
    and workspace_user_linked_users.ws_id = '00000000-0000-0000-0000-000000000000'::uuid
))
with check (exists (
  select 1 from public.workspace_user_linked_users
  where workspace_user_linked_users.platform_user_id = (select auth.uid())
    and workspace_user_linked_users.ws_id = '00000000-0000-0000-0000-000000000000'::uuid
));

create policy "Allow users from root workspace to manage the blacklist"
on public.email_blacklist for all to authenticated
using (exists (
  select 1 from public.workspace_user_linked_users
  where workspace_user_linked_users.platform_user_id = (select auth.uid())
    and workspace_user_linked_users.ws_id = '00000000-0000-0000-0000-000000000000'::uuid
))
with check (exists (
  select 1 from public.workspace_user_linked_users
  where workspace_user_linked_users.platform_user_id = (select auth.uid())
    and workspace_user_linked_users.ws_id = '00000000-0000-0000-0000-000000000000'::uuid
));

grant select, insert, update, delete on table
  public.blocked_ips,
  public.email_blacklist
to authenticated;
commit;
