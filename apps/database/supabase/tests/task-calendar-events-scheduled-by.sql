-- Who scheduled a task's calendar event. A signed-in session can store only
-- itself. The service role may name a person or leave the owner unknown.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

select col_is_null(
  'public', 'task_calendar_events', 'scheduled_by',
  'the owner of a link may be unknown'
);
select is(
  (
    select format('%s %s %s', confrelid::regclass, confupdtype, confdeltype)
    from pg_constraint
    where conname = 'task_calendar_events_scheduled_by_fkey'
      and conrelid = 'public.task_calendar_events'::regclass
  ),
  'users c n',
  'the owner follows a changed user id and is cleared with the user'
);
select has_index(
  'public', 'task_calendar_events', 'idx_task_calendar_events_scheduled_by',
  'links can be found by owner'
);
select has_trigger(
  'public', 'task_calendar_events', 'task_calendar_events_assign_scheduled_by',
  'the owner trigger is in place'
);
select ok(
  (
    select not prosecdef
      and proconfig @> array['search_path=pg_catalog, pg_temp']
    from pg_proc
    where oid = 'private.task_calendar_events_assign_scheduled_by()'::regprocedure
  ),
  'the trigger function runs as the caller with a fixed search path'
);
select ok(
  not exists (
    select 1
    from unnest(array['anon', 'authenticated', 'service_role']) as role_name
    where has_function_privilege(
      role_name,
      'private.task_calendar_events_assign_scheduled_by()',
      'execute'
    )
  ),
  'no API role can call the trigger function'
);

insert into auth.users (id, aud, role, email, created_at, updated_at)
values
  ('d2230601-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'task-link-one@example.com', now(), now()),
  ('d2230601-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'task-link-two@example.com', now(), now());
insert into public.users (id, display_name)
values
  ('d2230601-0000-4000-8000-000000000001', 'Task Link One'),
  ('d2230601-0000-4000-8000-000000000002', 'Task Link Two')
on conflict (id) do nothing;
insert into public.workspaces (id, name, personal, creator_id)
values (
  'd2230601-0000-4000-8000-000000000010', 'Task Links', false,
  'd2230601-0000-4000-8000-000000000001'
);
insert into public.workspace_boards (id, ws_id, name, creator_id)
values (
  'd2230601-0000-4000-8000-000000000020',
  'd2230601-0000-4000-8000-000000000010', 'Board',
  'd2230601-0000-4000-8000-000000000001'
);
insert into public.task_lists (id, name, board_id, creator_id)
values (
  'd2230601-0000-4000-8000-000000000030', 'List',
  'd2230601-0000-4000-8000-000000000020',
  'd2230601-0000-4000-8000-000000000001'
);
insert into public.tasks (id, name, list_id, creator_id)
values
  ('d2230601-0000-4000-8000-000000000041', 'Shared task', 'd2230601-0000-4000-8000-000000000030', 'd2230601-0000-4000-8000-000000000001'),
  ('d2230601-0000-4000-8000-000000000042', 'Other task', 'd2230601-0000-4000-8000-000000000030', 'd2230601-0000-4000-8000-000000000001');
insert into public.workspace_calendar_events (id, ws_id, title, start_at, end_at)
select
  ('d2230601-0000-4000-8000-00000000005' || n)::uuid,
  'd2230601-0000-4000-8000-000000000010',
  'Event ' || n,
  now() + make_interval(days => n),
  now() + make_interval(days => n, hours => 1)
from generate_series(1, 6) as n;

-- The table's own access rules are not what this file tests. Open the table
-- inside this rolled-back transaction, so only the trigger can refuse a write.
alter table public.task_calendar_events disable row level security;
grant select, insert, update on public.task_calendar_events
  to anon, authenticated, service_role;

-- The service role: an app version that does not know the column, and one that does.
set local role service_role;
insert into public.task_calendar_events (task_id, event_id, scheduled_minutes)
values ('d2230601-0000-4000-8000-000000000041', 'd2230601-0000-4000-8000-000000000051', 60);
insert into public.task_calendar_events (task_id, event_id, scheduled_minutes, scheduled_by)
values
  ('d2230601-0000-4000-8000-000000000041', 'd2230601-0000-4000-8000-000000000052', 60, 'd2230601-0000-4000-8000-000000000001'),
  ('d2230601-0000-4000-8000-000000000041', 'd2230601-0000-4000-8000-000000000053', 60, 'd2230601-0000-4000-8000-000000000002');
select throws_ok(
  $$insert into public.task_calendar_events (task_id, event_id, scheduled_by)
    values ('d2230601-0000-4000-8000-000000000042', 'd2230601-0000-4000-8000-000000000051', 'd2230601-0000-4000-8000-0000000000ff')$$,
  '23503',
  null,
  'an owner must be an existing user'
);
reset role;
select is(
  (select scheduled_by from public.task_calendar_events where event_id = 'd2230601-0000-4000-8000-000000000051'),
  null::uuid,
  'a service-role insert without the column leaves the owner unknown'
);
select is(
  (select scheduled_by from public.task_calendar_events where event_id = 'd2230601-0000-4000-8000-000000000052'),
  'd2230601-0000-4000-8000-000000000001'::uuid,
  'a service-role insert may name the owner'
);

-- A signed-in session.
select set_config('request.jwt.claims', '{"sub":"d2230601-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', 'd2230601-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is(
  auth.uid(),
  'd2230601-0000-4000-8000-000000000001'::uuid,
  'the session belongs to the first person'
);
select lives_ok(
  $$insert into public.task_calendar_events (task_id, event_id, scheduled_minutes)
    values ('d2230601-0000-4000-8000-000000000041', 'd2230601-0000-4000-8000-000000000054', 60)$$,
  'a signed-in insert without the column still works'
);
select lives_ok(
  $$insert into public.task_calendar_events (task_id, event_id, scheduled_minutes, scheduled_by)
    values ('d2230601-0000-4000-8000-000000000041', 'd2230601-0000-4000-8000-000000000055', 60, 'd2230601-0000-4000-8000-000000000002')$$,
  'a signed-in insert that names another person does not fail'
);
select throws_ok(
  $$update public.task_calendar_events set scheduled_by = 'd2230601-0000-4000-8000-000000000001'
    where event_id = 'd2230601-0000-4000-8000-000000000053'$$,
  '42501',
  'The owner, task and event of a link cannot be changed',
  'a signed-in session cannot take over a link'
);
select throws_ok(
  $$update public.task_calendar_events set scheduled_by = 'd2230601-0000-4000-8000-000000000001'
    where event_id = 'd2230601-0000-4000-8000-000000000051'$$,
  '42501',
  'The owner, task and event of a link cannot be changed',
  'a signed-in session cannot claim a link with an unknown owner'
);
select throws_ok(
  $$update public.task_calendar_events set scheduled_by = null
    where event_id = 'd2230601-0000-4000-8000-000000000054'$$,
  '42501',
  'The owner, task and event of a link cannot be changed',
  'a signed-in session cannot clear an owner'
);
select throws_ok(
  $$update public.task_calendar_events set event_id = 'd2230601-0000-4000-8000-000000000056'
    where event_id = 'd2230601-0000-4000-8000-000000000053'$$,
  '42501',
  'The owner, task and event of a link cannot be changed',
  'a signed-in session cannot point a link at another event'
);
select throws_ok(
  $$update public.task_calendar_events set task_id = 'd2230601-0000-4000-8000-000000000042'
    where event_id = 'd2230601-0000-4000-8000-000000000053'$$,
  '42501',
  'The owner, task and event of a link cannot be changed',
  'a signed-in session cannot point a link at another task'
);
select lives_ok(
  $$update public.task_calendar_events set scheduled_minutes = 30, completed = true
    where event_id = 'd2230601-0000-4000-8000-000000000054'$$,
  'the other fields of a link stay editable'
);
reset role;
select is(
  (select scheduled_by from public.task_calendar_events where event_id = 'd2230601-0000-4000-8000-000000000054'),
  'd2230601-0000-4000-8000-000000000001'::uuid,
  'a signed-in insert stores its own user'
);
select is(
  (select scheduled_by from public.task_calendar_events where event_id = 'd2230601-0000-4000-8000-000000000055'),
  'd2230601-0000-4000-8000-000000000001'::uuid,
  'a signed-in insert cannot store another person'
);

-- A session without a user.
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
set local role anon;
insert into public.task_calendar_events (task_id, event_id, scheduled_by)
values ('d2230601-0000-4000-8000-000000000041', 'd2230601-0000-4000-8000-000000000056', 'd2230601-0000-4000-8000-000000000002');
reset role;
select is(
  (select scheduled_by from public.task_calendar_events where event_id = 'd2230601-0000-4000-8000-000000000056'),
  null::uuid,
  'a session without a user cannot name an owner'
);

-- Signup creates a personal workspace, which blocks deleting the user.
-- Remove it first, with its guard disabled inside this transaction.
alter table public.workspaces
  disable trigger trg_prevent_personal_workspace_deletion;
delete from public.workspace_members
where user_id = 'd2230601-0000-4000-8000-000000000002';
delete from public.workspaces
where personal and creator_id = 'd2230601-0000-4000-8000-000000000002';
delete from public.users where id = 'd2230601-0000-4000-8000-000000000002';

select is(
  (select count(*) from public.task_calendar_events where event_id = 'd2230601-0000-4000-8000-000000000053' and scheduled_by is null),
  1::bigint,
  'deleting a user keeps the link and clears its owner'
);
select is(
  (select scheduled_by from public.task_calendar_events where event_id = 'd2230601-0000-4000-8000-000000000052'),
  'd2230601-0000-4000-8000-000000000001'::uuid,
  'deleting a user leaves other owners in place'
);
select is(
  (select count(*) from public.workspace_calendar_events where ws_id = 'd2230601-0000-4000-8000-000000000010'),
  6::bigint,
  'deleting a user removes no event'
);

select * from finish();
rollback;
