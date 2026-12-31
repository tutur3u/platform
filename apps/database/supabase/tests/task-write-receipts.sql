begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(211);

insert into auth.users (id, aud, role, email, created_at, updated_at)
values
  ('00000000-0000-4000-8000-00000000e901', 'authenticated', 'authenticated', 'receipt-member@example.com', now(), now()),
  ('00000000-0000-4000-8000-00000000e902', 'authenticated', 'authenticated', 'receipt-outsider@example.com', now(), now()),
  ('00000000-0000-4000-8000-00000000e903', 'authenticated', 'authenticated', 'receipt-owner@example.com', now(), now())
on conflict (id) do nothing;
insert into public.users (id, display_name)
values
  ('00000000-0000-4000-8000-00000000e901', 'Receipt Member'),
  ('00000000-0000-4000-8000-00000000e902', 'Receipt Outsider'),
  ('00000000-0000-4000-8000-00000000e903', 'Receipt Owner')
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id, personal)
values
  ('00000000-0000-4000-8000-00000000e101', 'Receipt Workspace', '00000000-0000-4000-8000-00000000e903', false),
  ('00000000-0000-4000-8000-00000000e102', 'Other Workspace', '00000000-0000-4000-8000-00000000e903', false)
on conflict (id) do nothing;
insert into public.workspace_members (ws_id, user_id, type)
values
  ('00000000-0000-4000-8000-00000000e101', '00000000-0000-4000-8000-00000000e901', 'MEMBER'),
  ('00000000-0000-4000-8000-00000000e102', '00000000-0000-4000-8000-00000000e901', 'MEMBER')
on conflict (ws_id, user_id) do update set type = excluded.type;
-- Whoever makes a workspace may have become a member by itself.
delete from public.workspace_members
where ws_id = '00000000-0000-4000-8000-00000000e101' and user_id = '00000000-0000-4000-8000-00000000e903';
delete from public.workspace_default_permissions
where ws_id in (
  '00000000-0000-4000-8000-00000000e101',
  '00000000-0000-4000-8000-00000000e102'
);
insert into public.workspace_default_permissions (ws_id, permission, enabled, member_type)
values
  ('00000000-0000-4000-8000-00000000e101', 'manage_projects', true, 'MEMBER'),
  ('00000000-0000-4000-8000-00000000e102', 'manage_projects', true, 'MEMBER');
insert into public.workspace_boards (id, ws_id, name, creator_id, estimation_type, extended_estimation, allow_zero_estimates)
values
  ('00000000-0000-4000-8000-00000000e201', '00000000-0000-4000-8000-00000000e101', 'Board', '00000000-0000-4000-8000-00000000e903', 'linear', false, false),
  ('00000000-0000-4000-8000-00000000e202', '00000000-0000-4000-8000-00000000e102', 'Other board', '00000000-0000-4000-8000-00000000e903', null, false, true);
-- A new board gets lists of its own, and two of one board can't share a name.
delete from public.task_lists
where board_id in (
  '00000000-0000-4000-8000-00000000e201',
  '00000000-0000-4000-8000-00000000e202'
);
insert into public.task_lists (id, name, board_id, creator_id)
values
  ('00000000-0000-4000-8000-00000000e301', 'List', '00000000-0000-4000-8000-00000000e201', '00000000-0000-4000-8000-00000000e903'),
  ('00000000-0000-4000-8000-00000000e302', 'Other list', '00000000-0000-4000-8000-00000000e202', '00000000-0000-4000-8000-00000000e903');
insert into public.task_lists (id, name, board_id, creator_id, status, archived)
values
  ('00000000-0000-4000-8000-00000000e303', 'Done', '00000000-0000-4000-8000-00000000e201', '00000000-0000-4000-8000-00000000e903', 'done', false),
  ('00000000-0000-4000-8000-00000000e304', 'Review', '00000000-0000-4000-8000-00000000e201', '00000000-0000-4000-8000-00000000e903', 'review', false),
  ('00000000-0000-4000-8000-00000000e305', 'Old', '00000000-0000-4000-8000-00000000e201', '00000000-0000-4000-8000-00000000e903', 'active', true);
insert into public.tasks (id, name, list_id, creator_id, start_date)
values
  ('00000000-0000-4000-8000-00000000e405', 'End only', '00000000-0000-4000-8000-00000000e301', '00000000-0000-4000-8000-00000000e903', '2026-12-24T10:00:00.123456Z');
insert into public.tasks (id, name, list_id, creator_id, end_date, priority)
values
  ('00000000-0000-4000-8000-00000000e401', 'Plan', '00000000-0000-4000-8000-00000000e301', '00000000-0000-4000-8000-00000000e903', '2026-12-25T10:00:00.123456Z', null),
  ('00000000-0000-4000-8000-00000000e404', 'Start only', '00000000-0000-4000-8000-00000000e301', '00000000-0000-4000-8000-00000000e903', '2026-12-25T10:00:00.123456Z', null),
  ('00000000-0000-4000-8000-00000000e402', 'In the trash', '00000000-0000-4000-8000-00000000e301', '00000000-0000-4000-8000-00000000e903', null, null),
  ('00000000-0000-4000-8000-00000000e403', 'Elsewhere', '00000000-0000-4000-8000-00000000e302', '00000000-0000-4000-8000-00000000e903', null, null);
update public.tasks set deleted_at = now()
where id = '00000000-0000-4000-8000-00000000e402';

-- One change of the member in the first workspace, as "outcome replayed".
create function pg_temp.send(
  p_change integer, p_group text, p_before jsonb, p_after jsonb,
  p_task text default 'e401', p_user text default 'e901', p_ws text default 'e101',
  p_state jsonb default null
) returns text language sql as $$
  select outcome || case when replayed then ' again' else '' end
  from public.save_task_change_once(
    ('00000000-0000-4000-8000-00000000' || p_ws)::uuid,
    ('00000000-0000-4000-8000-00000000' || p_user)::uuid,
    ('00000000-0000-4000-8000-00000000' || p_task)::uuid,
    ('00000000-0000-4000-9000-' || lpad(p_change::text, 12, '0'))::uuid,
    p_group, p_before, p_after, p_state
  );
$$;
create function pg_temp.title() returns text language sql as $$
  select name from public.tasks where id = '00000000-0000-4000-8000-00000000e401';
$$;
create function pg_temp.receipts() returns integer language sql as $$
  select count(*)::integer from private.task_write_receipts
  where ws_id::text like '00000000-0000-4000-8000-00000000e10%';
$$;
create function pg_temp.titles_in_history() returns integer language sql as $$
  select count(*)::integer from public.task_history
  where task_id = '00000000-0000-4000-8000-00000000e401'
    and field_name = 'name';
$$;

create function pg_temp.fields_in_history(p_task text) returns text language sql as $$
  select string_agg(distinct field_name, ',') from public.task_history
  where task_id = ('00000000-0000-4000-8000-00000000' || p_task)::uuid
    and change_type = 'field_updated';
$$;

-- A whole task as the app sends it, with what is different.
create function pg_temp.whole(p_other jsonb default '{}') returns jsonb
language sql as $$
  select '{"title":"Made offline","description":null,"list":"00000000-0000-4000-8000-00000000e301","priority":null,"start":null,"end":null,"estimate":null,"done":null}'::jsonb || p_other;
$$;
create function pg_temp.state_of(p_task text) returns text language sql as $$
  select concat_ws(
    ' ', right(list_id::text, 4), completed,
    case when completed_at is null then 'open' else 'completed' end,
    case when closed_at is null then 'open' else 'closed' end,
    case when deleted_at is null then 'here' else 'trash' end
  )
  from public.tasks
  where id = ('00000000-0000-4000-8000-00000000' || p_task)::uuid;
$$;

-- Who may reach it.
select ok(
  not has_function_privilege('anon', 'public.save_task_change_once(uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.save_task_change_once(uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.save_task_change_once(uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb)', 'execute'),
  'only the server role can save a change'
);
select ok(
  not has_table_privilege('anon', 'private.task_write_receipts', 'select')
  and not has_table_privilege('authenticated', 'private.task_write_receipts', 'select')
  and not has_table_privilege('service_role', 'private.task_write_receipts', 'delete'),
  'only the server role reads receipts, and only the clean-up deletes them'
);
select is(
  (select count(*)::integer
   from unnest(array['anon', 'authenticated']) as person,
     unnest(array['select', 'insert', 'update', 'delete', 'truncate']) as what
   where has_table_privilege(person, 'private.task_write_receipts', what)),
  0,
  'nobody else has any right on the table'
);
select ok(
  has_column_privilege('service_role', 'private.task_write_receipts', 'outcome', 'update')
  and not has_column_privilege('service_role', 'private.task_write_receipts', 'request_hash', 'update')
  and not has_column_privilege('service_role', 'private.task_write_receipts', 'created_at', 'update'),
  'the server role can change the outcome, but no hash and no date'
);
select is(
  (select count(*)::integer
   from unnest(array['anon', 'authenticated']) as person,
     unnest(array[
       'private.task_change_value(text,jsonb)',
       'private.prune_task_write_receipts(integer)',
       'private.lock_task_change_edit(uuid,uuid)',
       'private.task_recurrence_lock_member_edit(uuid,uuid)'
     ]) as what
   where has_function_privilege(person, what, 'execute')),
  0,
  'nobody else can call the functions behind it'
);
select ok(
  has_function_privilege('service_role', 'private.lock_task_change_edit(uuid,uuid)', 'execute')
  and not has_function_privilege('service_role', 'private.task_recurrence_lock_member_edit(uuid,uuid)', 'execute'),
  'the server role has its own way to the lock, and the one of main stays closed'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'private.task_write_receipts'::regclass),
  'row level security is on'
);

set local role service_role;

-- Saved once.
select is(pg_temp.send(1, 'title', '{"title":"Plan"}', '{"title":"Plan for June"}'), 'saved', 'a change is saved');
select is(pg_temp.title(), 'Plan for June', 'the task has the new title');
select is(pg_temp.titles_in_history(), 1, 'the history has one entry');
select is(
  (select changed_by from public.task_history
   where task_id = '00000000-0000-4000-8000-00000000e401' and field_name = 'name'),
  '00000000-0000-4000-8000-00000000e901'::uuid,
  'under the name of the person who made the change'
);
select is(pg_temp.send(1, 'title', '{"title":"Plan"}', '{"title":"Plan for June"}'), 'saved again', 'a repeat gets the stored outcome');
select is(pg_temp.send(1, 'title', '{"title":" Plan "}', '{"title":"Plan for June\u00a0"}'), 'saved again', 'spaces around a title make no other request');
select is(pg_temp.titles_in_history(), 1, 'a repeat writes nothing');
update public.tasks set name = 'Plan for July' where id = '00000000-0000-4000-8000-00000000e401';
select is(pg_temp.send(1, 'title', '{"title":"Plan"}', '{"title":"Plan for June"}'), 'saved again', 'a repeat after a later edit too');
select is(pg_temp.title(), 'Plan for July', 'and the later edit stays');

-- The same ID for something else.
select throws_ok($$select pg_temp.send(1, 'title', '{"title":"Plan"}', '{"title":"Other"}')$$, 'P0409', null, 'another value under the same ID is refused');
select throws_ok($$select pg_temp.send(1, 'title', '{"title":"Plan"}', '{"title":"Plan for June"}', 'e402')$$, 'P0409', null, 'another task under the same ID is refused');
select throws_ok($$select pg_temp.send(1, 'title', '{"title":"Plan"}', '{"title":"Plan for June"}', 'e401', 'e901', 'e102')$$, 'P0409', null, 'another workspace under the same ID is refused');

select throws_ok($$select pg_temp.send(1, 'title', '{"title":"Planned"}', '{"title":"Plan for June"}')$$, 'P0409', null, 'another earlier value under the same ID is refused');
select throws_ok($$select pg_temp.send(1, 'priority', '{"priority":null}', '{"priority":"high"}')$$, 'P0409', null, 'another field under the same ID is refused');

-- Conflicts are final.
select is(pg_temp.send(2, 'title', '{"title":"Plan"}', '{"title":"Mine"}'), 'conflict', 'another title in between is a conflict');
select is(pg_temp.title(), 'Plan for July', 'a conflict writes nothing');
update public.tasks set name = 'Plan' where id = '00000000-0000-4000-8000-00000000e401';
select is(pg_temp.send(2, 'title', '{"title":"Plan"}', '{"title":"Mine"}'), 'conflict again', 'a late copy of it is never saved');
select is(pg_temp.title(), 'Plan', 'not even when the value fits again');
select is(pg_temp.send(3, 'title', '{"title":"Older"}', '{"title":"Plan"}'), 'saved', 'the same value on both sides asks nobody');

-- Other fields.
select is(pg_temp.send(4, 'priority', '{"priority":null}', '{"priority":"high"}'), 'saved', 'priority from none');
select is(pg_temp.send(5, 'priority', '{"priority":"high"}', '{"priority":null}'), 'saved', 'and back to none');
select is(pg_temp.send(6, 'dates', '{"start":null,"end":"2026-12-25T17:00:00.123+07:00"}', '{"start":"2026-12-26T02:00:00Z","end":"2026-12-27T02:00:00Z"}'), 'saved', 'the same moment in another zone, and without microseconds, is no conflict');
select is(
  (select array[start_date, end_date] from public.tasks where id = '00000000-0000-4000-8000-00000000e401'),
  array['2026-12-26T02:00:00Z', '2026-12-27T02:00:00Z']::timestamptz[],
  'both dates are written'
);
select is(pg_temp.send(14, 'dates', '{"start":null,"end":"2026-12-25T10:00:00.123Z"}', '{"start":"2026-12-24T02:00:00Z","end":"2026-12-25T10:00:00.123Z"}', 'e404'), 'saved', 'only the start');
select is((select end_date from public.tasks where id = '00000000-0000-4000-8000-00000000e404'), '2026-12-25T10:00:00.123456Z'::timestamptz, 'the end keeps its microseconds');
select is(pg_temp.fields_in_history('e404'), 'start_date', 'and gets no line in the history');
select is(pg_temp.send(24, 'dates', '{"start":"2026-12-24T10:00:00.123Z","end":null}', '{"start":"2026-12-24T10:00:00.123Z","end":"2026-12-27T02:00:00Z"}', 'e405'), 'saved', 'only the end');
select is((select start_date from public.tasks where id = '00000000-0000-4000-8000-00000000e405'), '2026-12-24T10:00:00.123456Z'::timestamptz, 'the start keeps its microseconds');
select is(pg_temp.fields_in_history('e405'), 'end_date', 'and gets no line in the history either');
select is(pg_temp.send(7, 'dates', '{"start":null,"end":"2026-12-27T02:00:00Z"}', '{"start":null,"end":null}'), 'conflict', 'start and end are one group');
select is(pg_temp.send(8, 'estimate', '{"estimate":null}', '{"estimate":5}'), 'saved', 'an estimate the board allows');
select is(pg_temp.send(9, 'estimate', '{"estimate":5}', '{"estimate":8}'), 'not_valid', 'above the limit of the board');
select is(pg_temp.send(10, 'estimate', '{"estimate":5}', '{"estimate":0}'), 'not_valid', 'zero where the board does not allow it');
select is((select estimation_points::integer from public.tasks where id = '00000000-0000-4000-8000-00000000e401'), 5, 'the estimate stays');

reset role;
update public.workspace_boards set extended_estimation = true, allow_zero_estimates = true
where id = '00000000-0000-4000-8000-00000000e201';
update public.tasks set estimation_points = 3
where id = '00000000-0000-4000-8000-00000000e403';
set local role service_role;
select is(pg_temp.send(9, 'estimate', '{"estimate":5}', '{"estimate":8}'), 'not_valid again', 'not valid stays final after the board changed its rules');
select is(pg_temp.send(15, 'estimate', '{"estimate":5}', '{"estimate":8}'), 'saved', '8 on a longer scale');
select is(pg_temp.send(16, 'estimate', '{"estimate":8}', '{"estimate":0}'), 'saved', 'zero where the board allows it');
select is(pg_temp.send(17, 'estimate', '{"estimate":3}', '{"estimate":null}', 'e403', 'e901', 'e102'), 'not_valid', 'no change, not even clearing it, on a board without estimates');

-- A hard limit of the board that is full.
reset role;
insert into public.task_capacity_rules (id, board_id, name, limit_value, metric, enforcement)
values ('00000000-0000-4000-8000-00000000e501', '00000000-0000-4000-8000-00000000e201', 'At most two points', 2, 'estimation_points', 'hard');
set local role service_role;
select is(pg_temp.send(18, 'estimate', '{"estimate":0}', '{"estimate":3}'), 'not_valid', 'a full limit is an answer');
select is((select estimation_points::integer from public.tasks where id = '00000000-0000-4000-8000-00000000e401'), 0, 'nothing is written then');
reset role;
delete from public.task_capacity_rules where id = '00000000-0000-4000-8000-00000000e501';
set local role service_role;
select is(pg_temp.send(18, 'estimate', '{"estimate":0}', '{"estimate":3}'), 'not_valid again', 'a late copy is not saved once there is room');

-- Every other error of the write stays an error, also one with the same code.
reset role;
create function pg_temp.other_rule() returns trigger language plpgsql as $$
begin
  raise exception 'ANOTHER_RULE';
end;
$$;
-- It stays until the rollback and touches only this one title.
create trigger receipt_test_other_rule before update on public.tasks
  for each row when (new.name = 'Against another rule')
  execute function pg_temp.other_rule();
set local role service_role;
select throws_ok($$select pg_temp.send(25, 'title', '{"title":"Plan"}', '{"title":"Against another rule"}')$$, 'P0001', 'ANOTHER_RULE', 'another error of the write is no answer');
select is(
  (select count(*)::integer from private.task_write_receipts
   where change_id = '00000000-0000-4000-9000-000000000025'),
  0,
  'and leaves no receipt'
);

-- Gone, in five ways that look the same.
select is(pg_temp.send(11, 'title', '{"title":"In the trash"}', '{"title":"Mine"}', 'e402'), 'gone', 'a task in the trash');
select is(pg_temp.send(12, 'title', '{"title":"Elsewhere"}', '{"title":"Mine"}', 'e403'), 'gone', 'a task of another workspace, although the person is a member there');
select is(pg_temp.send(13, 'title', '{"title":"x"}', '{"title":"Mine"}', 'e4ff'), 'gone', 'a task that does not exist');
select is((select name from public.tasks where id = '00000000-0000-4000-8000-00000000e403'), 'Elsewhere', 'nothing is written elsewhere');
reset role;
update public.tasks set deleted_at = null where id = '00000000-0000-4000-8000-00000000e402';
update public.task_lists set deleted = true where id = '00000000-0000-4000-8000-00000000e301';
set local role service_role;
select is(pg_temp.send(11, 'title', '{"title":"In the trash"}', '{"title":"Mine"}', 'e402'), 'gone again', 'a late copy after the task came back');
select is((select name from public.tasks where id = '00000000-0000-4000-8000-00000000e402'), 'In the trash', 'is not saved');
select is(pg_temp.send(19, 'title', '{"title":"Plan"}', '{"title":"Mine"}'), 'gone', 'a task in a deleted list');
reset role;
update public.task_lists set deleted = false where id = '00000000-0000-4000-8000-00000000e301';
update public.workspace_boards set deleted_at = now() where id = '00000000-0000-4000-8000-00000000e201';
set local role service_role;
select is(pg_temp.send(22, 'title', '{"title":"Plan"}', '{"title":"Mine"}'), 'gone', 'a task on a board in the trash');
reset role;
update public.workspace_boards set deleted_at = null where id = '00000000-0000-4000-8000-00000000e201';
set local role service_role;

-- New tasks.
select is(pg_temp.send(101, 'new', null, pg_temp.whole('{"title":" Made offline ","description":" Text ","priority":"high","estimate":3}'), 'e4a1', p_state => '[1,2,255]'), 'saved', 'a new task is saved');
select is(
  (select concat_ws('|', name, description, description_yjs_state::text, priority, estimation_points, right(creator_id::text, 4), right(board_id::text, 4))
   from public.tasks where id = '00000000-0000-4000-8000-00000000e4a1'),
  'Made offline|Text|{1,2,255}|high|3|e901|e201',
  'with everything it was sent with, under the name of the person'
);
select is(pg_temp.state_of('e4a1'), 'e301 f open open here', 'and it is open');
select is((select count(*)::integer from public.task_history where task_id = '00000000-0000-4000-8000-00000000e4a1' and change_type = 'task_created'), 1, 'the history says once that it was made');
select is(pg_temp.send(101, 'new', null, pg_temp.whole('{"title":"Made offline","description":"Text","priority":"high","estimate":3}'), 'e4a1'), 'saved again', 'a repeat gets the stored outcome, whatever the editor makes of the text');
select throws_ok($$select pg_temp.send(101, 'new', null, pg_temp.whole('{"title":"Another"}'), 'e4a1')$$, 'P0409', null, 'another task under the same ID is refused');
select is(pg_temp.send(102, 'new', null, pg_temp.whole(), 'e4a1'), 'not_valid', 'an ID that is taken here');
select is(pg_temp.send(103, 'new', null, pg_temp.whole(), 'e403'), 'not_valid', 'an ID that is taken in another workspace gets the same answer');
select is((select name from public.tasks where id = '00000000-0000-4000-8000-00000000e403'), 'Elsewhere', 'and that task stays as it is');
select is(pg_temp.send(104, 'new', null, pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e302"}'), 'e4a2'), 'gone', 'a list of another workspace');
select is(pg_temp.send(105, 'new', null, pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e3ff"}'), 'e4a2'), 'gone', 'a list that does not exist looks the same');
select is((select count(*)::integer from public.tasks where id = '00000000-0000-4000-8000-00000000e4a2'), 0, 'neither makes a task');
select is(pg_temp.send(106, 'new', null, pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e303"}'), 'e4a3'), 'saved', 'a new task in a done list');
select is(pg_temp.state_of('e4a3'), 'e303 t completed open here', 'is done, as on the website');
select is(pg_temp.send(107, 'new', null, pg_temp.whole('{"done":"2126-12-24T10:00:00Z"}'), 'e4a4'), 'saved', 'a new task that was ticked by a clock that is ahead');
select ok((select right(list_id::text, 4) = 'e303' and completed and completed_at <= now() and closed_at is null from public.tasks where id = '00000000-0000-4000-8000-00000000e4a4'), 'is in the list for what is done, and was not done in the future');
select ok(
  (select made.sort_key < older.sort_key from public.tasks made, public.tasks older
   where made.id = '00000000-0000-4000-8000-00000000e4a4' and older.id = '00000000-0000-4000-8000-00000000e4a3'),
  'the newest one stands on top'
);

-- On top also when the first place is the last one above nothing, or below it.
reset role;
update public.tasks set sort_key = 1 where id = '00000000-0000-4000-8000-00000000e4a4';
set local role service_role;
select is(pg_temp.send(901, 'new', null, pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e303"}'), 'e4f1'), 'saved', 'a new task when the first one stands at 1');
select ok((select sort_key < 1 from public.tasks where id = '00000000-0000-4000-8000-00000000e4f1'), 'stands above it');
reset role;
update public.tasks set sort_key = -5 where id = '00000000-0000-4000-8000-00000000e4f1';
set local role service_role;
select is(pg_temp.send(902, 'new', null, pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e303"}'), 'e4f2'), 'saved', 'a new task when the first one stands below nothing');
select ok((select sort_key < -5 from public.tasks where id = '00000000-0000-4000-8000-00000000e4f2'), 'stands above that one too');

-- When it was ticked, for tasks that are older than this transaction.
reset role;
insert into public.tasks (id, name, list_id, creator_id, created_at)
values
  ('00000000-0000-4000-8000-00000000e4f3', 'Three days old', '00000000-0000-4000-8000-00000000e301', '00000000-0000-4000-8000-00000000e903', date_trunc('second', now()) - interval '3 days'),
  ('00000000-0000-4000-8000-00000000e4f4', 'As old', '00000000-0000-4000-8000-00000000e301', '00000000-0000-4000-8000-00000000e903', date_trunc('second', now()) - interval '3 days');
set local role service_role;
select is(pg_temp.send(903, 'done', '{"done":null}', jsonb_build_object('done', to_char((now() - interval '1 day') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')), 'e4f3'), 'saved', 'ticked a day ago without a connection');
select is((select completed_at from public.tasks where id = '00000000-0000-4000-8000-00000000e4f3'), date_trunc('second', now()) - interval '1 day', 'was done a day ago');
select is(pg_temp.send(904, 'done', '{"done":null}', jsonb_build_object('done', to_char((now() - interval '9 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')), 'e4f4'), 'saved', 'ticked by a clock that is far behind');
select is((select completed_at from public.tasks where id = '00000000-0000-4000-8000-00000000e4f4'), date_trunc('second', now()) - interval '3 days', 'was done when it was made, not before');

-- The description, with the state of the website's editor.
select is(pg_temp.send(110, 'description', '{"description":"Text"}', '{"description":"Longer text"}', 'e4a1', p_state => '[7]'), 'saved', 'a description');
select is((select description || description_yjs_state::text from public.tasks where id = '00000000-0000-4000-8000-00000000e4a1'), 'Longer text{7}', 'text and state are one');
select is(pg_temp.send(111, 'description', '{"description":"Text"}', '{"description":"Mine"}', 'e4a1', p_state => '[8]'), 'conflict', 'somebody else wrote first');
select throws_ok($$select pg_temp.send(113, 'description', '{"description":"Longer text"}', '{"description":"Mine"}', 'e4a1', p_state => '[256]')$$, '22023', null, 'a state that is none is refused');
select is(pg_temp.send(112, 'description', '{"description":"Longer text"}', '{"description":"  "}', 'e4a1'), 'saved', 'an empty description');
select ok((select description is null and description_yjs_state is null from public.tasks where id = '00000000-0000-4000-8000-00000000e4a1'), 'takes both away');

-- Done and open again.
select is(pg_temp.send(120, 'done', '{"done":null}', '{"done":"2020-01-01T00:00:00Z"}', 'e4a1'), 'saved', 'ticked');
select ok((select right(list_id::text, 4) = 'e303' and completed and completed_at = created_at and closed_at is null from public.tasks where id = '00000000-0000-4000-8000-00000000e4a1'), 'moves it to the list for what is done, as on the website, but not before it was made');
select is(pg_temp.send(121, 'done', '{"done":null}', '{"done":"2026-12-24T10:00:00Z"}', 'e4a1'), 'saved', 'ticked twice is ticked');
select is(pg_temp.send(122, 'done', '{"done":"2026-12-24T10:00:00Z"}', '{"done":null}', 'e4a1'), 'saved', 'open again');
select is(pg_temp.state_of('e4a1'), 'e301 f open open here', 'back where it was, and nothing of it is left');
reset role;
update public.task_lists set status = 'closed' where id = '00000000-0000-4000-8000-00000000e303';
set local role service_role;
select is(pg_temp.send(123, 'done', '{"done":null}', '{"done":"2026-12-24T10:00:00Z"}', 'e4a1'), 'saved', 'ticked on a board that has only a closed list');
select is(pg_temp.state_of('e4a1'), 'e303 f open closed here', 'goes there');
select is(pg_temp.send(124, 'done', '{"done":"2026-12-24T10:00:00Z"}', '{"done":null}', 'e4a1'), 'saved', 'and open again');
select is(pg_temp.state_of('e4a1'), 'e301 f open open here', 'comes back from there');
reset role;
update public.task_lists set status = 'done', archived = true where id = '00000000-0000-4000-8000-00000000e303';
set local role service_role;
select is(pg_temp.send(125, 'done', '{"done":null}', '{"done":"2026-12-24T10:00:00Z"}', 'e4a1'), 'not_valid', 'no list for what is done: never "saved" for a tick that is lost');
select is(pg_temp.send(108, 'new', null, pg_temp.whole('{"done":"2026-12-24T10:00:00Z"}'), 'e4a5'), 'saved', 'a new task is kept there');
select is(pg_temp.state_of('e4a5'), 'e301 f open open here', 'as an open one');
reset role;
update public.task_lists set archived = false where id = '00000000-0000-4000-8000-00000000e303';
set local role service_role;
select is(pg_temp.send(126, 'done', '{"done":null}', '{"done":"2026-12-24T10:00:00Z"}', 'e4a1'), 'saved', 'ticked once more');
reset role;
update public.task_lists set archived = true where id = '00000000-0000-4000-8000-00000000e301';
set local role service_role;
select is(pg_temp.send(127, 'done', '{"done":"2026-12-24T10:00:00Z"}', '{"done":null}', 'e4a1'), 'saved', 'open again, and its old list takes no more');
select is(pg_temp.state_of('e4a1'), 'e304 f open open here', 'goes to another list for open tasks');
reset role;
update public.task_lists set archived = false where id = '00000000-0000-4000-8000-00000000e301';
set local role service_role;
select is(pg_temp.send(128, 'list', '{"list":"00000000-0000-4000-8000-00000000e304"}', '{"list":"00000000-0000-4000-8000-00000000e301"}', 'e4a1'), 'saved', 'and can be moved back');

-- With several lists to choose from. The wrong ones stand first on the board.
reset role;
insert into public.workspace_boards (id, ws_id, name, creator_id)
values ('00000000-0000-4000-8000-00000000e203', '00000000-0000-4000-8000-00000000e101', 'Many lists', '00000000-0000-4000-8000-00000000e903');
delete from public.task_lists where board_id = '00000000-0000-4000-8000-00000000e203';
insert into public.task_lists (id, name, board_id, creator_id, status, position)
values
  ('00000000-0000-4000-8000-00000000e311', 'Papers', '00000000-0000-4000-8000-00000000e203', '00000000-0000-4000-8000-00000000e903', 'documents', 1),
  ('00000000-0000-4000-8000-00000000e312', 'Closed', '00000000-0000-4000-8000-00000000e203', '00000000-0000-4000-8000-00000000e903', 'closed', 2),
  ('00000000-0000-4000-8000-00000000e313', 'First', '00000000-0000-4000-8000-00000000e203', '00000000-0000-4000-8000-00000000e903', 'not_started', 3),
  ('00000000-0000-4000-8000-00000000e314', 'Second', '00000000-0000-4000-8000-00000000e203', '00000000-0000-4000-8000-00000000e903', 'active', 4),
  ('00000000-0000-4000-8000-00000000e315', 'Finished', '00000000-0000-4000-8000-00000000e203', '00000000-0000-4000-8000-00000000e903', 'done', 5);
set local role service_role;
select is(pg_temp.send(380, 'new', null, pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e314"}'), 'e4c1'), 'saved', 'a new task in the second open list');
select is(pg_temp.send(381, 'done', '{"done":null}', '{"done":"2026-12-24T10:00:00Z"}', 'e4c1'), 'saved', 'ticked where a closed list stands before the done one');
select is(pg_temp.state_of('e4c1'), 'e315 t completed open here', 'the list for what is done comes before a closed one');
select is(pg_temp.send(382, 'done', '{"done":"2026-12-24T10:00:00Z"}', '{"done":null}', 'e4c1'), 'saved', 'open again where another open list stands first');
select is(pg_temp.state_of('e4c1'), 'e314 f open open here', 'goes back to its own list, not to the first one');
select is(pg_temp.send(383, 'new', null, pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e315"}'), 'e4c2'), 'saved', 'a new task that was never open');
select is(pg_temp.send(384, 'done', '{"done":"2026-12-24T10:00:00Z"}', '{"done":null}', 'e4c2') || ' ' || pg_temp.state_of('e4c2'), 'saved e313 f open open here', 'goes to the first open list, and a list of documents is none');

-- Another list.
select is(pg_temp.send(130, 'list', '{"list":"00000000-0000-4000-8000-00000000e301"}', '{"list":"00000000-0000-4000-8000-00000000E303"}', 'e4a1'), 'saved', 'moved to a done list');
select is(pg_temp.state_of('e4a1'), 'e303 t completed open here', 'is done');
select is(pg_temp.send(131, 'list', '{"list":"00000000-0000-4000-8000-00000000e301"}', '{"list":"00000000-0000-4000-8000-00000000e304"}', 'e4a1'), 'conflict', 'somebody else moved it first');
select is(pg_temp.send(132, 'list', '{"list":"00000000-0000-4000-8000-00000000e303"}', '{"list":"00000000-0000-4000-8000-00000000e304"}', 'e4a1'), 'saved', 'and back to a list for review');
select is(pg_temp.state_of('e4a1'), 'e304 f open open here', 'is open again');
select is(pg_temp.send(133, 'list', '{"list":"00000000-0000-4000-8000-00000000e304"}', '{"list":"00000000-0000-4000-8000-00000000e302"}', 'e4a1'), 'not_valid', 'never into another workspace');
select is(pg_temp.send(134, 'list', '{"list":"00000000-0000-4000-8000-00000000e304"}', '{"list":"00000000-0000-4000-8000-00000000e305"}', 'e4a1'), 'not_valid', 'nor into an archived list');

-- The trash.
select is(pg_temp.send(140, 'trash', pg_temp.whole('{"title":"Older title","list":"00000000-0000-4000-8000-00000000e304","priority":"high","estimate":3}'), '{"trash":true}', 'e4a1'), 'conflict', 'a deletion never takes an edit with it that the person has not seen');
select is(pg_temp.send(141, 'trash', pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e304","priority":"high","estimate":3}'), '{"trash":true}', 'e4a1'), 'saved', 'deleted');
select is(pg_temp.state_of('e4a1'), 'e304 f open open trash', 'means in the trash');
select is(pg_temp.send(142, 'trash', pg_temp.whole(), '{"trash":true}', 'e4a1'), 'saved', 'deleted twice is deleted');
select is(pg_temp.send(143, 'title', '{"title":"Made offline"}', '{"title":"Mine"}', 'e4a1'), 'gone', 'an edit does not reach it there');
select is(pg_temp.send(144, 'trash', '{"trash":true}', '{"trash":false}', 'e4a1'), 'saved', 'brought back');
select is(pg_temp.state_of('e4a1'), 'e304 f open open here', 'as it was');
select is(pg_temp.send(145, 'trash', '{"trash":true}', '{"trash":false}', 'e403'), 'gone', 'not a task of another workspace');

-- Form.
select throws_ok($$select pg_temp.send(20, 'sort_key', '{"sort_key":1}', '{"sort_key":2}')$$, '22023', null, 'another field is refused');
select throws_ok($$select pg_temp.send(20, 'whole', pg_temp.whole(), pg_temp.whole())$$, '22023', null, 'a whole task is no field');
select throws_ok($$select pg_temp.send(20, 'title', '{"title":"Plan"}', '{"title":"x","list_id":"y"}')$$, '22023', null, 'a field too many is refused');
select throws_ok($$select pg_temp.send(20, 'title', '{"title":"Plan"}', '{"title":" \u00a0 "}')$$, '22023', null, 'an empty title is refused');
select throws_ok($$select pg_temp.send(20, 'dates', '{"start":null,"end":null}', '{"start":null,"end":"tomorrow"}')$$, '22023', null, 'a word is no date');

select throws_ok($$select pg_temp.send(20, 'dates', '{"start":null,"end":null}', '{"start":null,"end":"2026-02-31T10:00:00Z"}')$$, '22023', null, 'nor is a day that does not exist');
select throws_ok($$select pg_temp.send(20, 'dates', '{"start":null,"end":null}', '{"start":null,"end":"2026-02-01T10:00:00+99:00"}')$$, '22023', null, 'nor one in a zone that does not exist');

-- Lists.
create function pg_temp.send_list(
  p_change integer, p_group text, p_before jsonb, p_after jsonb,
  p_list text default 'e3a1', p_user text default 'e901', p_ws text default 'e101'
) returns text language sql as $$
  select outcome || case when replayed then ' again' else '' end
  from public.save_task_list_change_once(
    ('00000000-0000-4000-8000-00000000' || p_ws)::uuid,
    ('00000000-0000-4000-8000-00000000' || p_user)::uuid,
    ('00000000-0000-4000-8000-00000000' || p_list)::uuid,
    ('00000000-0000-4000-9000-' || lpad(p_change::text, 12, '0'))::uuid,
    p_group, p_before, p_after
  );
$$;
create function pg_temp.new_list(p_other jsonb default '{}') returns jsonb
language sql as $$
  select '{"board":"00000000-0000-4000-8000-00000000e201","name":"Garden","status":"active","colour":"GREEN"}'::jsonb || p_other;
$$;
create function pg_temp.list_now(p_list text) returns text language sql as $$
  select concat_ws('|', name, status, color, case when deleted then 'deleted' else 'here' end)
  from public.task_lists
  where id = ('00000000-0000-4000-8000-00000000' || p_list)::uuid;
$$;
select ok(
  not has_function_privilege('anon', 'public.save_task_list_change_once(uuid,uuid,uuid,uuid,text,jsonb,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.save_task_list_change_once(uuid,uuid,uuid,uuid,text,jsonb,jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.save_task_list_change_once(uuid,uuid,uuid,uuid,text,jsonb,jsonb)', 'execute')
  and not has_function_privilege('anon', 'private.task_list_change_value(text,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.task_list_change_value(text,jsonb)', 'execute'),
  'only the server role can save a change of a list'
);

-- A new one, and tasks that point to it already.
select is(pg_temp.send(200, 'new', null, pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e3a1"}'), 'e4b0'), 'gone', 'a task before its new list is no task');
select is(pg_temp.send_list(201, 'new', null, pg_temp.new_list('{"name":" Garden\u00a0"}')), 'saved', 'a new list');
select is(pg_temp.list_now('e3a1'), 'Garden|active|GREEN|here', 'with its name, kind and colour');
select is(
  (select concat_ws('|', right(board_id::text, 4), right(creator_id::text, 4), position > (select max(position) from public.task_lists other where other.board_id = list.board_id and other.id <> list.id and not other.deleted), archived)
   from public.task_lists list where id = '00000000-0000-4000-8000-00000000e3a1'),
  'e201|e901|t|f',
  'last on its board, under the name of the person'
);
select is(pg_temp.send_list(201, 'new', null, pg_temp.new_list()), 'saved again', 'a repeat makes no second one');
select throws_ok($$select pg_temp.send_list(201, 'new', null, pg_temp.new_list('{"colour":"RED"}'))$$, 'P0409', null, 'another list under the same ID is refused');
select is(pg_temp.send(202, 'new', null, pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e3a1"}'), 'e4b1'), 'saved', 'a task for the new list');
select throws_ok($$select pg_temp.send_list(202, 'name', '{"name":"Garden"}', '{"name":"x"}')$$, 'P0409', null, 'the ID of a change of a task is taken for lists too');
select is(pg_temp.send_list(203, 'new', null, pg_temp.new_list('{"name":" gARDEN "}'), 'e3a2'), 'name_taken', 'a name that another list of the board has');
select is(pg_temp.list_now('e3a2'), null, 'makes no list');
select is(pg_temp.send_list(204, 'new', null, pg_temp.new_list('{"name":"Kitchen"}'), 'e3a2'), 'saved', 'another name does');
select is(pg_temp.send_list(205, 'new', null, pg_temp.new_list('{"name":"Third"}'), 'e3a1'), 'not_valid', 'an ID that is taken here');
select is(pg_temp.send_list(206, 'new', null, pg_temp.new_list('{"name":"Third"}'), 'e302'), 'not_valid', 'an ID that is taken in another workspace gets the same answer');
select is(pg_temp.list_now('e302'), 'Other list|not_started|GRAY|here', 'and that list stays as it is');
select is(pg_temp.send_list(207, 'new', null, pg_temp.new_list('{"board":"00000000-0000-4000-8000-00000000e202"}'), 'e3a3'), 'gone', 'a board of another workspace');
select is(pg_temp.send_list(208, 'new', null, pg_temp.new_list('{"board":"00000000-0000-4000-8000-00000000e2ff"}'), 'e3a3'), 'gone', 'a board that does not exist looks the same');

-- Another name, also from two devices.
select is(pg_temp.send_list(210, 'name', '{"name":"Garden"}', '{"name":"By one"}'), 'saved', 'a new name');
select is(pg_temp.send_list(211, 'name', '{"name":"Garden"}', '{"name":"By two"}'), 'conflict', 'the second device gets a choice');
select is(pg_temp.list_now('e3a1'), 'By one|active|GREEN|here', 'and nothing is replaced');
select is(pg_temp.send_list(212, 'name', '{"name":"By one"}', '{"name":"By two"}'), 'saved', 'its own name, once it has seen the other one');
select is(pg_temp.send_list(210, 'name', '{"name":"Garden"}', '{"name":"By one"}'), 'saved again', 'a late copy of the first one');
select is(pg_temp.list_now('e3a1'), 'By two|active|GREEN|here', 'takes nothing back');
select is(pg_temp.send_list(213, 'name', '{"name":"Garden"}', '{"name":"By two"}'), 'saved', 'the same name on both devices asks nobody');
select is(pg_temp.send_list(214, 'name', '{"name":"By two"}', '{"name":"kitchen"}'), 'name_taken', 'a name that is taken');
select is(pg_temp.send_list(215, 'look', '{"status":"active","colour":"GREEN"}', '{"status":"review","colour":"PINK"}'), 'saved', 'another kind and colour');
select is(pg_temp.send_list(216, 'look', '{"status":"active","colour":"GREEN"}', '{"status":"active","colour":"RED"}'), 'conflict', 'compared together');
select is(pg_temp.list_now('e3a1'), 'By two|review|PINK|here', 'the name stays with it');
select is(pg_temp.send_list(217, 'name', '{"name":"Other list"}', '{"name":"Mine"}', 'e302'), 'gone', 'a list of another workspace');
select is(pg_temp.list_now('e302'), 'Other list|not_started|GRAY|here', 'is not changed');

-- Deleted, with tasks and without.
select is(pg_temp.send_list(220, 'trash', '{"name":"By two","status":"review","colour":"PINK"}', '{"trash":true}'), 'conflict', 'a list with a task that is not in the trash stays');
select is(pg_temp.list_now('e3a1'), 'By two|review|PINK|here', 'as it is');
select is(pg_temp.send(221, 'trash', pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e3a1"}'), '{"trash":true}', 'e4b1'), 'saved', 'its task goes first');
select is(pg_temp.send_list(222, 'trash', '{"name":"By one","status":"review","colour":"PINK"}', '{"trash":true}'), 'conflict', 'a list that somebody has renamed stays');
select is(pg_temp.send_list(223, 'trash', '{"name":"By two","status":"review","colour":"PINK"}', '{"trash":true}'), 'saved', 'then the list');
select is(pg_temp.list_now('e3a1'), 'By two|review|PINK|deleted', 'is deleted as on the website');
select is(pg_temp.send_list(224, 'trash', '{"name":"x","status":"active","colour":"RED"}', '{"trash":true}'), 'saved', 'deleted twice is deleted');
select is(pg_temp.send_list(225, 'name', '{"name":"By two"}', '{"name":"Mine"}'), 'gone', 'a new name does not reach it there');
select is(pg_temp.send(226, 'new', null, pg_temp.whole('{"list":"00000000-0000-4000-8000-00000000e3a1"}'), 'e4b2'), 'gone', 'nor does a new task');
select is(pg_temp.send_list(227, 'name', '{"name":"Kitchen"}', '{"name":"By two"}', 'e3a2'), 'saved', 'its name is free again');
select is(pg_temp.send_list(228, 'trash', '{"trash":true}', '{"trash":false}'), 'name_taken', 'so it does not come back under that name');
select is(pg_temp.send_list(229, 'name', '{"name":"By two"}', '{"name":"Kitchen"}', 'e3a2'), 'saved', 'the other list gives it back');
select is(pg_temp.send_list(230, 'trash', '{"trash":true}', '{"trash":false}'), 'saved', 'and the list can come back');
select is(pg_temp.send(231, 'trash', '{"trash":true}', '{"trash":false}', 'e4b1'), 'saved', 'with its task');
select is(pg_temp.state_of('e4b1'), 'e3a1 f open open here', 'in the same place');

-- What old lists hold, and every other error.
reset role;
update public.task_lists set color = 'teal', status = 'documents' where id = '00000000-0000-4000-8000-00000000e3a2';
create trigger receipt_test_other_list_rule before update on public.task_lists
  for each row when (new.name = 'Against another rule')
  execute function pg_temp.other_rule();
set local role service_role;
select is(pg_temp.send_list(240, 'look', '{"status":"documents","colour":"GRAY"}', '{"status":"documents","colour":"CYAN"}', 'e3a2'), 'saved', 'a colour that is none counts as gray');
select throws_ok($$select pg_temp.send_list(241, 'name', '{"name":"Kitchen"}', '{"name":"Against another rule"}', 'e3a2')$$, 'P0001', 'ANOTHER_RULE', 'another error of the write is no answer');
select is((select count(*)::integer from private.task_write_receipts where change_id = '00000000-0000-4000-9000-000000000241'), 0, 'and leaves no receipt');

-- Form.
select throws_ok($$select pg_temp.send_list(250, 'position', '{"position":1}', '{"position":2}')$$, '22023', null, 'another field of a list is refused');
select throws_ok($$select pg_temp.send_list(250, 'whole', '{"name":"x","status":"active","colour":"RED"}', '{"name":"y","status":"active","colour":"RED"}')$$, '22023', null, 'a whole list is no field');
select throws_ok($$select pg_temp.send_list(250, 'name', '{"name":"By two"}', '{"name":" "}')$$, '22023', null, 'an empty name is refused');
select throws_ok($$select pg_temp.send_list(250, 'name', '{"name":"By two"}', jsonb_build_object('name', repeat('x', 129)))$$, '22023', null, 'and one that is too long');
select is(pg_temp.send_list(251, 'new', null, pg_temp.new_list(jsonb_build_object('name', repeat('x', 128))), 'e3a4'), 'saved', 'the longest name that main takes');
select is((select char_length(name) from public.task_lists where id = '00000000-0000-4000-8000-00000000e3a4'), 128, 'is kept whole');
select throws_ok($$select pg_temp.send_list(252, 'new', null, pg_temp.new_list(jsonb_build_object('name', repeat('y', 129))), 'e3a5')$$, '22023', null, 'a new list with a longer one is refused');
select throws_ok($$select pg_temp.send_list(250, 'look', '{"status":"review","colour":"PINK"}', '{"status":"review","colour":"pink"}')$$, '22023', null, 'and a colour that is none');
select throws_ok($$select pg_temp.send_list(250, 'new', '{"name":"x"}', pg_temp.new_list(), 'e3a4')$$, '22023', null, 'a new list has no earlier value');

-- Too large for main: an error, and nothing is stored or written.
reset role;
select throws_ok(
  $$update public.task_lists set name = repeat('z', 129) where id = '00000000-0000-4000-8000-00000000e3a4'$$,
  '22001', null, 'main itself takes no longer name of a list'
);
insert into public.workspace_members (ws_id, user_id, type)
values ('00000000-0000-4000-8000-00000000e101', '00000000-0000-4000-8000-00000000e902', 'MEMBER');
insert into public.tasks (id, name, list_id, creator_id, priority)
values ('00000000-0000-4000-8000-00000000e4f5', 'Shared', '00000000-0000-4000-8000-00000000e301', '00000000-0000-4000-8000-00000000e903', null);
insert into public.task_assignees (task_id, user_id)
values ('00000000-0000-4000-8000-00000000e4f5', '00000000-0000-4000-8000-00000000e902');
create function pg_temp.too_large() returns trigger language plpgsql as $$
begin
  raise exception 'TOO_LARGE' using errcode = '23514';
end;
$$;
create trigger receipt_test_too_large before update on public.tasks
  for each row when (new.name = 'Against a check')
  execute function pg_temp.too_large();
set local role service_role;
-- The notification for the other person would hold the old and the new text.
select throws_ok($$select pg_temp.send(253, 'description', '{"description":null}', jsonb_build_object('description', repeat('x', 20000)), 'e4f5')$$, '22001', null, 'a text too long for the notification of somebody else');
select is((select count(*)::integer from private.task_write_receipts where change_id = '00000000-0000-4000-9000-000000000253'), 0, 'leaves no receipt');
select ok((select description is null from public.tasks where id = '00000000-0000-4000-8000-00000000e4f5'), 'and no text');
select is(pg_temp.send(253, 'description', '{"description":null}', '{"description":"Short"}', 'e4f5'), 'saved', 'the same change ID is still free');
select throws_ok($$select pg_temp.send(254, 'title', '{"title":"Shared"}', '{"title":"Against a check"}', 'e4f5')$$, '23514', 'TOO_LARGE', 'an error of a check');
select is((select count(*)::integer from private.task_write_receipts where change_id = '00000000-0000-4000-9000-000000000254'), 0, 'leaves no receipt either');
select is((select name from public.tasks where id = '00000000-0000-4000-8000-00000000e4f5'), 'Shared', 'and the title stays');
select is(pg_temp.send(255, 'trash', pg_temp.whole('{"title":"Shared","description":"Short"}'), '{"trash":true}', 'e4f5'), 'saved', 'the task can go');
reset role;
delete from public.workspace_members
where ws_id = '00000000-0000-4000-8000-00000000e101' and user_id = '00000000-0000-4000-8000-00000000e902';
set local role service_role;

-- Access first, and nothing stored.
create temporary table before_refusals as select pg_temp.receipts() as number;
select is(pg_temp.send(21, 'title', '{"title":"Plan"}', '{"title":"Mine"}', 'e401', 'e902'), 'no_access', 'somebody else');
select is(pg_temp.send_list(260, 'name', '{"name":"By two"}', '{"name":"Mine"}', p_user => 'e902'), 'no_access', 'neither for a list');
reset role;
update public.workspace_default_permissions set enabled = false
where ws_id = '00000000-0000-4000-8000-00000000e101' and permission = 'manage_projects';
set local role service_role;
select is(pg_temp.send(1, 'title', '{"title":"Plan"}', '{"title":"Plan for June"}'), 'no_edit', 'a member who may no longer edit gets no stored outcome');
select is(pg_temp.send_list(201, 'new', null, pg_temp.new_list()), 'no_edit', 'nor one for a list');
select is(pg_temp.send(23, 'title', '{"title":"Plan"}', '{"title":"Mine"}', 'e401', 'e903'), 'no_access', 'somebody who made the workspace but is no member of it');
reset role;
update public.workspace_default_permissions set enabled = true
where ws_id = '00000000-0000-4000-8000-00000000e101' and permission = 'manage_projects';
-- Main lets only a manager or the server change this.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update public.workspace_members set type = 'GUEST'
where ws_id = '00000000-0000-4000-8000-00000000e101' and user_id = '00000000-0000-4000-8000-00000000e901';
select set_config('request.jwt.claims', '', true);
set local role service_role;
select is(pg_temp.send(1, 'title', '{"title":"Plan"}', '{"title":"Plan for June"}'), 'no_access', 'a member who is only a guest now');
select is(pg_temp.send_list(201, 'new', null, pg_temp.new_list()), 'no_access', 'gets nothing about a list either');
reset role;
delete from public.workspace_members
where ws_id = '00000000-0000-4000-8000-00000000e101' and user_id = '00000000-0000-4000-8000-00000000e901';
set local role service_role;
select is(pg_temp.send(1, 'title', '{"title":"Plan"}', '{"title":"Plan for June"}'), 'no_access', 'nor does a removed member');
select is(pg_temp.receipts(), (select number from before_refusals), 'refusals store nothing');

-- Clean-up. Only the owner of the table can set these dates.
reset role;
update private.task_write_receipts
set created_at = now() - interval '121 days'
where change_id = '00000000-0000-4000-9000-000000000002';
update private.task_write_receipts
set created_at = now() - interval '119 days'
where change_id = '00000000-0000-4000-9000-000000000003';
set local role service_role;
select is(private.prune_task_write_receipts(1000) ->> 'deleted', '1', 'only receipts older than 120 days go');
select is(
  (select count(*)::integer from private.task_write_receipts where outcome is null),
  0,
  'no receipt is left without an outcome'
);

select * from finish();
rollback;
