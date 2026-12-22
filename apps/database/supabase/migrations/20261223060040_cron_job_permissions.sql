-- Scheduled jobs and their runs are read and changed through the server only.
-- The routes and pages check ai_lab and use the service role, and header values
-- stay write-only there. Signed-in clients need no access to either table.
--
-- Deploy the application first: Web and Workspace, with the pages that read
-- jobs with the service role. They work before and after this migration; older
-- versions show no jobs after it, and an error page in place of the run list.
-- No mobile or browser client uses these tables directly.
-- Rollback: apps/database/rollbacks/20261223060040_cron_job_permissions.rollback.sql

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop policy "Enable all access for workspace members"
on public.workspace_cron_executions;
drop policy "Enable all access for workspace members"
on public.workspace_cron_jobs;

revoke all on table public.workspace_cron_jobs, public.workspace_cron_executions
from public, anon, authenticated;
grant select, insert, update, delete on table
  public.workspace_cron_jobs,
  public.workspace_cron_executions
to service_role;

-- Stop, and undo everything above, unless the tables have exactly these policies
-- and client roles have no access.
-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution
do $$
declare
  problem text;
begin
  with expected (relation, policy, mode, command, roles) as (values
    ('workspace_cron_jobs', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}'),
    ('workspace_cron_executions', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}')
  ), actual as (
    select tablename::text, policyname::text, permissive, cmd, roles::text
    from pg_catalog.pg_policies
    where schemaname = 'public' and tablename in (select relation from expected)
  ), differences as (
    select 'missing' as state, missing.*
    from (table expected except table actual) as missing
    union all
    select 'unexpected', unexpected.*
    from (table actual except table expected) as unexpected
  )
  select string_agg(format('%s %s on %s (%s %s to %s)',
    state, policy, relation, mode, command, roles), '; ') into problem
  from differences;
  if problem is not null then
    raise exception 'policies differ: %', problem;
  end if;

  select string_agg(c.relname, ', ') into problem
  from pg_catalog.pg_class as c
  where c.relnamespace = 'public'::regnamespace
    and c.relname in ('workspace_cron_jobs', 'workspace_cron_executions')
    and not c.relrowsecurity;
  if problem is not null then
    raise exception 'row security is off: %', problem;
  end if;

  select string_agg(format('%s %s %s', role_name, privilege, relation), '; ') into problem
  from unnest(array['anon', 'authenticated']) as role_name,
    unnest(array['public.workspace_cron_jobs',
      'public.workspace_cron_executions']) as relation,
    unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege
  where has_table_privilege(role_name, relation, privilege)
    or case when privilege in ('SELECT', 'INSERT', 'UPDATE')
      then has_any_column_privilege(role_name, relation, privilege) else false end;
  if problem is not null then
    raise exception 'unexpected access: %', problem;
  end if;
end
$$;

commit;
