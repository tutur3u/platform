-- Row locking (FOR NO KEY UPDATE) and the ordered board advisory locks need
-- two concurrent sessions, which a single pgTAP transaction cannot open; a
-- two-session probe outside this suite covers them.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(32);

-- One signature per RPC name keeps PostgREST named-argument resolution unambiguous.
select is(
  (select count(*)::int from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in (
        'update_task_with_relations',
        'update_task_with_relations_legacy_20260321',
        'update_task_fields_with_actor'
      )),
  3,
  'each task update RPC has exactly one signature'
);

select is(
  (select array_agg(p.oid::regprocedure::text order by p.proname)
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'update_task_with_relations',
        'update_task_with_relations_legacy_20260321',
        'update_task_fields_with_actor'
      )),
  array[
    'update_task_fields_with_actor(uuid,jsonb,uuid,boolean)',
    'update_task_with_relations(uuid,jsonb,uuid[],boolean,uuid[],boolean,uuid[],boolean,uuid,boolean)',
    'update_task_with_relations_legacy_20260321(uuid,jsonb,uuid[],boolean,uuid[],boolean,uuid[],boolean,uuid,boolean)'
  ],
  'the task update RPCs take a trailing p_require_active argument'
);

select is(
  (select count(*)::int from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'update_task_with_relations',
        'update_task_with_relations_legacy_20260321',
        'update_task_fields_with_actor'
      )
      and not p.prosecdef
      and pg_get_function_arguments(p.oid) like '%p_require_active boolean DEFAULT false'),
  3,
  'the task update RPCs stay security invoker and default p_require_active to false'
);

select is(
  (select count(*)::int from pg_proc p
    cross join lateral aclexplode(p.proacl) acl
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'update_task_with_relations',
        'update_task_with_relations_legacy_20260321',
        'update_task_fields_with_actor'
      )
      and acl.privilege_type = 'EXECUTE'
      and (acl.grantee = 0 or acl.grantee = 'anon'::regrole)),
  0,
  'PUBLIC and anon cannot execute the task update RPCs'
);

select is(
  (select array_agg(distinct acl.grantee::regrole::text order by acl.grantee::regrole::text)
    from pg_proc p
    cross join lateral aclexplode(p.proacl) acl
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'update_task_with_relations',
        'update_task_with_relations_legacy_20260321',
        'update_task_fields_with_actor'
      )
      and acl.privilege_type = 'EXECUTE'
      and acl.grantee <> p.proowner),
  array['authenticated', 'service_role'],
  'only authenticated and service_role hold EXECUTE on the task update RPCs'
);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000a7101', 'require-active-owner@example.test'),
  ('00000000-0000-4000-8000-0000000a7102', 'require-active-actor@example.test');

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';

insert into public.workspaces (id, name, creator_id, personal)
values (
  '00000000-0000-4000-8000-0000000a7110', 'Require Active',
  '00000000-0000-4000-8000-0000000a7101', false
);

insert into public.workspace_boards (id, ws_id, name, creator_id) values
  ('00000000-0000-4000-8000-0000000a7120', '00000000-0000-4000-8000-0000000a7110',
   'Source Board', '00000000-0000-4000-8000-0000000a7101'),
  ('00000000-0000-4000-8000-0000000a7121', '00000000-0000-4000-8000-0000000a7110',
   'Target Board', '00000000-0000-4000-8000-0000000a7101');

create temporary table require_active_lists on commit drop as
select distinct on (board_id) board_id, id as list_id
from public.task_lists
where board_id in (
  '00000000-0000-4000-8000-0000000a7120',
  '00000000-0000-4000-8000-0000000a7121'
)
order by board_id, created_at, id;

-- Separate inserts assign display numbers in a known order: the active and
-- trashed tasks take 1 and 2 on the source board, the resident takes 1 on the
-- target board.
insert into public.tasks (id, name, list_id, creator_id)
select '00000000-0000-4000-8000-0000000a7130', 'Active Task', list_id,
       '00000000-0000-4000-8000-0000000a7101'
from require_active_lists where board_id = '00000000-0000-4000-8000-0000000a7120';

insert into public.tasks (id, name, list_id, creator_id)
select '00000000-0000-4000-8000-0000000a7131', 'Trashed Task', list_id,
       '00000000-0000-4000-8000-0000000a7101'
from require_active_lists where board_id = '00000000-0000-4000-8000-0000000a7120';

insert into public.tasks (id, name, list_id, creator_id)
select '00000000-0000-4000-8000-0000000a7132', 'Target Resident', list_id,
       '00000000-0000-4000-8000-0000000a7101'
from require_active_lists where board_id = '00000000-0000-4000-8000-0000000a7121';

update public.tasks
set deleted_at = '2026-11-01T00:00:00Z'
where id = '00000000-0000-4000-8000-0000000a7131';

select is(
  (select display_number from public.tasks where id = '00000000-0000-4000-8000-0000000a7130'),
  (select display_number from public.tasks where id = '00000000-0000-4000-8000-0000000a7132'),
  'the moving task starts with the same display number as a live task on the target board'
);

-- p_require_active = true skips a trashed task.
select is(
  (select count(*)::int from public.update_task_fields_with_actor(
    '00000000-0000-4000-8000-0000000a7131',
    jsonb_build_object('list_id', (select list_id from require_active_lists
      where board_id = '00000000-0000-4000-8000-0000000a7121')),
    '00000000-0000-4000-8000-0000000a7102',
    true
  )),
  0,
  'require_active returns no row for a trashed task'
);

select ok(
  (select list_id = (select list_id from require_active_lists
      where board_id = '00000000-0000-4000-8000-0000000a7120')
     and board_id = '00000000-0000-4000-8000-0000000a7120'
     and deleted_at = '2026-11-01T00:00:00Z'
   from public.tasks where id = '00000000-0000-4000-8000-0000000a7131'),
  'require_active leaves a trashed task unchanged'
);

select is(
  (select count(*)::int from public.task_history
   where task_id = '00000000-0000-4000-8000-0000000a7131'
     and field_name is not null),
  0,
  'require_active records no field history for a skipped trashed task'
);

select is(
  (select count(*)::int from public.update_task_with_relations(
    '00000000-0000-4000-8000-0000000a7131', '{"name":"Wrapper refused"}',
    p_require_active := true
  )),
  0,
  'the relations wrapper also skips a trashed task when require_active is set'
);

-- The default keeps editing trashed tasks available.
select is(
  (select name from public.update_task_fields_with_actor(
    '00000000-0000-4000-8000-0000000a7131', '{"name":"Trashed edit"}',
    '00000000-0000-4000-8000-0000000a7102'
  )),
  'Trashed edit',
  'the default edits a trashed task'
);

select ok(
  (select deleted_at is null from public.update_task_fields_with_actor(
    '00000000-0000-4000-8000-0000000a7131', '{"deleted_at":null}',
    '00000000-0000-4000-8000-0000000a7102'
  )),
  'the default restores a trashed task'
);

-- p_require_active = true moves an active task across boards.
select is(
  (select list_id from public.update_task_fields_with_actor(
    '00000000-0000-4000-8000-0000000a7130',
    jsonb_build_object('list_id', (select list_id from require_active_lists
      where board_id = '00000000-0000-4000-8000-0000000a7121')),
    '00000000-0000-4000-8000-0000000a7102',
    true
  )),
  (select list_id from require_active_lists
    where board_id = '00000000-0000-4000-8000-0000000a7121'),
  'require_active moves an active task across boards without a display-number conflict'
);

select is(
  (select board_id from public.tasks where id = '00000000-0000-4000-8000-0000000a7130'),
  '00000000-0000-4000-8000-0000000a7121'::uuid,
  'the moved task follows its list to the target board'
);

select isnt(
  (select display_number from public.tasks where id = '00000000-0000-4000-8000-0000000a7130'),
  (select display_number from public.tasks where id = '00000000-0000-4000-8000-0000000a7132'),
  'the moved task takes a new display number on the target board'
);

select is(
  (select display_number from public.tasks where id = '00000000-0000-4000-8000-0000000a7130'),
  (select next_task_number - 1 from public.workspace_boards
    where id = '00000000-0000-4000-8000-0000000a7121'),
  'the moved task takes the target board''s next display number'
);

select is(
  (select display_number from public.tasks where id = '00000000-0000-4000-8000-0000000a7130'),
  2,
  'the moved task follows the target board''s resident as number 2'
);

select is(
  (select count(*)::int from public.task_history
   where task_id = '00000000-0000-4000-8000-0000000a7130'
     and field_name = 'list_id'),
  1,
  'the move records one list history row'
);

select is(
  (select changed_by from public.task_history
   where task_id = '00000000-0000-4000-8000-0000000a7130'
     and field_name = 'list_id'),
  '00000000-0000-4000-8000-0000000a7102'::uuid,
  'the move history records the explicit actor'
);

-- A same-board update keeps the display number the resident was created with.
select is(
  (select display_number from public.update_task_fields_with_actor(
    '00000000-0000-4000-8000-0000000a7132', '{"name":"Resident renamed"}',
    '00000000-0000-4000-8000-0000000a7102',
    true
  )),
  1,
  'a same-board update keeps its display number'
);

-- The trigger also renumbers direct table writes that change boards. The
-- restored task holds the source board's number that the moved task now
-- holds on the target board.
select is(
  (select array_agg(display_number order by id) from public.tasks
    where id in (
      '00000000-0000-4000-8000-0000000a7130',
      '00000000-0000-4000-8000-0000000a7131'
    )),
  array[2, 2],
  'the restored task keeps source number 2, which the moved task holds on the target board'
);

select lives_ok($$
  update public.tasks
  set list_id = (select list_id from require_active_lists
    where board_id = '00000000-0000-4000-8000-0000000a7121')
  where id = '00000000-0000-4000-8000-0000000a7131'
$$, 'a direct list change across boards does not collide with number 2');

select is(
  (select row(board_id, display_number)::text from public.tasks
    where id = '00000000-0000-4000-8000-0000000a7131'),
  row('00000000-0000-4000-8000-0000000a7121'::uuid, 3)::text,
  'the directly moved task takes the target board''s next number, 3'
);

-- Authenticated members hold no table privileges on public.tasks, so the
-- invoker RPCs refuse them before any row is read, whatever p_require_active is.
insert into public.workspace_members (ws_id, user_id, type)
values (
  '00000000-0000-4000-8000-0000000a7110', '00000000-0000-4000-8000-0000000a7101',
  'MEMBER'
)
on conflict (ws_id, user_id) do update set type = excluded.type;

update public.tasks
set deleted_at = '2026-11-02T00:00:00Z'
where id = '00000000-0000-4000-8000-0000000a7131';

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000a7101"}';

select throws_ok($$
  select * from public.update_task_fields_with_actor(
    '00000000-0000-4000-8000-0000000a7131', '{"name":"Member edit"}',
    p_require_active := true
  )
$$, '42501', 'permission denied for table tasks',
  'an authenticated member gets no trashed task through require_active');

select throws_ok($$
  select * from public.update_task_fields_with_actor(
    '00000000-0000-4000-8000-0000000a7130', '{"name":"Member edit"}',
    p_require_active := true
  )
$$, '42501', 'permission denied for table tasks',
  'an authenticated member cannot update an active task through the RPC');

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';

select is(
  (select array_agg(name order by id) from public.tasks
    where id in (
      '00000000-0000-4000-8000-0000000a7130',
      '00000000-0000-4000-8000-0000000a7131'
    )),
  array['Active Task', 'Trashed edit'],
  'refused member calls leave both tasks unchanged'
);

-- private.repair_task_board_counters(), which migration 20261201030000 runs
-- once, advances counters past every display number on the board, trashed
-- tasks included, and never lowers a counter or renumbers a task.
reset role;

insert into public.workspace_boards (id, ws_id, name, creator_id) values
  ('00000000-0000-4000-8000-0000000a7150', '00000000-0000-4000-8000-0000000a7110',
   'Stale Counter', '00000000-0000-4000-8000-0000000a7101'),
  ('00000000-0000-4000-8000-0000000a7151', '00000000-0000-4000-8000-0000000a7110',
   'High Counter', '00000000-0000-4000-8000-0000000a7101'),
  ('00000000-0000-4000-8000-0000000a7152', '00000000-0000-4000-8000-0000000a7110',
   'Trashed Number', '00000000-0000-4000-8000-0000000a7101');

-- Stale: a live number 7 planted above the counter, as a cross-board move
-- without renumbering left it.
insert into public.tasks (id, name, list_id, creator_id)
select '00000000-0000-4000-8000-0000000a7160', 'Stale first', id,
       '00000000-0000-4000-8000-0000000a7101'
from public.task_lists where board_id = '00000000-0000-4000-8000-0000000a7150'
order by created_at, id limit 1;

insert into public.tasks (id, name, list_id, creator_id, display_number)
select '00000000-0000-4000-8000-0000000a7161', 'Stale planted', id,
       '00000000-0000-4000-8000-0000000a7101', 7
from public.task_lists where board_id = '00000000-0000-4000-8000-0000000a7150'
order by created_at, id limit 1;

-- High: the counter is already ahead of every number.
insert into public.tasks (id, name, list_id, creator_id)
select '00000000-0000-4000-8000-0000000a7162', 'High first', id,
       '00000000-0000-4000-8000-0000000a7101'
from public.task_lists where board_id = '00000000-0000-4000-8000-0000000a7151'
order by created_at, id limit 1;

update public.workspace_boards set next_task_number = 10
where id = '00000000-0000-4000-8000-0000000a7151';

-- Trashed: only a trashed task holds number 9, above the counter.
insert into public.tasks (id, name, list_id, creator_id, display_number, deleted_at)
select '00000000-0000-4000-8000-0000000a7163', 'Trashed nine', id,
       '00000000-0000-4000-8000-0000000a7101', 9, '2026-11-03T00:00:00Z'
from public.task_lists where board_id = '00000000-0000-4000-8000-0000000a7152'
order by created_at, id limit 1;

select ok(
  private.repair_task_board_counters() >= 2,
  'the repair reports the boards it advanced'
);

select is(
  (select array_agg(next_task_number order by id) from public.workspace_boards
    where id in (
      '00000000-0000-4000-8000-0000000a7150',
      '00000000-0000-4000-8000-0000000a7151',
      '00000000-0000-4000-8000-0000000a7152'
    )),
  array[8, 10, 10],
  'the repair raises stale counters past live and trashed numbers and keeps a higher counter'
);

select is(
  (select array_agg(display_number order by id) from public.tasks
    where id in (
      '00000000-0000-4000-8000-0000000a7160',
      '00000000-0000-4000-8000-0000000a7161',
      '00000000-0000-4000-8000-0000000a7162',
      '00000000-0000-4000-8000-0000000a7163'
    )),
  array[1, 7, 1, 9],
  'the repair leaves task numbers untouched'
);

select is(
  private.repair_task_board_counters(),
  0,
  'a second repair changes nothing'
);

insert into public.tasks (id, name, list_id, creator_id)
select '00000000-0000-4000-8000-0000000a7164', 'After repair', id,
       '00000000-0000-4000-8000-0000000a7101'
from public.task_lists where board_id = '00000000-0000-4000-8000-0000000a7152'
order by created_at, id limit 1;

select lives_ok($$
  update public.tasks set deleted_at = null
  where id = '00000000-0000-4000-8000-0000000a7163'
$$, 'restoring the trashed task after a new task is created does not collide');

select is(
  (select array_agg(display_number order by id) from public.tasks
    where id in (
      '00000000-0000-4000-8000-0000000a7163',
      '00000000-0000-4000-8000-0000000a7164'
    )),
  array[9, 10],
  'the new task takes number 10 and the restored task keeps 9'
);

select * from finish();
rollback;
