-- Office item roles and workspace membership: a member's item roles end with
-- the membership and are archived; a creator is item admin only when they
-- manage the destination; the backfill keeps invited outsiders' items.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- 01 owner/creator of A and B, 02 leaver, 03 invited outsider,
-- 04 member without manage_documents, 05 departed creator (backfill).
insert into auth.users (id, email) values
  ('7f300000-0000-4000-8000-000000000001', 'office-roles-owner@example.test'),
  ('7f300000-0000-4000-8000-000000000002', 'office-roles-leaver@example.test'),
  ('7f300000-0000-4000-8000-000000000003', 'office-roles-outsider@example.test'),
  ('7f300000-0000-4000-8000-000000000004', 'office-roles-plain@example.test'),
  ('7f300000-0000-4000-8000-000000000005', 'office-roles-departed@example.test');
insert into public.users (id)
select id from auth.users where id::text like '7f300000-%'
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id) values
  ('7f300000-0000-4000-8000-000000000010', 'Office Roles A', '7f300000-0000-4000-8000-000000000001'),
  ('7f300000-0000-4000-8000-000000000020', 'Office Roles B', '7f300000-0000-4000-8000-000000000001');
insert into public.workspace_members (ws_id, user_id, type) values
  ('7f300000-0000-4000-8000-000000000010', '7f300000-0000-4000-8000-000000000001', 'MEMBER'),
  ('7f300000-0000-4000-8000-000000000020', '7f300000-0000-4000-8000-000000000001', 'MEMBER'),
  ('7f300000-0000-4000-8000-000000000010', '7f300000-0000-4000-8000-000000000002', 'MEMBER'),
  ('7f300000-0000-4000-8000-000000000020', '7f300000-0000-4000-8000-000000000002', 'MEMBER'),
  ('7f300000-0000-4000-8000-000000000010', '7f300000-0000-4000-8000-000000000004', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

create temporary table fixture (name text primary key, id uuid);
grant all on fixture to service_role;
create function pg_temp.item(p_name text) returns uuid language sql
  as $$ select id from fixture where name = p_name $$;
create function pg_temp.role_of(p_name text, p_user text) returns text language sql
  as $$
    select role from private.office_item_members
    where item_id = pg_temp.item(p_name)
      and user_id = ('7f300000-0000-4000-8000-0000000000' || p_user)::uuid
  $$;

-- Privileges -----------------------------------------------------------------
select ok(
  (select relrowsecurity from pg_class
   where oid = 'private.office_item_role_revocations'::regclass),
  'the revocation archive has row level security'
);
select ok(
  not exists (
    select from unnest(array['anon', 'authenticated', 'authenticator']) r(role_name)
    where has_table_privilege(r.role_name, 'private.office_item_role_revocations',
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  ), 'client roles cannot touch the revocation archive'
);
select ok(
  has_table_privilege('service_role', 'private.office_item_role_revocations', 'SELECT')
  and not has_table_privilege('service_role', 'private.office_item_role_revocations',
    'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
  'the service role only reads the revocation archive'
);
select ok(
  not exists (
    select from unnest(array['anon', 'authenticated', 'authenticator', 'service_role']) r(role_name)
    cross join unnest(array[
      'private.office_revoke_departed_member_roles()',
      'private.office_backfill_departed_creator_roles()'
    ]) f(signature)
    where has_function_privilege(r.role_name, f.signature, 'EXECUTE')
  ), 'no role can call the trigger or backfill functions'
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

-- Creator roles --------------------------------------------------------------
set local role service_role;
insert into fixture
select 'root folder', id from private.office_create_item(
  '7f300000-0000-4000-8000-000000000010', 'folder', null, 'Root folder', null, 1, 'workspace',
  '7f300000-0000-4000-8000-000000000001');
insert into fixture
select 'quiet folder', id from private.office_create_item(
  '7f300000-0000-4000-8000-000000000010', 'folder', null, 'Quiet folder', null, 1, 'workspace',
  '7f300000-0000-4000-8000-000000000001');
insert into fixture
select 'B folder', id from private.office_create_item(
  '7f300000-0000-4000-8000-000000000020', 'folder', null, 'B folder', null, 1, 'workspace',
  '7f300000-0000-4000-8000-000000000001');
insert into private.office_item_members (item_id, user_id, role) values
  (pg_temp.item('root folder'), '7f300000-0000-4000-8000-000000000003', 'editor'),
  (pg_temp.item('root folder'), '7f300000-0000-4000-8000-000000000004', 'editor'),
  (pg_temp.item('root folder'), '7f300000-0000-4000-8000-000000000002', 'editor'),
  (pg_temp.item('B folder'), '7f300000-0000-4000-8000-000000000002', 'editor');
insert into fixture
select 'leaver doc A', id from private.office_create_item(
  '7f300000-0000-4000-8000-000000000010', 'doc', pg_temp.item('root folder'), 'Leaver doc A',
  '{}'::jsonb, 1, 'workspace', '7f300000-0000-4000-8000-000000000002');
insert into fixture
select 'leaver doc B', id from private.office_create_item(
  '7f300000-0000-4000-8000-000000000020', 'doc', pg_temp.item('B folder'), 'Leaver doc B',
  '{}'::jsonb, 1, 'workspace', '7f300000-0000-4000-8000-000000000002');
reset role;

select is(pg_temp.role_of('root folder', '01'), 'admin',
  'a workspace manager creating at the root becomes admin');
select is(
  public.has_workspace_permission('7f300000-0000-4000-8000-000000000010',
    '7f300000-0000-4000-8000-000000000004', 'manage_documents'),
  false, 'fixture: the plain member does not manage documents'
);

set local role service_role;
insert into fixture
select 'outsider doc', id from private.office_create_item(
  '7f300000-0000-4000-8000-000000000010', 'doc', pg_temp.item('root folder'), 'Outsider doc',
  '{}'::jsonb, 1, 'restricted', '7f300000-0000-4000-8000-000000000003');
insert into fixture
select 'plain doc', id from private.office_create_item(
  '7f300000-0000-4000-8000-000000000010', 'doc', pg_temp.item('root folder'), 'Plain doc',
  '{}'::jsonb, 1, 'workspace', '7f300000-0000-4000-8000-000000000004');
reset role;

select is(pg_temp.role_of('outsider doc', '03'), 'editor',
  'an outsider folder editor becomes editor, not admin, of what they create');
select is(pg_temp.role_of('plain doc', '04'), 'editor',
  'a member folder editor without manage_documents becomes editor');

set local role service_role;
select throws_ok(
  $$select private.office_create_item('7f300000-0000-4000-8000-000000000010', 'doc',
    pg_temp.item('root folder'), 'Published', '{}'::jsonb, 1, 'public',
    '7f300000-0000-4000-8000-000000000003')$$,
  '42501', 'Sharing beyond the workspace requires managing the destination',
  'a folder editor cannot create a public item'
);
select throws_ok(
  $$select private.office_create_item('7f300000-0000-4000-8000-000000000010', 'doc',
    pg_temp.item('root folder'), 'Signed in', '{}'::jsonb, 1, 'authenticated',
    '7f300000-0000-4000-8000-000000000004')$$,
  '42501', 'Sharing beyond the workspace requires managing the destination',
  'a member folder editor cannot create an item for every signed-in account'
);
select throws_ok(
  $$select private.office_create_item('7f300000-0000-4000-8000-000000000010', 'doc',
    null, 'Stray', '{}'::jsonb, 1, 'workspace', '7f300000-0000-4000-8000-000000000005')$$,
  '42501', 'Office creator has no access to the destination',
  'a non-member without a folder role cannot create'
);
select throws_ok(
  $$select private.office_create_item('7f300000-0000-4000-8000-000000000010', 'doc',
    null, 'Plain root', '{}'::jsonb, 1, 'workspace', '7f300000-0000-4000-8000-000000000004')$$,
  '42501', 'Office creator has no access to the destination',
  'a member without manage_documents cannot create at the root'
);
select throws_ok(
  $$select private.office_create_item('7f300000-0000-4000-8000-000000000010', 'doc',
    null, 'Plain public root', '{}'::jsonb, 1, 'public', '7f300000-0000-4000-8000-000000000004')$$,
  '42501', 'Office creator has no access to the destination',
  'a member without manage_documents cannot create a public item at the root'
);
select throws_ok(
  $$select private.office_create_item('7f300000-0000-4000-8000-000000000010', 'doc',
    pg_temp.item('quiet folder'), 'No role', '{}'::jsonb, 1, 'public',
    '7f300000-0000-4000-8000-000000000004')$$,
  '42501', 'Office creator has no access to the destination',
  'a member without a folder role cannot create in that folder'
);
insert into private.office_item_members (item_id, user_id, role)
values (pg_temp.item('quiet folder'), '7f300000-0000-4000-8000-000000000004', 'viewer');
select throws_ok(
  $$select private.office_create_item('7f300000-0000-4000-8000-000000000010', 'doc',
    pg_temp.item('quiet folder'), 'Viewer', '{}'::jsonb, 1, 'workspace',
    '7f300000-0000-4000-8000-000000000004')$$,
  '42501', 'Office creator has no access to the destination',
  'a folder viewer cannot create in that folder'
);
select throws_ok(
  $$select private.office_create_item('7f300000-0000-4000-8000-000000000020', 'doc',
    pg_temp.item('root folder'), 'Elsewhere', '{}'::jsonb, 1, 'workspace',
    '7f300000-0000-4000-8000-000000000003')$$,
  '42501', 'Office creator has no access to the destination',
  'a folder role does not count toward another workspace'
);
select lives_ok(
  $$select private.office_create_item('7f300000-0000-4000-8000-000000000010', 'doc',
    pg_temp.item('root folder'), 'Manager public', '{}'::jsonb, 1, 'public',
    '7f300000-0000-4000-8000-000000000001')$$,
  'a folder admin may create a public item'
);
reset role;

-- Membership ends ------------------------------------------------------------
-- The leaver's root doc carries an admin role, as creators received before
-- this migration.
update private.office_item_members set role = 'admin'
where item_id = pg_temp.item('leaver doc A')
  and user_id = '7f300000-0000-4000-8000-000000000002';
delete from public.workspace_members
where ws_id = '7f300000-0000-4000-8000-000000000010'
  and user_id = '7f300000-0000-4000-8000-000000000002';

select is(pg_temp.role_of('leaver doc A', '02'), null,
  'leaving a workspace ends the creator admin role there');
select is(pg_temp.role_of('root folder', '02'), null,
  'leaving a workspace ends explicit roles there');
select is(pg_temp.role_of('leaver doc B', '02'), 'editor',
  'roles in a workspace the leaver still belongs to are kept');
select is(pg_temp.role_of('root folder', '03'), 'editor',
  'an invited outsider keeps their role');
select is(
  (select array_agg(role || ':' || reason order by role)
   from private.office_item_role_revocations
   where user_id = '7f300000-0000-4000-8000-000000000002'),
  array['admin:membership_ended', 'editor:membership_ended'],
  'each ended role is archived with its role and reason'
);

-- Demotion to guest, made by a trusted server as member type changes require.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update public.workspace_members set type = 'GUEST'
where ws_id = '7f300000-0000-4000-8000-000000000010'
  and user_id = '7f300000-0000-4000-8000-000000000004';
select is(
  (select count(*)::int from private.office_item_members
   where user_id = '7f300000-0000-4000-8000-000000000004'),
  0, 'a member demoted to guest loses item roles'
);

-- An explicit invitation of a guest survives guest-only changes.
set local role service_role;
insert into private.office_item_members (item_id, user_id, role)
values (pg_temp.item('root folder'), '7f300000-0000-4000-8000-000000000004', 'viewer');
reset role;
update public.workspace_members set type = 'GUEST'
where ws_id = '7f300000-0000-4000-8000-000000000010'
  and user_id = '7f300000-0000-4000-8000-000000000004';
delete from public.workspace_members
where ws_id = '7f300000-0000-4000-8000-000000000010'
  and user_id = '7f300000-0000-4000-8000-000000000004';
select is(pg_temp.role_of('root folder', '04'), 'viewer',
  'guest changes and guest removal keep an explicit invitation');

-- Moving a membership row to another workspace ends roles in the old one.
insert into public.workspace_members (ws_id, user_id, type) values
  ('7f300000-0000-4000-8000-000000000010', '7f300000-0000-4000-8000-000000000005', 'MEMBER');
set local role service_role;
insert into private.office_item_members (item_id, user_id, role)
values (pg_temp.item('root folder'), '7f300000-0000-4000-8000-000000000005', 'editor');
insert into fixture
select 'mover doc', id from private.office_create_item(
  '7f300000-0000-4000-8000-000000000010', 'doc', pg_temp.item('root folder'), 'Mover doc',
  '{}'::jsonb, 1, 'workspace', '7f300000-0000-4000-8000-000000000005');
reset role;
select is(pg_temp.role_of('mover doc', '05'), 'editor', 'fixture: the mover holds a role');
update public.workspace_members set ws_id = '7f300000-0000-4000-8000-000000000020'
where ws_id = '7f300000-0000-4000-8000-000000000010'
  and user_id = '7f300000-0000-4000-8000-000000000005';
select is(pg_temp.role_of('mover doc', '05'), null,
  'moving a membership to another workspace ends roles in the old one');

-- Rejoining grants nothing by itself.
insert into public.workspace_members (ws_id, user_id, type) values
  ('7f300000-0000-4000-8000-000000000010', '7f300000-0000-4000-8000-000000000002', 'MEMBER');
select is(pg_temp.role_of('leaver doc A', '02'), null, 'rejoining does not restore ended roles');

-- Backfill -------------------------------------------------------------------
-- Rows written as they were before this migration: a departed creator's admin
-- roles on a root folder and on a doc inside it, and an invited outsider's
-- admin role on a doc they created inside a folder they were invited to.
set local role service_role;
insert into private.office_items (id, ws_id, kind, parent_id, title, created_by)
values ('7f300000-0000-4000-8000-0000000000a1', '7f300000-0000-4000-8000-000000000010',
  'folder', null, 'Departed folder', '7f300000-0000-4000-8000-000000000005');
insert into private.office_items (id, ws_id, kind, parent_id, title, content, content_schema, created_by)
values
  ('7f300000-0000-4000-8000-0000000000a2', '7f300000-0000-4000-8000-000000000010',
   'doc', '7f300000-0000-4000-8000-0000000000a1', 'Departed nested doc', '{}'::jsonb, 'doc',
   '7f300000-0000-4000-8000-000000000005'),
  ('7f300000-0000-4000-8000-0000000000a3', '7f300000-0000-4000-8000-000000000010',
   'doc', pg_temp.item('root folder'), 'Outsider legacy doc', '{}'::jsonb, 'doc',
   '7f300000-0000-4000-8000-000000000003');
insert into private.office_item_members (item_id, user_id, role) values
  ('7f300000-0000-4000-8000-0000000000a1', '7f300000-0000-4000-8000-000000000005', 'admin'),
  ('7f300000-0000-4000-8000-0000000000a2', '7f300000-0000-4000-8000-000000000005', 'admin'),
  ('7f300000-0000-4000-8000-0000000000a3', '7f300000-0000-4000-8000-000000000003', 'admin');
reset role;

select ok(private.office_backfill_departed_creator_roles() >= 2,
  'the backfill removes departed creator rows');
select is(
  (select count(*)::int from private.office_item_members
   where user_id = '7f300000-0000-4000-8000-000000000005'
     and item_id in ('7f300000-0000-4000-8000-0000000000a1', '7f300000-0000-4000-8000-0000000000a2')),
  0, 'no departed creator row remains'
);
select is(
  (select role from private.office_item_members
   where item_id = '7f300000-0000-4000-8000-0000000000a3'
     and user_id = '7f300000-0000-4000-8000-000000000003'),
  'admin', 'an invited outsider who created inside their folder keeps the role'
);
select is(
  (select count(*)::int from private.office_item_role_revocations
   where reason = 'departed_creator_backfill'
     and user_id = '7f300000-0000-4000-8000-000000000005'),
  2, 'every backfilled row is archived, nested ones included'
);
select is(private.office_backfill_departed_creator_roles(), 0, 'the backfill is idempotent');

-- Cascades -------------------------------------------------------------------
select lives_ok(
  $$delete from public.workspaces where id = '7f300000-0000-4000-8000-000000000020'$$,
  'deleting a workspace with item roles succeeds'
);
select is(
  (select count(*)::int from private.office_item_role_revocations r
   where r.user_id = '7f300000-0000-4000-8000-000000000002'),
  2, 'a workspace delete archives nothing for items it removes'
);
select lives_ok(
  $$delete from auth.users where id = '7f300000-0000-4000-8000-000000000003'$$,
  'deleting an account with item roles succeeds'
);
-- A member account delete removes the membership and the roles in one cascade;
-- nothing is archived for an account that no longer exists.
insert into private.office_item_members (item_id, user_id, role)
values (pg_temp.item('root folder'), '7f300000-0000-4000-8000-000000000002', 'editor');
select lives_ok(
  $$delete from auth.users where id = '7f300000-0000-4000-8000-000000000002'$$,
  'deleting a member account with item roles succeeds'
);
select is(
  (select count(*)::int from private.office_item_members
   where user_id = '7f300000-0000-4000-8000-000000000002'),
  0, 'a deleted member keeps no item roles'
);

select * from finish();
rollback;
