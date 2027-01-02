begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

create function pg_temp.pid(n integer) returns uuid
language sql immutable as $$
  select ('c1a21231-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

-- Runs one statement as a signed-in person (or anon) and undoes it.
-- Returns the number of rows, or 'denied'.
create function pg_temp.as_person(n integer, statement text) returns text
language plpgsql as $$
declare
  affected bigint;
  who text := case when n is null then 'anon' else 'authenticated' end;
begin
  begin
    perform set_config('request.jwt.claims', jsonb_build_object(
      'sub', pg_temp.pid(n), 'role', who, 'aal', 'aal2')::text, true);
    execute format('set local role %I', who);
    execute statement;
    get diagnostics affected = row_count;
    raise exception using errcode = 'ZZ001', message = affected::text;
  exception
    when sqlstate 'ZZ001' then return sqlerrm;
    when insufficient_privilege then return 'denied';
  end;
end;
$$;

-- 1 creator, 2 and 3 members with a goal each, 4 guest, 5 left (goal remains), 6 outsider
insert into auth.users (id, raw_app_meta_data)
select pg_temp.pid(n), '{}' from generate_series(1, 6) as n;
insert into public.users (id)
select pg_temp.pid(n) from generate_series(1, 6) as n
on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal)
values (pg_temp.pid(20), 'Sample team', pg_temp.pid(1), false);
insert into public.workspace_members (ws_id, user_id, type) values
  (pg_temp.pid(20), pg_temp.pid(1), 'MEMBER'),
  (pg_temp.pid(20), pg_temp.pid(2), 'MEMBER'),
  (pg_temp.pid(20), pg_temp.pid(3), 'MEMBER'),
  (pg_temp.pid(20), pg_temp.pid(4), 'GUEST')
on conflict do nothing;
insert into public.time_tracking_goals (id, ws_id, user_id, daily_goal_minutes) values
  (pg_temp.pid(32), pg_temp.pid(20), pg_temp.pid(2), 60),
  (pg_temp.pid(33), pg_temp.pid(20), pg_temp.pid(3), 90),
  (pg_temp.pid(35), pg_temp.pid(20), pg_temp.pid(5), 30);

create function pg_temp.goals(n integer) returns text language sql as $$
  select pg_temp.as_person(n, format(
    'select id from public.time_tracking_goals where ws_id = %L', pg_temp.pid(20)))
$$;
create function pg_temp.on_goal(n integer, goal integer, verb text) returns text language sql as $$
  select pg_temp.as_person(n, format(case verb
    when 'read' then 'select id from public.time_tracking_goals where id = %L'
    when 'update' then 'update public.time_tracking_goals set daily_goal_minutes = 10 where id = %L'
    else 'delete from public.time_tracking_goals where id = %L' end, pg_temp.pid(goal)))
$$;

select is(pg_temp.goals(2), '1', 'member 2 sees one goal');
select is(pg_temp.on_goal(2, 32, 'read'), '1', 'member 2 sees their own goal');
select is(pg_temp.goals(3), '1', 'member 3 sees one goal');
select is(pg_temp.goals(1), '0', 'creator without a goal sees none');
select is(pg_temp.goals(4), '0', 'guest without a goal sees none');
select is(pg_temp.goals(5), '0', 'former member sees none');
select is(pg_temp.goals(6), '0', 'outsider sees none');
select ok(pg_temp.goals(null) in ('0', 'denied'), 'signed out sees none');
select is(pg_temp.on_goal(2, 32, 'update'), '1', 'own goal can be changed');
select is(pg_temp.on_goal(2, 32, 'delete'), '1', 'own goal can be deleted');
select is(pg_temp.on_goal(2, 33, 'update'), '0', 'other goal stays unchanged');
select is(pg_temp.on_goal(2, 33, 'delete'), '0', 'other goal is not deleted');
select is(pg_temp.on_goal(1, 33, 'update'), '0', 'creator changes no other goal');
select is(pg_temp.as_person(2, format('insert into public.time_tracking_goals (ws_id, user_id) values (%L, %L)', pg_temp.pid(20), pg_temp.pid(2))), '1', 'own goal can be added');
select is(pg_temp.as_person(2, format('insert into public.time_tracking_goals (ws_id, user_id) values (%L, %L)', pg_temp.pid(20), pg_temp.pid(3))), 'denied', 'no goal for somebody else');

select * from finish();
rollback;
