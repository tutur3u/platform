-- Platform-wide totals are for the admin dashboard's server client only.
-- Migration: 20261223060070_platform_statistics_server_only.sql
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(45);

create temp table calls (name text, statement text);
insert into calls
select name, format('select count(*) from public.%s(%s)', name, args)
from (values
  ('get_dau_count', ''), ('get_wau_count', ''), ('get_mau_count', ''),
  ('get_engagement_metrics_over_time', '7'), ('get_active_sessions_count', ''),
  ('get_auth_session_statistics', ''), ('get_sessions_by_device', ''),
  ('get_auth_provider_stats', ''), ('get_sign_ins_by_provider', '7'),
  ('get_workspace_statistics', ''), ('get_workspace_member_distribution', ''),
  ('get_recent_actions_summary', '7'), ('get_action_frequency_by_hour', ''),
  ('get_activity_heatmap', ''), ('get_feature_adoption', '''7d''')
) as functions(name, args);
grant select on calls to anon, authenticated, service_role;

set local role anon;
select throws_ok(statement, '42501', 'permission denied for function ' || name,
  'anon cannot call ' || name) from calls order by name;
reset role;
set local request.jwt.claims =
  '{"sub":"c2230006-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select throws_ok(statement, '42501', 'permission denied for function ' || name,
  'a signed-in user cannot call ' || name) from calls order by name;
reset role;
set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;
select lives_ok(statement, 'the server can call ' || name) from calls order by name;
reset role;

select * from finish();
rollback;
