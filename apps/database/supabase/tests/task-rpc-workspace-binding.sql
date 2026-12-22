begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.fid(n integer) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
-- Runs as the test owner so a fixture id resolves the same whoever is acting;
-- RLS would otherwise hide another user's workspace and yield NULL.
create function pg_temp.personal(actor uuid) returns uuid language sql
security definer set search_path = pg_catalog, pg_temp as $$
  select w.id from public.workspaces w
  where w.personal and w.creator_id = actor;
$$;
create function pg_temp.act_as(role_name text, actor uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('role', role_name, 'sub', actor)::text, true);
  execute format('set local role %I', role_name);
end;
$$;
-- Returns the sorted task ids of a reader call, or NULL when the call raises,
-- so a denied caller fails a named assertion instead of aborting the test.
create function pg_temp.task_ids(statement text) returns uuid[]
language plpgsql as $$
declare
  result uuid[];
begin
  execute format('select array_agg(task_id order by task_id) from (%s) rows', statement)
    into result;
  return result;
exception when others then
  return null;
end;
$$;
create function pg_temp.reset_actor() returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
end;
$$;

-- Owner 91001 owns a personal workspace and a team workspace. Member 91003
-- and guest 91004 belong to the team workspace. Outsider 91002 owns a
-- personal workspace and a separate team workspace.
insert into auth.users (id) values
  (pg_temp.fid(91001)), (pg_temp.fid(91002)), (pg_temp.fid(91003)), (pg_temp.fid(91004));
insert into public.users (id) values
  (pg_temp.fid(91001)), (pg_temp.fid(91002)), (pg_temp.fid(91003)), (pg_temp.fid(91004))
  on conflict do nothing;
insert into public.workspaces (id, name, creator_id) values
  (pg_temp.fid(91011), 'Synthetic team', pg_temp.fid(91001)),
  (pg_temp.fid(91012), 'Synthetic foreign team', pg_temp.fid(91002)),
  (pg_temp.fid(91013), 'Synthetic team its creator left', pg_temp.fid(91001));
insert into public.workspace_members (ws_id, user_id, type) values
  (pg_temp.fid(91011), pg_temp.fid(91003), 'MEMBER'),
  (pg_temp.fid(91011), pg_temp.fid(91004), 'GUEST')
  on conflict do nothing;

select ok(pg_temp.personal(pg_temp.fid(91001)) is not null
  and pg_temp.personal(pg_temp.fid(91002)) is not null,
  'personal workspace fixtures exist');
select is((select type::text from public.workspace_members
  where ws_id = pg_temp.fid(91011) and user_id = pg_temp.fid(91004)), 'GUEST',
  'guest fixture keeps its guest membership type');

insert into public.workspace_boards (id, ws_id, name, creator_id) values
  (pg_temp.fid(91021), pg_temp.personal(pg_temp.fid(91001)), 'Synthetic owner personal board', pg_temp.fid(91001)),
  (pg_temp.fid(91022), pg_temp.fid(91011), 'Synthetic team board', pg_temp.fid(91001)),
  (pg_temp.fid(91023), pg_temp.fid(91012), 'Synthetic foreign board', pg_temp.fid(91002)),
  (pg_temp.fid(91024), pg_temp.personal(pg_temp.fid(91002)), 'Synthetic outsider personal board', pg_temp.fid(91002)),
  (pg_temp.fid(91025), pg_temp.fid(91013), 'Synthetic left-team board', pg_temp.fid(91001));
insert into public.task_lists (id, board_id, name, status) values
  (pg_temp.fid(91031), pg_temp.fid(91021), 'Synthetic owner personal list', 'active'),
  (pg_temp.fid(91032), pg_temp.fid(91022), 'Synthetic team list', 'active'),
  (pg_temp.fid(91033), pg_temp.fid(91023), 'Synthetic foreign list', 'active'),
  (pg_temp.fid(91034), pg_temp.fid(91024), 'Synthetic outsider personal list', 'active'),
  (pg_temp.fid(91035), pg_temp.fid(91021), 'Synthetic owner done list', 'done'),
  (pg_temp.fid(91036), pg_temp.fid(91025), 'Synthetic left-team list', 'active');
insert into public.tasks (id, list_id, name, creator_id) values
  (pg_temp.fid(91041), pg_temp.fid(91031), 'Synthetic owner personal task', pg_temp.fid(91001)),
  (pg_temp.fid(91042), pg_temp.fid(91032), 'Synthetic team task', pg_temp.fid(91001)),
  (pg_temp.fid(91043), pg_temp.fid(91033), 'Synthetic foreign task', pg_temp.fid(91002)),
  (pg_temp.fid(91044), pg_temp.fid(91034), 'Synthetic outsider personal task', pg_temp.fid(91002)),
  (pg_temp.fid(91045), pg_temp.fid(91032), 'Synthetic unassigned team task', pg_temp.fid(91001)),
  (pg_temp.fid(91046), pg_temp.fid(91035), 'Synthetic owner done task', pg_temp.fid(91001)),
  (pg_temp.fid(91047), pg_temp.fid(91036), 'Synthetic left-team task', pg_temp.fid(91001));
insert into public.task_assignees (task_id, user_id) values
  (pg_temp.fid(91042), pg_temp.fid(91001)),
  (pg_temp.fid(91042), pg_temp.fid(91003)),
  (pg_temp.fid(91042), pg_temp.fid(91004)),
  (pg_temp.fid(91043), pg_temp.fid(91002));
insert into public.task_history (id, task_id, change_type, field_name, changed_at) values
  (pg_temp.fid(91051), pg_temp.fid(91041), 'field_updated', 'name', now()),
  (pg_temp.fid(91052), pg_temp.fid(91042), 'field_updated', 'name', now()),
  (pg_temp.fid(91053), pg_temp.fid(91043), 'field_updated', 'name', now()),
  (pg_temp.fid(91054), pg_temp.fid(91047), 'field_updated', 'name', now());

-- Legacy rows the personal-workspace guards now reject: the outsider holds a
-- member row in the owner's personal workspace and none in their own, the
-- member holds a role in the owner's personal workspace, and the owner has
-- no member row left in a team workspace they created. The RPCs must still
-- bind personal workspaces to their creator and team workspaces to members.
alter table public.workspace_members disable trigger user;
alter table public.workspace_roles disable trigger user;
alter table public.workspace_role_members disable trigger user;
insert into public.workspace_members (ws_id, user_id, type)
  values (pg_temp.personal(pg_temp.fid(91001)), pg_temp.fid(91002), 'MEMBER');
delete from public.workspace_members
  where ws_id = pg_temp.personal(pg_temp.fid(91002)) and user_id = pg_temp.fid(91002);
delete from public.workspace_members
  where ws_id = pg_temp.fid(91013) and user_id = pg_temp.fid(91001);
insert into public.workspace_roles (id, ws_id, name)
  values (pg_temp.fid(91061), pg_temp.personal(pg_temp.fid(91001)), 'Synthetic legacy role');
insert into public.workspace_role_members (role_id, user_id)
  values (pg_temp.fid(91061), pg_temp.fid(91003));
alter table public.workspace_role_members enable trigger user;
alter table public.workspace_roles enable trigger user;
alter table public.workspace_members enable trigger user;
select ok(exists (select 1 from public.workspace_members
  where ws_id = pg_temp.personal(pg_temp.fid(91001)) and user_id = pg_temp.fid(91002))
  and not exists (select 1 from public.workspace_members
  where ws_id = pg_temp.personal(pg_temp.fid(91002)) and user_id = pg_temp.fid(91002)),
  'legacy foreign personal membership fixture is in place');
select ok(exists (select 1 from public.workspace_role_members wrm
  join public.workspace_roles wr on wr.id = wrm.role_id
  where wr.ws_id = pg_temp.personal(pg_temp.fid(91001)) and wrm.user_id = pg_temp.fid(91003))
  and not exists (select 1 from public.workspace_members
  where ws_id = pg_temp.fid(91013) and user_id = pg_temp.fid(91001)),
  'legacy personal role and departed creator fixtures are in place');

-- Definitions and grants -------------------------------------------------------
create temporary table bound_rpcs(name text, signature text);
insert into bound_rpcs values
  ('get_task_relationships_at_snapshot',
   'public.get_task_relationships_at_snapshot(uuid,uuid,uuid)'),
  ('get_task_snapshot_at_history',
   'public.get_task_snapshot_at_history(uuid,uuid,uuid)'),
  ('get_user_accessible_tasks',
   'public.get_user_accessible_tasks(uuid,uuid,boolean,public.task_board_status[],boolean,boolean)'),
  ('get_user_tasks_with_relations',
   'public.get_user_tasks_with_relations(uuid,uuid,boolean,public.task_board_status[],boolean,boolean,uuid[],uuid[],uuid[],uuid[],boolean)');
select ok((select prosecdef and proconfig = array['search_path=pg_catalog, pg_temp']
  from pg_proc where oid = signature::regprocedure),
  'definer with pinned path: ' || name) from bound_rpcs;
select ok(not has_function_privilege('anon', signature, 'EXECUTE'),
  'anon denied ' || name) from bound_rpcs;
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
  where p.oid = signature::regprocedure and a.grantee = 0),
  'PUBLIC denied ' || name) from bound_rpcs;
select ok(has_function_privilege(role_name, signature, 'EXECUTE'),
  role_name || ' retained ' || name)
  from bound_rpcs cross join unnest(array['authenticated', 'service_role']) role_name;
select ok(pg_get_function_arguments(signature::regprocedure)
  like '%p_list_statuses task_board_status[] DEFAULT ''{not_started,active}''::task_board_status[]%',
  'list status default is the not_started, active array: ' || name)
  from bound_rpcs where name like 'get_user_%';
select is('{not_started,active}'::public.task_board_status[],
  array['not_started'::public.task_board_status, 'active'::public.task_board_status],
  'the default literal equals the previous ARRAY default');

-- Snapshot relationships bind the task to the authorized workspace ------------
select pg_temp.act_as('authenticated', pg_temp.fid(91003));
select is(
  (select array_agg(value->>'user_id' order by value->>'user_id')
   from jsonb_array_elements(public.get_task_relationships_at_snapshot(
     pg_temp.fid(91011), pg_temp.fid(91042), pg_temp.fid(91052))->'assignees')),
  array[pg_temp.fid(91001)::text, pg_temp.fid(91003)::text, pg_temp.fid(91004)::text],
  'member reads relationships of a task in the workspace');
select throws_ok(
  format('select public.get_task_relationships_at_snapshot(%L, %L, %L)',
    pg_temp.fid(91011), pg_temp.fid(91043), pg_temp.fid(91053)),
  'P0002', 'Task not found',
  'member cannot read a foreign task through their own workspace');
select throws_ok(
  format('select public.get_task_relationships_at_snapshot(%L, %L, %L)',
    pg_temp.fid(91011), pg_temp.fid(91099), pg_temp.fid(91053)),
  'P0002', 'Task not found',
  'a missing task returns the same error as a foreign task');
select pg_temp.reset_actor();

select pg_temp.act_as('authenticated', pg_temp.fid(91002));
select throws_ok(
  format('select public.get_task_relationships_at_snapshot(%L, %L, %L)',
    pg_temp.fid(91011), pg_temp.fid(91042), pg_temp.fid(91052)),
  'P0001', 'Access denied to workspace',
  'non-member cannot read a workspace task snapshot');
select is(
  (select array_agg(value->>'user_id')
   from jsonb_array_elements(public.get_task_relationships_at_snapshot(
     pg_temp.fid(91012), pg_temp.fid(91043), pg_temp.fid(91053))->'assignees')),
  array[pg_temp.fid(91002)::text],
  'owner reads relationships of their own workspace task');
select pg_temp.reset_actor();

-- Both snapshot RPCs follow the personal workspace rule ----------------------
create temporary table snapshot_rpcs(name text, call text);
insert into snapshot_rpcs values
  ('get_task_relationships_at_snapshot',
   'select public.get_task_relationships_at_snapshot(%L, %L, %L)'),
  ('get_task_snapshot_at_history',
   'select public.get_task_snapshot_at_history(%L, %L, %L)');
grant select on snapshot_rpcs to authenticated;

select pg_temp.act_as('authenticated', pg_temp.fid(91002));
select throws_ok(
  format(call, pg_temp.personal(pg_temp.fid(91001)), pg_temp.fid(91041), pg_temp.fid(91051)),
  'P0001', 'Access denied to workspace',
  name || ' denies another user''s personal workspace despite a member row')
  from snapshot_rpcs;
select pg_temp.reset_actor();

select pg_temp.act_as('authenticated', pg_temp.fid(91003));
select throws_ok(
  format(call, pg_temp.personal(pg_temp.fid(91001)), pg_temp.fid(91041), pg_temp.fid(91051)),
  'P0001', 'Access denied to workspace',
  name || ' denies another user''s personal workspace despite a role row')
  from snapshot_rpcs;
select lives_ok(
  format(call, pg_temp.fid(91011), pg_temp.fid(91042), pg_temp.fid(91052)),
  name || ' admits a team workspace member')
  from snapshot_rpcs;
select pg_temp.reset_actor();

select pg_temp.act_as('authenticated', pg_temp.fid(91001));
select lives_ok(
  format(call, pg_temp.personal(pg_temp.fid(91001)), pg_temp.fid(91041), pg_temp.fid(91051)),
  name || ' admits the personal workspace creator')
  from snapshot_rpcs;
select throws_ok(
  format(call, pg_temp.fid(91013), pg_temp.fid(91047), pg_temp.fid(91054)),
  'P0001', 'Access denied to workspace',
  name || ' denies a team workspace creator without a member row')
  from snapshot_rpcs;
select pg_temp.reset_actor();

-- User task readers bind an explicit workspace to the caller ------------------
create temporary table denied_ws(label text, ws_id uuid);
insert into denied_ws values
  ('another user''s personal workspace despite a member row', pg_temp.personal(pg_temp.fid(91001))),
  ('a team workspace without membership', pg_temp.fid(91011)),
  ('a missing workspace', pg_temp.fid(91098));
grant select on denied_ws to authenticated;
select pg_temp.act_as('authenticated', pg_temp.fid(91002));
select throws_ok(
  format('select * from public.get_user_accessible_tasks(%L, %L)',
    pg_temp.fid(91002), ws_id),
  '42501', 'Workspace access denied',
  'get_user_accessible_tasks denies ' || label) from denied_ws;
select throws_ok(
  format('select * from public.get_user_tasks_with_relations(%L, %L)',
    pg_temp.fid(91002), ws_id),
  '42501', 'Workspace access denied',
  'get_user_tasks_with_relations denies ' || label) from denied_ws;

-- An omitted workspace resolves the caller's own personal workspace, not a
-- personal workspace in which they hold a member row.
select is(
  (select array_agg(task_id order by task_id) from public.get_user_accessible_tasks(
    pg_temp.fid(91002))),
  array[pg_temp.fid(91043), pg_temp.fid(91044)],
  'accessible tasks without a workspace read the caller''s own personal workspace');
select is(
  (select array_agg(task_id order by task_id) from public.get_user_tasks_with_relations(
    pg_temp.fid(91002))),
  array[pg_temp.fid(91043), pg_temp.fid(91044)],
  'task relations without a workspace read the caller''s own personal workspace');
select is(
  (select count(*) from public.get_user_tasks_with_relations(
    pg_temp.fid(91002), null,
    p_filter_ws_ids => array[pg_temp.personal(pg_temp.fid(91001)), pg_temp.fid(91011)])),
  0::bigint,
  'workspace filters never add another user''s tasks');
select is(
  (select count(*) from public.get_user_tasks_with_relations(
    pg_temp.fid(91002), null,
    p_filter_board_ids => array[pg_temp.fid(91021), pg_temp.fid(91022)])),
  0::bigint,
  'board filters never add another user''s tasks');
select pg_temp.reset_actor();

-- Owner, member, guest and service callers keep their results -----------------
select pg_temp.act_as('authenticated', pg_temp.fid(91001));
select is(
  (select array_agg(task_id order by task_id) from public.get_user_accessible_tasks(
    pg_temp.fid(91001), pg_temp.personal(pg_temp.fid(91001)))),
  array[pg_temp.fid(91041), pg_temp.fid(91042)],
  'owner reads personal and assigned tasks through their personal workspace');
select is(
  (select array_agg(task_id order by task_id) from public.get_user_tasks_with_relations(
    pg_temp.fid(91001), pg_temp.personal(pg_temp.fid(91001)))),
  array[pg_temp.fid(91041), pg_temp.fid(91042)],
  'owner reads personal and assigned task relations');
select is(
  (select array_agg(task_id order by task_id) from public.get_user_tasks_with_relations(
    pg_temp.fid(91001), null)),
  array[pg_temp.fid(91041), pg_temp.fid(91042)],
  'an omitted workspace resolves the owner''s personal workspace');
select is(
  (select array_agg(task_id order by task_id) from public.get_user_accessible_tasks(
    pg_temp.fid(91001), null, false, '{not_started,active}'::public.task_board_status[])),
  (select array_agg(task_id order by task_id) from public.get_user_accessible_tasks(
    pg_temp.fid(91001))),
  'omitting list statuses equals passing not_started and active (accessible)');
select is(
  (select array_agg(task_id order by task_id) from public.get_user_tasks_with_relations(
    pg_temp.fid(91001), null, false,
    array['not_started'::public.task_board_status, 'active'::public.task_board_status])),
  (select array_agg(task_id order by task_id) from public.get_user_tasks_with_relations(
    pg_temp.fid(91001))),
  'omitting list statuses equals passing not_started and active (relations)');
select ok(
  pg_temp.fid(91046) = any(array(select task_id from public.get_user_tasks_with_relations(
    pg_temp.fid(91001), null, false, null))),
  'the done-list fixture is visible when statuses are not filtered');
create temporary table owner_unfiltered as
  select task_id from public.get_user_tasks_with_relations(pg_temp.fid(91001), null);
select is(
  (select array_agg(task_id order by task_id) from public.get_user_tasks_with_relations(
    pg_temp.fid(91001), null, p_filter_ws_ids => array[pg_temp.fid(91011), pg_temp.fid(91012)])),
  array[pg_temp.fid(91042)],
  'a workspace filter narrows the owner''s tasks');
select is(
  (select count(*) from (
    select task_id from public.get_user_tasks_with_relations(pg_temp.fid(91001), null,
      p_filter_ws_ids => array[pg_temp.fid(91012)])
    union all
    select task_id from public.get_user_tasks_with_relations(pg_temp.fid(91001), null,
      p_filter_board_ids => array[pg_temp.fid(91023)])
    except select task_id from owner_unfiltered) widened),
  0::bigint,
  'filters return only a subset of the unfiltered result');
select pg_temp.reset_actor();

select pg_temp.act_as('authenticated', pg_temp.fid(91003));
select is(
  (select array_agg(task_id) from public.get_user_accessible_tasks(
    pg_temp.fid(91003), pg_temp.fid(91011))),
  array[pg_temp.fid(91042)],
  'member reads assigned tasks in a team workspace');
select is(
  (select array_agg(task_id) from public.get_user_tasks_with_relations(
    pg_temp.fid(91003), pg_temp.fid(91011))),
  array[pg_temp.fid(91042)],
  'member reads assigned task relations in a team workspace');
select pg_temp.reset_actor();

select pg_temp.act_as('authenticated', pg_temp.fid(91004));
select is(
  pg_temp.task_ids(format('select * from public.get_user_accessible_tasks(%L, %L)',
    pg_temp.fid(91004), pg_temp.fid(91011))),
  array[pg_temp.fid(91042)],
  'guest reads exactly their assigned tasks in a team workspace');
select is(
  pg_temp.task_ids(format('select * from public.get_user_tasks_with_relations(%L, %L)',
    pg_temp.fid(91004), pg_temp.fid(91011))),
  array[pg_temp.fid(91042)],
  'guest reads exactly their assigned task relations in a team workspace');
select pg_temp.reset_actor();

select pg_temp.act_as('service_role', null);
select lives_ok(
  format('select * from public.get_user_accessible_tasks(%L, %L)',
    pg_temp.fid(91003), pg_temp.fid(91012)),
  'service role keeps its workspace bypass for accessible tasks');
select lives_ok(
  format('select * from public.get_user_tasks_with_relations(%L, %L)',
    pg_temp.fid(91003), pg_temp.fid(91012)),
  'service role keeps its workspace bypass for task relations');
select is(
  (select array_agg(task_id) from public.get_user_tasks_with_relations(
    pg_temp.fid(91003), pg_temp.fid(91011))),
  array[pg_temp.fid(91042)],
  'service role reads a member''s workspace tasks');
select pg_temp.reset_actor();

-- A personal scope lists the tasks of workspaces the user may read -----------
-- The rows below pair an assignment with each kind of relation to its
-- workspace. Triggers are off so the fixture holds exactly these rows.
alter table public.task_assignees disable trigger user;
insert into public.task_assignees (task_id, user_id) values
  (pg_temp.fid(91041), pg_temp.fid(91002)),
  (pg_temp.fid(91047), pg_temp.fid(91001));
alter table public.task_assignees enable trigger user;

select pg_temp.act_as('authenticated', pg_temp.fid(91004));
select is(
  (select array_agg(task_id order by task_id)
   from public.get_user_accessible_tasks(pg_temp.fid(91004))),
  array[pg_temp.fid(91042)],
  'guest reads assigned team tasks through their personal scope');
select is(
  (select array_agg(task_id order by task_id)
   from public.get_user_tasks_with_relations(pg_temp.fid(91004))),
  array[pg_temp.fid(91042)],
  'guest reads assigned team task relations through their personal scope');
select pg_temp.reset_actor();

select pg_temp.act_as('authenticated', pg_temp.fid(91001));
select is(
  (select array_agg(task_id order by task_id)
   from public.get_user_accessible_tasks(pg_temp.fid(91001))),
  array[pg_temp.fid(91041), pg_temp.fid(91042)],
  'accessible tasks leave out a team workspace without a member row');
select is(
  (select array_agg(task_id order by task_id)
   from public.get_user_tasks_with_relations(pg_temp.fid(91001))),
  array[pg_temp.fid(91041), pg_temp.fid(91042)],
  'task relations leave out a team workspace without a member row');
select pg_temp.reset_actor();

select pg_temp.act_as('authenticated', pg_temp.fid(91002));
select is(
  (select array_agg(task_id order by task_id)
   from public.get_user_accessible_tasks(pg_temp.fid(91002))),
  array[pg_temp.fid(91043), pg_temp.fid(91044)],
  'accessible tasks leave out another user''s personal workspace');
select is(
  (select array_agg(task_id order by task_id)
   from public.get_user_tasks_with_relations(pg_temp.fid(91002))),
  array[pg_temp.fid(91043), pg_temp.fid(91044)],
  'task relations leave out another user''s personal workspace');
select pg_temp.reset_actor();

-- The lists follow the membership: the same assignment before and after.
select pg_temp.act_as('authenticated', pg_temp.fid(91003));
select is(
  (select array_agg(task_id order by task_id)
   from public.get_user_accessible_tasks(pg_temp.fid(91003))),
  array[pg_temp.fid(91042)],
  'member reads assigned team tasks through their personal scope');
select is(
  (select array_agg(task_id order by task_id)
   from public.get_user_tasks_with_relations(pg_temp.fid(91003))),
  array[pg_temp.fid(91042)],
  'member reads assigned team task relations through their personal scope');
select pg_temp.reset_actor();

alter table public.workspace_members disable trigger user;
delete from public.workspace_members
  where ws_id = pg_temp.fid(91011) and user_id = pg_temp.fid(91003);
alter table public.workspace_members enable trigger user;
select ok(exists (select 1 from public.task_assignees
  where task_id = pg_temp.fid(91042) and user_id = pg_temp.fid(91003))
  and not exists (select 1 from public.workspace_members
  where ws_id = pg_temp.fid(91011) and user_id = pg_temp.fid(91003)),
  'the assignment remains and the member row is gone');

select pg_temp.act_as('authenticated', pg_temp.fid(91003));
select is(
  (select count(*) from public.get_user_accessible_tasks(pg_temp.fid(91003))),
  0::bigint, 'accessible tasks follow the ended membership');
select is(
  (select count(*) from public.get_user_tasks_with_relations(pg_temp.fid(91003))),
  0::bigint, 'task relations follow the ended membership');
select is(
  (select count(*) from public.get_user_accessible_tasks(
    pg_temp.fid(91003), pg_temp.personal(pg_temp.fid(91003)))),
  0::bigint, 'an explicit personal workspace gives the same accessible tasks');
select is(
  (select count(*) from public.get_user_tasks_with_relations(
    pg_temp.fid(91003), pg_temp.personal(pg_temp.fid(91003)))),
  0::bigint, 'an explicit personal workspace gives the same task relations');
select pg_temp.reset_actor();

-- The rule is about the task user, so a service caller gets the same rows.
select pg_temp.act_as('service_role', null);
select is(
  (select count(*) from (
    select task_id from public.get_user_accessible_tasks(pg_temp.fid(91003))
    union all
    select task_id from public.get_user_accessible_tasks(
      pg_temp.fid(91003), pg_temp.fid(91011))) listed),
  0::bigint, 'service role reads accessible tasks by the task user''s membership');
select is(
  (select count(*) from (
    select task_id from public.get_user_tasks_with_relations(pg_temp.fid(91003))
    union all
    select task_id from public.get_user_tasks_with_relations(
      pg_temp.fid(91003), pg_temp.fid(91011))) listed),
  0::bigint, 'service role reads task relations by the task user''s membership');
select is(
  (select array_agg(task_id order by task_id)
   from public.get_user_tasks_with_relations(pg_temp.fid(91004))),
  array[pg_temp.fid(91042)],
  'service role still reads a guest''s assigned tasks');
select pg_temp.reset_actor();

-- A live board share lists the assigned task without a member row -------------
-- User 91003 keeps the assignment on the team board and has no member row.
insert into public.workspace_task_labels (id, ws_id, name, color)
  values (pg_temp.fid(91071), pg_temp.fid(91011), 'Synthetic label', 'BLUE');
insert into public.task_labels (task_id, label_id)
  values (pg_temp.fid(91042), pg_temp.fid(91071));
insert into public.task_projects (id, ws_id, name, creator_id)
  values (pg_temp.fid(91072), pg_temp.fid(91011), 'Synthetic project', pg_temp.fid(91001));
insert into public.task_project_tasks (task_id, project_id)
  values (pg_temp.fid(91042), pg_temp.fid(91072));
update auth.users
  set email = 'synthetic-91003@example.test', email_confirmed_at = now()
  where id = pg_temp.fid(91003);

-- Each case replaces the shares and states the ids both readers must return.
create temporary table share_cases(
  label text, board_id uuid, recipient uuid, email text, permission text, expected uuid[]);
insert into share_cases values
  ('a view share', pg_temp.fid(91022), pg_temp.fid(91003), null, 'view',
    array[pg_temp.fid(91042)]),
  ('an edit share', pg_temp.fid(91022), pg_temp.fid(91003), null, 'edit',
    array[pg_temp.fid(91042)]),
  ('an email-only share', pg_temp.fid(91022), null, 'synthetic-91003@example.test', 'view',
    array[pg_temp.fid(91042)]),
  ('a removed share', null, null, null, null, null),
  ('a share for another user', pg_temp.fid(91022), pg_temp.fid(91002), null, 'edit', null),
  ('a share for another email', pg_temp.fid(91022), null, 'synthetic-other@example.test', 'edit', null),
  ('a share on another board', pg_temp.fid(91023), pg_temp.fid(91003), null, 'edit', null);
create function pg_temp.with_share(p_board uuid, p_recipient uuid, p_email text, p_permission text)
returns void language plpgsql as $$
begin
  delete from public.task_board_shares
    where board_id in (pg_temp.fid(91021), pg_temp.fid(91022), pg_temp.fid(91023));
  if p_board is not null then
    insert into public.task_board_shares
      (board_id, shared_with_user_id, shared_with_email, permission, shared_by_user_id)
    values (p_board, p_recipient, p_email,
      p_permission::public.task_share_permission, pg_temp.fid(91001));
  end if;
end;
$$;
-- The ids both readers return for a user's own personal scope, or NULL. The
-- readers must agree; a difference shows up as an impossible id.
create function pg_temp.listed(actor uuid) returns uuid[] language plpgsql as $$
declare
  accessible uuid[];
  relations uuid[];
begin
  perform pg_temp.act_as('authenticated', actor);
  select array_agg(task_id order by task_id) into accessible
    from public.get_user_accessible_tasks(actor);
  select array_agg(task_id order by task_id) into relations
    from public.get_user_tasks_with_relations(actor);
  perform pg_temp.reset_actor();
  return case when accessible is not distinct from relations then accessible
    else array[pg_temp.fid(0)] end;
end;
$$;
create function pg_temp.listed_with(c share_cases) returns uuid[] language plpgsql as $$
begin
  perform pg_temp.with_share(c.board_id, c.recipient, c.email, c.permission);
  return pg_temp.listed(pg_temp.fid(91003));
end;
$$;
select is(pg_temp.listed_with(c), c.expected, 'both readers follow ' || c.label)
  from share_cases c;

-- The share is read for the task user, so a service caller gets the same rows.
select pg_temp.with_share(pg_temp.fid(91022), pg_temp.fid(91003), null, 'view');
select pg_temp.act_as('service_role', null);
select is(
  (select array_agg(task_id) from public.get_user_accessible_tasks(pg_temp.fid(91003))),
  array[pg_temp.fid(91042)], 'service role reads accessible tasks of a shared board');
select is(
  (select array_agg(task_id) from public.get_user_tasks_with_relations(pg_temp.fid(91003))),
  array[pg_temp.fid(91042)], 'service role reads task relations of a shared board');
select pg_temp.reset_actor();

-- Labels and projects belong to the workspace.
select pg_temp.act_as('authenticated', pg_temp.fid(91003));
select is(
  (select array[labels_data, projects_data]
   from public.get_user_tasks_with_relations(pg_temp.fid(91003))),
  array['[]'::jsonb, '[]'::jsonb],
  'a board share leaves workspace labels and projects out');
select is(
  (select count(*) from (
    select task_id from public.get_user_tasks_with_relations(
      pg_temp.fid(91003), null, p_filter_label_ids => array[pg_temp.fid(91071)])
    union all
    select task_id from public.get_user_tasks_with_relations(
      pg_temp.fid(91003), null, p_filter_project_ids => array[pg_temp.fid(91072)])) listed),
  0::bigint, 'label and project filters need the workspace');
select pg_temp.reset_actor();
select pg_temp.act_as('authenticated', pg_temp.fid(91004));
select is(
  (select array[jsonb_array_length(labels_data), jsonb_array_length(projects_data)]
   from public.get_user_tasks_with_relations(pg_temp.fid(91004))),
  array[1, 1], 'a workspace guest keeps labels and projects');
select pg_temp.reset_actor();

-- An unassigned task on the shared board is not listed, unless the user
-- placed it on their own personal board.
insert into public.workspace_boards (id, ws_id, name, creator_id) values
  (pg_temp.fid(91026), pg_temp.personal(pg_temp.fid(91003)), 'Synthetic placement board', pg_temp.fid(91003));
insert into public.task_user_overrides (task_id, user_id, personal_board_id)
  values (pg_temp.fid(91045), pg_temp.fid(91003), pg_temp.fid(91026));
select pg_temp.act_as('authenticated', pg_temp.fid(91003));
select is(
  (select array_agg(task_id order by task_id)
   from public.get_user_tasks_with_relations(pg_temp.fid(91003))),
  array[pg_temp.fid(91042), pg_temp.fid(91045)],
  'a placed task of a shared board is listed');
select pg_temp.reset_actor();
select pg_temp.with_share(null, null, null, null);
select is(pg_temp.listed(pg_temp.fid(91003)), null,
  'neither an assignment nor a placement lists a task on its own');

-- An unconfirmed email matches no share.
select pg_temp.with_share(pg_temp.fid(91022), null, 'synthetic-91003@example.test', 'edit');
update auth.users set email_confirmed_at = null where id = pg_temp.fid(91003);
select is(pg_temp.listed(pg_temp.fid(91003)), null,
  'an email-only share needs a confirmed email');

-- A shared board in someone else's personal workspace. User 91002 is assigned
-- to a task there and holds a legacy member row, which does not count.
select pg_temp.with_share(null, null, null, null);
select is(pg_temp.listed(pg_temp.fid(91002)),
  array[pg_temp.fid(91043), pg_temp.fid(91044)],
  'a member row in someone else''s personal workspace lists nothing');
select pg_temp.with_share(pg_temp.fid(91021), pg_temp.fid(91002), null, 'view');
select is(pg_temp.listed(pg_temp.fid(91002)),
  array[pg_temp.fid(91041), pg_temp.fid(91043), pg_temp.fid(91044)],
  'a share lists an assigned task in someone else''s personal workspace');

-- A deleted board ends every share on it.
update public.workspace_boards set deleted_at = now() where id = pg_temp.fid(91021);
select is(pg_temp.listed(pg_temp.fid(91002)),
  array[pg_temp.fid(91043), pg_temp.fid(91044)],
  'a share on a deleted board lists nothing');

select * from finish();
rollback;
