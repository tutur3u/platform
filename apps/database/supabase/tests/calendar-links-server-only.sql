-- Links between calendar events and tasks or habits are written only by the server.
-- Migration: 20261223060105_calendar_links_server_only.sql
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(56);

select set_config('request.jwt.claims', '{}', true);
insert into auth.users (id, raw_app_meta_data)
values ('c2230780-0000-4000-8000-000000000001', '{}');
insert into public.users (id)
values ('c2230780-0000-4000-8000-000000000001') on conflict do nothing;
insert into public.workspaces (id, name, personal, creator_id)
values ('c2230780-0000-4000-8000-000000000010', 'Synthetic', false,
  'c2230780-0000-4000-8000-000000000001');
insert into public.workspace_members (ws_id, user_id, type)
values ('c2230780-0000-4000-8000-000000000010', 'c2230780-0000-4000-8000-000000000001', 'MEMBER')
on conflict (ws_id, user_id) do update set type = excluded.type;
insert into public.workspace_habits (id, ws_id, name)
values ('c2230780-0000-4000-8000-000000000020', 'c2230780-0000-4000-8000-000000000010', 'Synthetic');
insert into public.workspace_boards (id, ws_id, name, creator_id)
values ('c2230780-0000-4000-8000-000000000040', 'c2230780-0000-4000-8000-000000000010', 'Synthetic',
  'c2230780-0000-4000-8000-000000000001');
insert into public.task_lists (id, name, board_id, creator_id)
values ('c2230780-0000-4000-8000-000000000041', 'Synthetic', 'c2230780-0000-4000-8000-000000000040',
  'c2230780-0000-4000-8000-000000000001');
insert into public.tasks (id, name, list_id, creator_id)
values ('c2230780-0000-4000-8000-000000000042', 'Synthetic', 'c2230780-0000-4000-8000-000000000041',
  'c2230780-0000-4000-8000-000000000001');
insert into public.workspace_calendar_events (id, ws_id, title, description, start_at, end_at)
values
  ('c2230780-0000-4000-8000-000000000031', 'c2230780-0000-4000-8000-000000000010',
    'Synthetic', '', '2026-08-10 09:00:00+00', '2026-08-10 10:00:00+00'),
  ('c2230780-0000-4000-8000-000000000032', 'c2230780-0000-4000-8000-000000000010',
    'Synthetic', '', '2026-08-11 09:00:00+00', '2026-08-11 10:00:00+00');
insert into public.habit_calendar_events (habit_id, event_id, occurrence_date)
values ('c2230780-0000-4000-8000-000000000020', 'c2230780-0000-4000-8000-000000000031', '2026-08-10');
insert into public.task_calendar_events (task_id, event_id)
values ('c2230780-0000-4000-8000-000000000042', 'c2230780-0000-4000-8000-000000000031');

-- 28 checks: rights on the whole table and on any single column.
select ok(not has_table_privilege(role, 'public.' || relation, privilege)
    and not case when privilege in ('INSERT', 'UPDATE', 'REFERENCES')
      then has_any_column_privilege(role, 'public.' || relation, privilege) else false end,
  format('%s has no %s right on %s', role, privilege, relation))
from unnest(array['anon', 'authenticated']) as role,
  unnest(array['habit_calendar_events', 'task_calendar_events']) as relation,
  unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) as privilege;
select ok(has_table_privilege(role, 'public.' || relation, 'SELECT'),
  format('%s keeps the right to read %s', role, relation))
from unnest(array['anon', 'authenticated']) as role,
  unnest(array['habit_calendar_events', 'task_calendar_events']) as relation;

-- Every way to write, as a member of the workspace. The refusal has to name the
-- link table itself, not a table behind its row rules.
create temp table attempts (relation text, way text, statement text) on commit drop;
insert into attempts values
  ('habit_calendar_events', 'add', $$insert into public.habit_calendar_events (habit_id, event_id, occurrence_date)
    values ('c2230780-0000-4000-8000-000000000020', 'c2230780-0000-4000-8000-000000000032', '2026-08-11')$$),
  ('habit_calendar_events', 'add or change', $$insert into public.habit_calendar_events (habit_id, event_id, occurrence_date)
    values ('c2230780-0000-4000-8000-000000000020', 'c2230780-0000-4000-8000-000000000031', '2026-08-10')
    on conflict (habit_id, event_id) do update set completed = true$$),
  ('habit_calendar_events', 'change', 'update public.habit_calendar_events set completed = true'),
  ('habit_calendar_events', 'remove', 'delete from public.habit_calendar_events'),
  ('habit_calendar_events', 'empty', 'truncate public.habit_calendar_events'),
  ('task_calendar_events', 'add', $$insert into public.task_calendar_events (task_id, event_id)
    values ('c2230780-0000-4000-8000-000000000042', 'c2230780-0000-4000-8000-000000000032')$$),
  ('task_calendar_events', 'add or change', $$insert into public.task_calendar_events (task_id, event_id)
    values ('c2230780-0000-4000-8000-000000000042', 'c2230780-0000-4000-8000-000000000031')
    on conflict (task_id, event_id) do update set completed = true$$),
  ('task_calendar_events', 'change', 'update public.task_calendar_events set completed = true'),
  ('task_calendar_events', 'remove', 'delete from public.task_calendar_events'),
  ('task_calendar_events', 'empty', 'truncate public.task_calendar_events');
grant select on attempts to authenticated, service_role;

set local request.jwt.claims =
  '{"sub":"c2230780-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select throws_ok(statement, '42501', 'permission denied for table ' || relation,
  format('a member cannot %s: %s', way, relation))
from attempts;
reset role;

-- The server does all of it, in this order.
set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;
select lives_ok(statement, format('the server can %s: %s', way, relation))
from attempts where way in ('add', 'add or change', 'change')
order by relation, array_position(array['add', 'add or change', 'change'], way);
select is((select count(*) from public.habit_calendar_events
  where habit_id = 'c2230780-0000-4000-8000-000000000020' and completed), 2::bigint,
  'the server reads habit links');
select is((select count(*) from public.task_calendar_events
  where task_id = 'c2230780-0000-4000-8000-000000000042' and completed), 2::bigint,
  'the server reads task links');
select lives_ok($$delete from public.habit_calendar_events
  where habit_id = 'c2230780-0000-4000-8000-000000000020'$$, 'the server removes habit links');
select lives_ok($$delete from public.task_calendar_events
  where task_id = 'c2230780-0000-4000-8000-000000000042'$$, 'the server removes task links');
select is((select count(*) from public.habit_calendar_events
    where habit_id = 'c2230780-0000-4000-8000-000000000020')
  + (select count(*) from public.task_calendar_events
    where task_id = 'c2230780-0000-4000-8000-000000000042'), 0::bigint, 'no link is left');
reset role;

-- Nothing granted to everybody.
select is((select count(*) from pg_catalog.pg_class as c,
    aclexplode(c.relacl) as acl
  where c.oid in ('public.habit_calendar_events'::regclass, 'public.task_calendar_events'::regclass)
    and acl.grantee = 0), 0::bigint, 'public holds no right on the link tables');
select is((select count(*) from pg_catalog.pg_class as c
  where c.oid in ('public.habit_calendar_events'::regclass, 'public.task_calendar_events'::regclass)
    and c.relrowsecurity), 2::bigint, 'row security is on');
select is((select count(*) from pg_catalog.pg_attribute as a,
    aclexplode(a.attacl) as acl
  where a.attrelid in ('public.habit_calendar_events'::regclass, 'public.task_calendar_events'::regclass)
    and acl.grantee in (0, 'anon'::regrole, 'authenticated'::regrole)
    and acl.privilege_type <> 'SELECT'), 0::bigint, 'no client role holds a write right on a column');

select * from finish();
rollback;
