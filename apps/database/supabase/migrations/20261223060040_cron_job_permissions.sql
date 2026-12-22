-- Direct reads of scheduled jobs and their runs need ai_lab, as the pages do,
-- and only the server writes them or reads header values.
--
-- Deploy the application first. Its routes read and write jobs with the
-- service role after their own permission checks, and its pages no longer
-- select headers_config as the member. Both work before and after this
-- migration. No mobile or browser client uses these tables directly.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop policy "Enable all access for workspace members"
on public.workspace_cron_jobs;

create policy workspace_cron_jobs_select_permitted
on public.workspace_cron_jobs for select to authenticated
using (
  public.is_org_member((select auth.uid()), ws_id)
  and public.has_workspace_permission(ws_id, (select auth.uid()), 'ai_lab')
);

drop policy "Enable all access for workspace members"
on public.workspace_cron_executions;

-- Executions follow the job: the subquery runs under the policy above.
create policy workspace_cron_executions_select_permitted
on public.workspace_cron_executions for select to authenticated
using (
  exists (
    select 1 from public.workspace_cron_jobs as job
    where job.id = workspace_cron_executions.job_id
  )
);

revoke insert, update, delete, truncate on table
  public.workspace_cron_jobs,
  public.workspace_cron_executions
from anon, authenticated;

-- headers_config is left out on purpose: header values are write-only. New
-- columns stay hidden until listed.
revoke select on table public.workspace_cron_jobs from anon, authenticated;
grant select (
  id, ws_id, dataset_id, name, schedule, schedule_timezone, active,
  created_at, cron_job_id, endpoint_url, http_method, retry_count, timeout_ms,
  external_app_id, external_job_key, failure_count, last_run_at, last_status,
  next_run_at, locked_at, locked_by
) on table public.workspace_cron_jobs to authenticated;

-- Stop, and undo everything above, unless the tables have exactly these policies,
-- client roles have no write access, and none reads header values.
-- tuturuuu: reviewed(dynamic-sql-review): static catalog assertions only, no dynamic execution
do $$
declare
  problem text;
begin
  with expected (relation, policy, mode, command, roles) as (values
    ('workspace_cron_jobs', 'workspace_cron_jobs_select_permitted', 'PERMISSIVE', 'SELECT', '{authenticated}'),
    ('workspace_cron_jobs', 'account_required_mfa', 'RESTRICTIVE', 'ALL', '{authenticated}'),
    ('workspace_cron_executions', 'workspace_cron_executions_select_permitted', 'PERMISSIVE', 'SELECT', '{authenticated}'),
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
    unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege
  where has_table_privilege(role_name, relation, privilege)
    or case when privilege in ('INSERT', 'UPDATE')
      then has_any_column_privilege(role_name, relation, privilege) else false end;
  if problem is not null then
    raise exception 'unexpected access: %', problem;
  end if;

  if has_column_privilege('anon', 'public.workspace_cron_jobs', 'headers_config', 'SELECT')
    or has_column_privilege('authenticated', 'public.workspace_cron_jobs', 'headers_config', 'SELECT') then
    raise exception 'header values are readable';
  end if;
end
$$;

commit;
