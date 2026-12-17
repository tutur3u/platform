-- Office item creation under a restricted folder: manage_documents counts at
-- the root and under folders that are not restricted; inside a restricted
-- folder the creator needs that folder's editor or admin role.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- 01 workspace creator who manages documents, 02 member without
-- manage_documents.
insert into auth.users (id, email) values
  ('7f310000-0000-4000-8000-000000000001', 'office-restricted-manager@example.test'),
  ('7f310000-0000-4000-8000-000000000002', 'office-restricted-plain@example.test');
insert into public.users (id)
select id from auth.users where id::text like '7f310000-%'
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id) values
  ('7f310000-0000-4000-8000-000000000010', 'Office Restricted', '7f310000-0000-4000-8000-000000000001');
insert into public.workspace_members (ws_id, user_id, type) values
  ('7f310000-0000-4000-8000-000000000010', '7f310000-0000-4000-8000-000000000001', 'MEMBER'),
  ('7f310000-0000-4000-8000-000000000010', '7f310000-0000-4000-8000-000000000002', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

create temporary table fixture (name text primary key, id uuid);
grant all on fixture to service_role;
create function pg_temp.item(p_name text) returns uuid language sql
  as $$ select id from fixture where name = p_name $$;
create function pg_temp.role_of(p_name text, p_user text) returns text language sql
  as $$
    select role from private.office_item_members
    where item_id = pg_temp.item(p_name)
      and user_id = ('7f310000-0000-4000-8000-0000000000' || p_user)::uuid
  $$;
-- Sets (or with null removes) a user's role on a fixture item.
create function pg_temp.set_role(p_name text, p_user text, p_role text) returns void
  language sql as $$
    delete from private.office_item_members
    where item_id = pg_temp.item(p_name)
      and user_id = ('7f310000-0000-4000-8000-0000000000' || p_user)::uuid;
    insert into private.office_item_members (item_id, user_id, role)
    select pg_temp.item(p_name), ('7f310000-0000-4000-8000-0000000000' || p_user)::uuid, p_role
    where p_role is not null;
  $$;
-- Creates an item as the given user, as the service role does for Web and Meet.
create function pg_temp.create_as(
  p_user text, p_name text, p_kind text, p_parent text, p_visibility text
) returns uuid language plpgsql as $$
declare
  v_id uuid;
begin
  select id into v_id from private.office_create_item(
    '7f310000-0000-4000-8000-000000000010', p_kind, pg_temp.item(p_parent), p_name,
    case when p_kind = 'folder' then null else '{}'::jsonb end, 1, p_visibility,
    ('7f310000-0000-4000-8000-0000000000' || p_user)::uuid);
  insert into fixture values (p_name, v_id);
  return v_id;
end;
$$;

-- Function contract ----------------------------------------------------------
select is(
  (select array[pg_get_userbyid(proowner)::text, prosecdef::text, array_to_string(proconfig, ',')]
   from pg_proc
   where oid = 'private.office_create_item(uuid,text,uuid,text,jsonb,integer,text,uuid)'::regprocedure),
  array['postgres', 'false', 'search_path=""'],
  'office_create_item keeps its owner, security invoker and empty search_path'
);
select ok(
  not exists (
    select from unnest(array['anon', 'authenticated', 'authenticator']) r(role_name)
    where has_function_privilege(r.role_name,
      'private.office_create_item(uuid,text,uuid,text,jsonb,integer,text,uuid)', 'EXECUTE')
  ) and has_function_privilege('service_role',
      'private.office_create_item(uuid,text,uuid,text,jsonb,integer,text,uuid)', 'EXECUTE'),
  'only the service role creates items'
);
select is(
  public.has_workspace_permission('7f310000-0000-4000-8000-000000000010',
    '7f310000-0000-4000-8000-000000000001', 'manage_documents'),
  true, 'fixture: the manager manages documents'
);
select is(
  public.has_workspace_permission('7f310000-0000-4000-8000-000000000010',
    '7f310000-0000-4000-8000-000000000002', 'manage_documents'),
  false, 'fixture: the plain member does not manage documents'
);

-- Folders, all created at the root by the manager ----------------------------
set local role service_role;
do $$
begin
  perform pg_temp.create_as('01', 'open folder', 'folder', null, 'workspace');
  perform pg_temp.create_as('01', 'closed none', 'folder', null, 'restricted');
  perform pg_temp.create_as('01', 'closed viewer', 'folder', null, 'restricted');
  perform pg_temp.create_as('01', 'closed editor', 'folder', null, 'restricted');
  perform pg_temp.create_as('01', 'closed admin', 'folder', null, 'restricted');
  perform pg_temp.create_as('01', 'closed outer', 'folder', null, 'restricted');
  perform pg_temp.create_as('01', 'closed inner', 'folder', 'closed outer', 'restricted');
  perform pg_temp.create_as('01', 'open inner', 'folder', 'closed outer', 'workspace');
  perform pg_temp.create_as('01', 'turning folder', 'folder', null, 'workspace');
end;
$$;
reset role;

select is(pg_temp.role_of('closed admin', '01'), 'admin',
  'a manager creating a restricted folder at the root becomes its admin');
select is(pg_temp.role_of('closed inner', '01'), 'admin',
  'the admin of a restricted folder becomes admin of a folder created inside it');
do $$
begin
  perform pg_temp.set_role('open folder', '01', null);
  perform pg_temp.set_role('closed none', '01', null);
  perform pg_temp.set_role('closed viewer', '01', 'viewer');
  perform pg_temp.set_role('closed editor', '01', 'editor');
  perform pg_temp.set_role('closed inner', '01', null);
  perform pg_temp.set_role('open inner', '01', null);
  perform pg_temp.set_role('turning folder', '01', null);
  perform pg_temp.set_role('closed editor', '02', 'editor');
end;
$$;

-- The root and folders that are not restricted are unchanged -----------------
set local role service_role;
select lives_ok(
  $$select pg_temp.create_as('01', 'root doc', 'doc', null, 'workspace')$$,
  'a manager may create at the root'
);
select lives_ok(
  $$select pg_temp.create_as('01', 'open doc', 'doc', 'open folder', 'public')$$,
  'a manager may create a public item in a workspace folder without a role there'
);
reset role;
select is(pg_temp.role_of('root doc', '01'), 'admin',
  'a manager creating at the root becomes admin');
select is(pg_temp.role_of('open doc', '01'), 'admin',
  'a manager without a role in a workspace folder still manages what they create there');

-- Restricted folders ---------------------------------------------------------
set local role service_role;
select throws_ok(
  $$select pg_temp.create_as('01', 'none doc', 'doc', 'closed none', 'workspace')$$,
  '42501', 'Office creator has no access to the destination',
  'a manager without a role cannot create in a restricted folder'
);
select throws_ok(
  $$select pg_temp.create_as('01', 'viewer doc', 'doc', 'closed viewer', 'workspace')$$,
  '42501', 'Office creator has no access to the destination',
  'a manager who only views a restricted folder cannot create in it'
);
select lives_ok(
  $$select pg_temp.create_as('01', 'editor doc', 'doc', 'closed editor', 'restricted')$$,
  'a manager who edits a restricted folder may create in it'
);
select throws_ok(
  $$select pg_temp.create_as('01', 'editor public', 'doc', 'closed editor', 'public')$$,
  '42501', 'Sharing beyond the workspace requires managing the destination',
  'a manager who edits a restricted folder cannot create a public item in it'
);
select throws_ok(
  $$select pg_temp.create_as('01', 'editor signed in', 'doc', 'closed editor', 'authenticated')$$,
  '42501', 'Sharing beyond the workspace requires managing the destination',
  'a manager who edits a restricted folder cannot create an item for every signed-in account'
);
select lives_ok(
  $$select pg_temp.create_as('02', 'plain editor doc', 'doc', 'closed editor', 'workspace')$$,
  'a member who edits a restricted folder may create in it'
);
select lives_ok(
  $$select pg_temp.create_as('01', 'admin doc', 'doc', 'closed admin', 'public')$$,
  'the admin of a restricted folder may create a public item in it'
);
reset role;
select is(pg_temp.role_of('editor doc', '01'), 'editor',
  'a manager who edits a restricted folder becomes editor, not admin, of what they create');
select is(pg_temp.role_of('plain editor doc', '02'), 'editor',
  'a folder editor without manage_documents still becomes editor');
select is(pg_temp.role_of('admin doc', '01'), 'admin',
  'the admin of a restricted folder may create a public item and administers it');

-- Nested folders: each folder's own visibility and the creator's role in it
-- decide, as for opening the folder.
set local role service_role;
select throws_ok(
  $$select pg_temp.create_as('01', 'inner none doc', 'doc', 'closed inner', 'workspace')$$,
  '42501', 'Office creator has no access to the destination',
  'admin of the outer folder without a role in a nested restricted folder cannot create in it'
);
reset role;
do $$
begin
  perform pg_temp.set_role('closed outer', '01', null);
  perform pg_temp.set_role('closed inner', '01', 'editor');
end;
$$;
set local role service_role;
select lives_ok(
  $$select pg_temp.create_as('01', 'inner editor doc', 'doc', 'closed inner', 'workspace')$$,
  'an editor of a nested restricted folder may create in it'
);
select lives_ok(
  $$select pg_temp.create_as('01', 'open inner doc', 'doc', 'open inner', 'workspace')$$,
  'a manager may create in a workspace folder inside a restricted folder'
);
reset role;
select is(pg_temp.role_of('inner editor doc', '01'), 'editor',
  'an editor of a nested restricted folder becomes editor of what they create');
select is(pg_temp.role_of('open inner doc', '01'), 'admin',
  'a workspace folder inside a restricted folder follows its own visibility');

-- A folder that turns restricted ---------------------------------------------
update private.office_items set visibility = 'restricted'
where id = pg_temp.item('turning folder');
set local role service_role;
select throws_ok(
  $$select pg_temp.create_as('01', 'turned doc', 'doc', 'turning folder', 'workspace')$$,
  '42501', 'Office creator has no access to the destination',
  'once a folder is restricted, a manager without a role cannot create in it'
);
reset role;

select * from finish();
rollback;
