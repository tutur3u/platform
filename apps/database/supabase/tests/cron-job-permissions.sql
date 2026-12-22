-- Scheduled jobs and their runs are read and written on the server only.
-- Migration: 20261223060040_cron_job_permissions.sql
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);

create function pg_temp.fid(n integer) returns uuid
language sql immutable as $$
  select ('c2230003-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

-- 1 creator, who holds every permission of the workspace.
select set_config('request.jwt.claims', '{}', true);
insert into auth.users (id, raw_app_meta_data) values (pg_temp.fid(1), '{}');
insert into public.users (id) values (pg_temp.fid(1)) on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal)
values (pg_temp.fid(10), 'Cron permissions', pg_temp.fid(1), false);
insert into public.workspace_cron_jobs (id, ws_id, name, schedule, endpoint_url)
values (pg_temp.fid(50), pg_temp.fid(10), 'Synthetic job', '0 0 * * *',
  'https://hooks.example.invalid/run');
insert into public.workspace_cron_executions (job_id, status)
values (pg_temp.fid(50), 'success');

select ok(not has_table_privilege(role, 'public.' || relation, privilege),
  format('%s cannot %s %s', role, privilege, relation))
from unnest(array['anon', 'authenticated']) as role,
  unnest(array['workspace_cron_jobs', 'workspace_cron_executions']) as relation,
  unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege;
select ok(not has_any_column_privilege(role, 'public.workspace_cron_jobs', 'SELECT'),
  role || ' selects no column of a job')
from unnest(array['anon', 'authenticated']) as role;

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', pg_temp.fid(1), 'role', 'authenticated', 'aal', 'aal2')::text, true);
set local role authenticated;
select throws_ok($$select id from public.workspace_cron_jobs$$, '42501', null,
  'the workspace creator does not read jobs directly');
select throws_ok($$select id from public.workspace_cron_executions$$, '42501', null,
  'the workspace creator does not read runs directly');
select throws_ok($$update public.workspace_cron_jobs set endpoint_url = null$$, '42501', null,
  'the workspace creator does not change a job directly');
reset role;

set local role service_role;
select is((select name from public.workspace_cron_jobs where id = pg_temp.fid(50)),
  'Synthetic job', 'the server reads the job');
select is((select count(*) from public.workspace_cron_executions as run
  where run.job_id = pg_temp.fid(50)), 1::bigint, 'the server reads the runs of the job');
select lives_ok($$update public.workspace_cron_jobs set active = false
  where id = pg_temp.fid(50)$$, 'the server changes the job');
reset role;

select * from finish();
rollback;
