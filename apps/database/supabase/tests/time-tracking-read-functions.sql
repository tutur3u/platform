begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.pid(n integer) returns uuid
language sql immutable as $$
  select ('c1a21233-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

-- Runs one query as a person, as the server or signed out, and undoes it.
-- who: a person's number, 'server', 'anon', or 'nobody' (signed in, no person).
create function pg_temp.ask(who text, query text) returns text
language plpgsql as $$
declare
  answer text;
  db_role text := case who when 'server' then 'service_role' when 'anon' then 'anon' else 'authenticated' end;
begin
  begin
    perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
      'sub', case when who ~ '^\d+$' then pg_temp.pid(who::integer) end,
      'role', db_role, 'aal', 'aal2'))::text, true);
    execute format('set local role %I', db_role);
    execute query into answer;
    raise exception using errcode = 'ZZ001', message = coalesce(answer, 'nothing');
  exception
    when sqlstate 'ZZ001' then return sqlerrm;
    when insufficient_privilege then return 'refused';
    when raise_exception then
      if sqlerrm like 'Access denied%' then return 'refused'; end if;
      raise;
  end;
end;
$$;

-- Team 20: 1 creator, 2 and 3 members, 4 guest, 5 left, 7 manages time tracking,
-- 8 plain member who manages it only in team 21. 6 belongs only to team 21.
insert into auth.users (id, raw_app_meta_data)
select pg_temp.pid(n), '{}' from generate_series(1, 8) as n;
insert into public.users (id)
select pg_temp.pid(n) from generate_series(1, 8) as n
on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal) values
  (pg_temp.pid(20), 'Sample team', pg_temp.pid(1), false),
  (pg_temp.pid(21), 'Other team', pg_temp.pid(6), false);
insert into public.workspace_members (ws_id, user_id, type)
select pg_temp.pid(team), pg_temp.pid(n), kind::public.workspace_member_type
from (values (20, 1, 'MEMBER'), (20, 2, 'MEMBER'), (20, 3, 'MEMBER'), (20, 4, 'GUEST'),
  (20, 7, 'MEMBER'), (20, 8, 'MEMBER'), (21, 6, 'MEMBER'), (21, 8, 'MEMBER')) as m (team, n, kind)
on conflict do nothing;
update public.workspace_default_permissions set enabled = false
where ws_id in (pg_temp.pid(20), pg_temp.pid(21));
insert into public.workspace_roles (id, ws_id, name) values
  (pg_temp.pid(30), pg_temp.pid(20), 'Time managers'),
  (pg_temp.pid(31), pg_temp.pid(21), 'Time managers');
insert into public.workspace_role_members (role_id, user_id) values
  (pg_temp.pid(30), pg_temp.pid(7)), (pg_temp.pid(31), pg_temp.pid(8));
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled) values
  (pg_temp.pid(20), pg_temp.pid(30), 'manage_time_tracking_requests', true),
  (pg_temp.pid(21), pg_temp.pid(31), 'manage_time_tracking_requests', true);

alter table public.time_tracking_sessions disable trigger user;
insert into public.time_tracking_sessions
  (ws_id, user_id, title, start_time, end_time, duration_seconds, is_running)
select pg_temp.pid(20), pg_temp.pid(n), 'Session of ' || n,
  now() - interval '2 hours', now() - interval '1 hour', 3600, false
from unnest(array[2, 3]) as n;
alter table public.time_tracking_sessions enable trigger user;

-- 1. Four functions that only the server may call.
create temp table server_only (signature text primary key, call text not null);
insert into server_only values
  ('public.get_time_tracking_sessions_paginated(uuid,text,integer,integer,text)',
    format('select public.get_time_tracking_sessions_paginated(%L)', pg_temp.pid(20))),
  ('public.get_time_tracking_daily_activity(uuid,integer,uuid)',
    format('select public.get_time_tracking_daily_activity(%L)', pg_temp.pid(20))),
  ('public.get_period_summary_stats(uuid,text)',
    format('select public.get_period_summary_stats(%L)', pg_temp.pid(20))),
  ('public.get_daily_activity_heatmap(uuid,uuid,integer)',
    format('select public.get_daily_activity_heatmap(%L)', pg_temp.pid(20)));
select ok(not has_function_privilege('authenticated', signature, 'execute')
  and not has_function_privilege('anon', signature, 'execute')
  and has_function_privilege('service_role', signature, 'execute')
  and not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = signature::regprocedure and a.grantee = 0),
  'only the server may call ' || split_part(signature, '(', 1))
from server_only order by signature;
select is(pg_temp.ask(who, call), 'refused',
  split_part(signature, '(', 1) || ' refuses ' || who)
from server_only, unnest(array['2', '4', '5', '6', '8', 'anon', 'nobody']) as who
order by signature, who;
select is((select count(*)::integer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in (
    'get_time_tracking_sessions_paginated', 'get_time_tracking_daily_activity',
    'get_period_summary_stats', 'get_daily_activity_heatmap',
    'get_time_tracking_stats', 'get_grouped_sessions_paginated')),
  6, 'each function has one version');

select * from finish();
rollback;
