-- Direct reads of scheduled jobs and their runs need ai_lab, never include the
-- header values, and only the server writes them.
-- Migration: 20261223060040_cron_job_permissions.sql
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);

create function pg_temp.fid(n integer) returns uuid
language sql immutable as $$
  select ('c2230003-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.act_as(n integer) returns text
language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.fid(n), 'role', 'authenticated', 'aal', 'aal2')::text, true)
$$;

-- 1 creator, 2 ai_lab, 3 plain member, 4 guest whose role holds ai_lab.
select set_config('request.jwt.claims', '{}', true);
insert into auth.users (id, raw_app_meta_data)
select pg_temp.fid(n), '{}' from generate_series(1, 4) as n;
insert into public.users (id)
select pg_temp.fid(n) from generate_series(1, 4) as n
on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal)
values (pg_temp.fid(10), 'Cron permissions', pg_temp.fid(1), false);
insert into public.workspace_members (ws_id, user_id, type)
select pg_temp.fid(10), pg_temp.fid(n),
  (case when n = 4 then 'GUEST' else 'MEMBER' end)::public.workspace_member_type
from generate_series(1, 4) as n
on conflict (ws_id, user_id) do update set type = excluded.type;
update public.workspace_default_permissions set enabled = false
where ws_id = pg_temp.fid(10);
insert into public.workspace_roles (id, ws_id, name)
values (pg_temp.fid(30), pg_temp.fid(10), 'Lab');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled)
values (pg_temp.fid(30), pg_temp.fid(10), 'ai_lab', true);
-- Guests cannot be given a role. The row for 4 stands for one left behind.
alter table public.workspace_role_members disable trigger guard_role_member_requires_membership;
insert into public.workspace_role_members (role_id, user_id) values
  (pg_temp.fid(30), pg_temp.fid(2)), (pg_temp.fid(30), pg_temp.fid(4));
alter table public.workspace_role_members enable trigger guard_role_member_requires_membership;

insert into public.workspace_cron_jobs (id, ws_id, name, schedule, endpoint_url, headers_config)
values (pg_temp.fid(50), pg_temp.fid(10), 'Synthetic job', '0 0 * * *',
  'https://hooks.example.invalid/run', '[{"name":"X-Test","value":"synthetic"}]');
insert into public.workspace_cron_executions (job_id, status)
values (pg_temp.fid(50), 'success');

select ok(not has_table_privilege(role, 'public.' || relation, privilege),
  format('%s cannot %s %s', role, privilege, relation))
from unnest(array['anon', 'authenticated']) as role,
  unnest(array['workspace_cron_jobs', 'workspace_cron_executions']) as relation,
  unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege;
select ok(not has_column_privilege(role, 'public.workspace_cron_jobs', 'headers_config', 'SELECT'),
  role || ' cannot select header values')
from unnest(array['anon', 'authenticated']) as role;
select ok(has_table_privilege('service_role', 'public.workspace_cron_jobs', 'SELECT')
  and has_table_privilege('service_role', 'public.workspace_cron_jobs', 'UPDATE'),
  'the server still reads and writes jobs');

set local role authenticated;
select pg_temp.act_as(3);
select is((select count(id) from public.workspace_cron_jobs), 0::bigint,
  'a plain member reads no jobs');
select is((select count(*) from public.workspace_cron_executions), 0::bigint,
  'a plain member reads no runs');
select throws_ok($$insert into public.workspace_cron_jobs (ws_id, name, schedule)
  values (pg_temp.fid(10), 'x', '* * * * *')$$, '42501', null,
  'a plain member cannot add a job directly');
select pg_temp.act_as(4);
select is((select count(id) from public.workspace_cron_jobs), 0::bigint,
  'a guest reads no jobs');
select pg_temp.act_as(2);
select is((select name from public.workspace_cron_jobs), 'Synthetic job', 'ai_lab reads the job');
select is((select count(*) from public.workspace_cron_executions as run
  join public.workspace_cron_jobs as job on job.id = run.job_id), 1::bigint,
  'ai_lab reads the runs of the job');
select throws_ok($$select headers_config from public.workspace_cron_jobs$$, '42501', null,
  'ai_lab does not read header values');
select throws_ok($$update public.workspace_cron_jobs set endpoint_url = null$$, '42501', null,
  'ai_lab cannot change a job directly');
select pg_temp.act_as(1);
select is((select count(id) from public.workspace_cron_jobs), 1::bigint,
  'the workspace creator reads the job');
reset role;

select * from finish();
rollback;
