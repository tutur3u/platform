-- Reverses apps/database/supabase/migrations/20261223060040_cron_job_permissions.sql.
-- Restores the previous policies. Use it only if a reader was missed, and fix
-- that reader next.
--
-- It restores the two previous policies and grants select, insert, update and
-- delete on both tables to signed-in users. Nothing else is granted.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create policy "Enable all access for workspace members"
on public.workspace_cron_executions for all to authenticated
using (exists (
  select 1 from public.workspace_cron_jobs as wcj
  where wcj.id = workspace_cron_executions.job_id
))
with check (exists (
  select 1 from public.workspace_cron_jobs as wcj
  where wcj.id = workspace_cron_executions.job_id
));

create policy "Enable all access for workspace members"
on public.workspace_cron_jobs for all to authenticated
using (public.is_org_member((select auth.uid()), ws_id))
with check (public.is_org_member((select auth.uid()), ws_id));

grant select, insert, update, delete on table
  public.workspace_cron_jobs,
  public.workspace_cron_executions
to authenticated;
commit;
