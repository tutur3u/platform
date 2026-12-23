-- Direct reads of contacts and attendance need the same permissions as the
-- API, people keep reading their own contact, and only the server writes.
-- Migration: 20261223060010_contacts_read_permissions.sql
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(39);

create function pg_temp.fid(n integer) returns uuid
language sql immutable as $$
  select ('c2230000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.act_as(n integer) returns text
language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.fid(n), 'role', 'authenticated', 'aal', 'aal2')::text, true)
$$;

-- 1 creator, 2 both contact permissions, 3 public only, 4 private only,
-- 5 plain member with an own contact, 6 roster editor, 7 attendance checker,
-- 8 guest whose role holds both contact permissions and attendance, 9 creator
-- of another workspace.
select set_config('request.jwt.claims', '{}', true);
insert into auth.users (id, raw_app_meta_data)
select pg_temp.fid(n), '{}' from generate_series(1, 9) as n;
insert into public.users (id)
select pg_temp.fid(n) from generate_series(1, 9) as n
on conflict do nothing;

insert into public.workspaces (id, name, creator_id, personal) values
  (pg_temp.fid(10), 'Contact permissions', pg_temp.fid(1), false),
  (pg_temp.fid(19), 'Other workspace', pg_temp.fid(9), false);
insert into public.workspace_members (ws_id, user_id, type)
select pg_temp.fid(10), pg_temp.fid(n), 'MEMBER' from generate_series(1, 7) as n
on conflict (ws_id, user_id) do update set type = excluded.type;
insert into public.workspace_members (ws_id, user_id, type)
values (pg_temp.fid(10), pg_temp.fid(8), 'GUEST')
on conflict (ws_id, user_id) do update set type = excluded.type;
update public.workspace_default_permissions set enabled = false
where ws_id = pg_temp.fid(10);

insert into public.workspace_users (id, ws_id, display_name, email, national_id) values
  (pg_temp.fid(20), pg_temp.fid(10), 'Learner', 'learner@example.invalid', 'synthetic-id'),
  (pg_temp.fid(21), pg_temp.fid(10), 'Own contact', 'own@example.invalid', null),
  (pg_temp.fid(29), pg_temp.fid(19), 'Foreign contact', 'foreign@example.invalid', null);
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.fid(10), pg_temp.fid(5), pg_temp.fid(21))
on conflict (platform_user_id, ws_id) do update
  set virtual_user_id = excluded.virtual_user_id;

insert into public.workspace_roles (id, ws_id, name)
select pg_temp.fid(30 + n), pg_temp.fid(10), 'Role ' || n
from unnest(array[2, 3, 4, 6, 7, 8]) as n;
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  (pg_temp.fid(32), pg_temp.fid(10), 'view_users_public_info', true),
  (pg_temp.fid(32), pg_temp.fid(10), 'view_users_private_info', true),
  (pg_temp.fid(33), pg_temp.fid(10), 'view_users_public_info', true),
  (pg_temp.fid(34), pg_temp.fid(10), 'view_users_private_info', true),
  (pg_temp.fid(36), pg_temp.fid(10), 'update_user_groups', true),
  (pg_temp.fid(37), pg_temp.fid(10), 'check_user_attendance', true),
  (pg_temp.fid(38), pg_temp.fid(10), 'view_users_public_info', true),
  (pg_temp.fid(38), pg_temp.fid(10), 'view_users_private_info', true),
  (pg_temp.fid(38), pg_temp.fid(10), 'check_user_attendance', true);
-- Guests cannot be given a role. The row for 8 stands for one left behind.
alter table public.workspace_role_members disable trigger guard_role_member_requires_membership;
insert into public.workspace_role_members (role_id, user_id)
select pg_temp.fid(30 + n), pg_temp.fid(n) from unnest(array[2, 3, 4, 6, 7, 8]) as n;
alter table public.workspace_role_members enable trigger guard_role_member_requires_membership;

insert into public.workspace_user_groups (id, ws_id, name, is_course_published)
values (pg_temp.fid(40), pg_temp.fid(10), 'Class', false);
insert into public.workspace_user_groups_users (group_id, user_id, role)
values (pg_temp.fid(40), pg_temp.fid(20), 'STUDENT');
insert into public.user_group_attendance (group_id, user_id, date, status)
values (pg_temp.fid(40), pg_temp.fid(20), '2026-12-01', 'PRESENT');

-- Privileges
select ok(not has_table_privilege('authenticated', 'public.workspace_users', privilege),
  'authenticated cannot ' || privilege || ' contacts')
from unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege;
select ok(not has_table_privilege('anon', 'public.workspace_users', privilege),
  'anon cannot ' || privilege || ' contacts')
from unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege;
select ok(
  has_table_privilege('service_role', 'public.workspace_users', 'INSERT')
    and has_table_privilege('service_role', 'public.workspace_users', 'UPDATE')
    and has_table_privilege('service_role', 'public.workspace_users', 'DELETE'),
  'the server still writes contacts');
select ok(
  not has_function_privilege('anon', 'private.contact_in_member_workspace(uuid, uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'private.contact_in_member_workspace(uuid, uuid)', 'EXECUTE'),
  'only signed-in policy checks call the contact helper');

-- Refused without the permissions
set local role authenticated;
select pg_temp.act_as(5);
select is((select count(*) from public.workspace_users where id = pg_temp.fid(20)), 0::bigint,
  'a plain member cannot read a contact');
select is((select email from public.workspace_users where ws_id = pg_temp.fid(10)),
  'own@example.invalid', 'a plain member reads only their own contact');
select is((select count(*) from public.workspace_user_linked_users
  where ws_id = pg_temp.fid(10) and platform_user_id = pg_temp.fid(5)), 1::bigint,
  'a plain member still reads their own link');
select is((select count(*) from public.workspace_user_linked_users as l
  join public.workspace_users as c on c.id = l.virtual_user_id
  where l.platform_user_id = pg_temp.fid(5) and l.ws_id = pg_temp.fid(10)), 1::bigint,
  'a plain member still joins their link to their own contact');
select is((select count(*) from public.user_group_attendance), 0::bigint,
  'a plain member cannot read attendance');
select throws_ok($$update public.workspace_users set display_name = 'x'
  where id = pg_temp.fid(21)$$, '42501', null,
  'a member cannot edit even their own contact directly');
select throws_ok($$insert into public.workspace_users (ws_id, display_name)
  values (pg_temp.fid(10), 'x')$$, '42501', null, 'a member cannot add a contact directly');
select throws_ok($$delete from public.workspace_users where id = pg_temp.fid(20)$$,
  '42501', null, 'a member cannot delete a contact directly');
select throws_ok($$update public.user_group_attendance set status = 'ABSENT'$$,
  '42501', null, 'a member cannot change attendance directly');

select pg_temp.act_as(3);
select is((select count(*) from public.workspace_users where id = pg_temp.fid(20)), 0::bigint,
  'the public permission alone does not open the whole row');
select pg_temp.act_as(4);
select is((select count(*) from public.workspace_users where id = pg_temp.fid(20)), 0::bigint,
  'the private permission alone does not open the whole row');
select pg_temp.act_as(8);
select is((select count(*) from public.workspace_users where ws_id = pg_temp.fid(10)), 0::bigint,
  'a guest reads no contacts');
select is((select count(*) from public.user_group_attendance), 0::bigint,
  'a guest reads no attendance');
reset role;
select is(private.contact_in_member_workspace(pg_temp.fid(20), pg_temp.fid(10)), false,
  'the helper tells a guest nothing');
set local role authenticated;
select pg_temp.act_as(9);
select is((select count(*) from public.workspace_users where ws_id = pg_temp.fid(10)), 0::bigint,
  'a member of another workspace reads no contacts');
select is((select count(*) from public.user_group_attendance), 0::bigint,
  'the creator of another workspace reads no attendance here');
reset role;
select is(private.contact_in_member_workspace(pg_temp.fid(20), pg_temp.fid(10)), false,
  'the helper tells an outsider nothing');
set local role authenticated;

-- Still working with them
select pg_temp.act_as(2);
select is((select count(*) from public.workspace_users
  where id in (pg_temp.fid(20), pg_temp.fid(21))), 2::bigint,
  'both contact permissions open the contacts');
select is((select count(*) from public.user_group_attendance), 0::bigint,
  'the contact permissions do not open attendance');
select is((select count(*) from public.workspace_users where id = pg_temp.fid(29)), 0::bigint,
  'the permissions stop at the workspace');
select throws_ok($$update public.workspace_users set display_name = 'x'
  where id = pg_temp.fid(20)$$, '42501', null, 'reading does not include writing');
select pg_temp.act_as(1);
select is((select count(*) from public.workspace_users where id = pg_temp.fid(20)), 1::bigint,
  'the workspace creator reads contacts');

select pg_temp.act_as(7);
select is((select count(*) from public.user_group_attendance), 1::bigint,
  'the attendance permission reads attendance');
select is((select count(*) from public.workspace_users where id = pg_temp.fid(20)), 0::bigint,
  'the attendance permission does not open contacts');

-- Roster changes only confirm the contact, so they need no contact permission.
select pg_temp.act_as(6);
select lives_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.fid(40), pg_temp.fid(21), 'STUDENT')$$,
  'a roster editor without contact permissions still adds a learner');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.fid(40), pg_temp.fid(29), 'STUDENT')$$, '42501', null,
  'a roster editor cannot add a contact from another workspace');

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*) from public.workspace_users), 0::bigint, 'anon reads no contacts');
reset role;

-- Nothing else opens these tables
select is((select array_agg(policyname::text order by policyname) from pg_policies
  where schemaname = 'public' and tablename = 'workspace_users' and permissive = 'PERMISSIVE'),
  array['workspace_users_select_permitted'], 'contacts have one permissive policy');
select is((select array_agg(policyname::text order by policyname) from pg_policies
  where schemaname = 'public' and tablename = 'user_group_attendance' and permissive = 'PERMISSIVE'),
  array['user_group_attendance_select_permitted'], 'attendance has one permissive policy');

select * from finish();
rollback;
