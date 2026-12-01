-- Ordinary unpublished Contacts groups without workspace_course_modules or
-- course_tests allow update_user_groups to add and remove STUDENT members.
-- Teacher/manager assignments and any published or LMS course group require
-- creator-granted manage_courses across both RLS and the audited RPCs.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(59);

create function pg_temp.roster_id(n integer) returns uuid
language sql immutable as $$
  select ('c1990000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

create function pg_temp.roster_actor(n integer) returns text
language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.roster_id(n), 'role', 'authenticated', 'aal', 'aal2')::text, true)
$$;

-- Actors:
-- 1 = workspace creator
-- 2 = admin without manage_courses
-- 3 = member with update_user_groups only
-- 4 = delegated manage_courses holder (without update_user_groups)
-- 5 = plain member (neither permission)
select set_config('request.jwt.claims', '{}', true);
insert into auth.users (id, raw_app_meta_data)
select pg_temp.roster_id(n), '{}' from generate_series(1, 5) as n;
insert into public.users (id)
select pg_temp.roster_id(n) from generate_series(1, 5) as n
on conflict do nothing;

insert into public.workspaces (id, name, creator_id, personal) values
  (pg_temp.roster_id(10), 'Roster fixture', pg_temp.roster_id(1), false),
  (pg_temp.roster_id(19), 'Foreign workspace', pg_temp.roster_id(1), false);
insert into public.workspace_members (ws_id, user_id, type)
select pg_temp.roster_id(10), pg_temp.roster_id(n), 'MEMBER'
from generate_series(1, 5) as n
on conflict do nothing;

-- Contacts:
-- 11 = student A
-- 12 = student B
-- 13 = existing teacher in ordinary group
-- 14 = foreign workspace contact
insert into public.workspace_users (id, ws_id, display_name) values
  (pg_temp.roster_id(11), pg_temp.roster_id(10), 'Student A'),
  (pg_temp.roster_id(12), pg_temp.roster_id(10), 'Student B'),
  (pg_temp.roster_id(13), pg_temp.roster_id(10), 'Existing Teacher'),
  (pg_temp.roster_id(14), pg_temp.roster_id(19), 'Foreign Contact');

insert into public.workspace_roles (id, ws_id, name) values
  (pg_temp.roster_id(30), pg_temp.roster_id(10), 'Workspace Admins'),
  (pg_temp.roster_id(31), pg_temp.roster_id(10), 'Group Editors'),
  (pg_temp.roster_id(32), pg_temp.roster_id(10), 'Course Managers');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  (pg_temp.roster_id(30), pg_temp.roster_id(10), 'admin', true),
  (pg_temp.roster_id(31), pg_temp.roster_id(10), 'update_user_groups', true),
  (pg_temp.roster_id(32), pg_temp.roster_id(10), 'manage_courses', true);
insert into public.workspace_role_members (role_id, user_id) values
  (pg_temp.roster_id(30), pg_temp.roster_id(2)),
  (pg_temp.roster_id(31), pg_temp.roster_id(3)),
  (pg_temp.roster_id(32), pg_temp.roster_id(4));

-- Groups:
-- 20 = ordinary Contacts group (unpublished, no modules, no tests)
-- 21 = published course (is_course_published = true)
-- 22 = draft course with workspace_course_modules
-- 23 = draft course with course_tests
insert into public.workspace_user_groups (id, ws_id, name, is_course_published) values
  (pg_temp.roster_id(20), pg_temp.roster_id(10), 'Ordinary Class', false),
  (pg_temp.roster_id(21), pg_temp.roster_id(10), 'Published Course', true),
  (pg_temp.roster_id(22), pg_temp.roster_id(10), 'Module Course', false),
  (pg_temp.roster_id(23), pg_temp.roster_id(10), 'Test Course', false);

insert into public.workspace_course_module_groups (id, group_id, sort_key, title) values
  (pg_temp.roster_id(24), pg_temp.roster_id(22), 1, 'Unit 1'),
  (pg_temp.roster_id(27), pg_temp.roster_id(20), 1, 'Empty Target Unit');
insert into public.workspace_course_modules (id, group_id, module_group_id, sort_key, name) values
  (pg_temp.roster_id(25), pg_temp.roster_id(22), pg_temp.roster_id(24), 1, 'Lesson 1');
insert into public.course_tests (id, course_id, name) values
  (pg_temp.roster_id(26), pg_temp.roster_id(23), 'Midterm Test');

-- Seed an existing TEACHER in the ordinary group and STUDENTs in protected groups
insert into public.workspace_user_groups_users (group_id, user_id, role) values
  (pg_temp.roster_id(20), pg_temp.roster_id(13), 'TEACHER'),
  (pg_temp.roster_id(21), pg_temp.roster_id(11), 'STUDENT'),
  (pg_temp.roster_id(22), pg_temp.roster_id(11), 'STUDENT'),
  (pg_temp.roster_id(23), pg_temp.roster_id(11), 'STUDENT');

-- 1. Workspace creator: full access via RLS and RPCs
set local role authenticated;
select pg_temp.roster_actor(1);
select lives_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(21), pg_temp.roster_id(12), 'TEACHER')$$,
  'creator can add TEACHER directly to published course');
select results_eq($$with removed as (
  delete from public.workspace_user_groups_users
  where group_id = pg_temp.roster_id(21) and user_id = pg_temp.roster_id(12)
  returning user_id
) select count(*) from removed$$, $$select 1::bigint$$,
  'creator can remove TEACHER directly from published course');

-- 2. Admin without manage_courses: RLS matrix
select pg_temp.roster_actor(2);
select is(public.has_workspace_permission(pg_temp.roster_id(10), auth.uid(), 'update_user_groups'),
  true, 'admin without manage_courses has update_user_groups');
select is(public.has_workspace_permission(pg_temp.roster_id(10), auth.uid(), 'manage_courses'),
  false, 'admin does not imply manage_courses');
select lives_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(20), pg_temp.roster_id(11), 'STUDENT')$$,
  'admin without manage_courses can insert STUDENT in ordinary Contacts group');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(20), pg_temp.roster_id(12), 'TEACHER')$$,
  '42501', null, 'admin without manage_courses cannot insert TEACHER in ordinary Contacts group');
select throws_ok($$update public.workspace_user_groups_users set role = 'TEACHER'
  where group_id = pg_temp.roster_id(20) and user_id = pg_temp.roster_id(11)$$,
  '42501', null, 'admin without manage_courses cannot promote STUDENT to TEACHER');
select results_eq($$with changed as (
  update public.workspace_user_groups_users set role = 'STUDENT'
  where group_id = pg_temp.roster_id(20) and user_id = pg_temp.roster_id(13)
  returning user_id
) select count(*) from changed$$, $$select 0::bigint$$,
  'admin without manage_courses cannot demote existing TEACHER via RLS');
select results_eq($$with removed as (
  delete from public.workspace_user_groups_users
  where group_id = pg_temp.roster_id(20) and user_id = pg_temp.roster_id(13)
  returning user_id
) select count(*) from removed$$, $$select 0::bigint$$,
  'admin without manage_courses cannot delete existing TEACHER via RLS');
select results_eq($$with removed as (
  delete from public.workspace_user_groups_users
  where group_id = pg_temp.roster_id(20) and user_id = pg_temp.roster_id(11)
  returning user_id
) select count(*) from removed$$, $$select 1::bigint$$,
  'admin without manage_courses can delete STUDENT in ordinary Contacts group via RLS');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(21), pg_temp.roster_id(12), 'STUDENT')$$,
  '42501', null, 'admin without manage_courses cannot insert STUDENT into published course via RLS');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(22), pg_temp.roster_id(12), 'STUDENT')$$,
  '42501', null, 'admin without manage_courses cannot insert STUDENT into module-bearing course via RLS');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(23), pg_temp.roster_id(12), 'STUDENT')$$,
  '42501', null, 'admin without manage_courses cannot insert STUDENT into test-bearing course via RLS');
select results_eq($$with removed as (
  delete from public.workspace_user_groups_users
  where group_id = pg_temp.roster_id(21) and user_id = pg_temp.roster_id(11)
  returning user_id
) select count(*) from removed$$, $$select 0::bigint$$,
  'admin without manage_courses cannot delete STUDENT from published course via RLS');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(20), pg_temp.roster_id(13), 'STUDENT')
  on conflict (group_id, user_id) do update set role = excluded.role$$,
  '42501', null, 'admin without manage_courses cannot demote existing TEACHER via direct RLS ON CONFLICT DO UPDATE');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(20), pg_temp.roster_id(12), 'student')$$,
  '42501', null, 'admin without manage_courses cannot insert non-uppercase role via RLS');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(20), pg_temp.roster_id(12), '')$$,
  '42501', null, 'admin without manage_courses cannot insert empty-string role via RLS');
select lives_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(20), pg_temp.roster_id(12), 'STUDENT')$$,
  'admin without manage_courses inserts STUDENT for move-target test');
select throws_ok($$update public.workspace_user_groups_users set group_id = pg_temp.roster_id(21)
  where group_id = pg_temp.roster_id(20) and user_id = pg_temp.roster_id(12)$$,
  '42501', null, 'admin without manage_courses cannot move STUDENT into published course via RLS UPDATE');
select throws_ok($$update public.workspace_user_groups_users set group_id = pg_temp.roster_id(22)
  where group_id = pg_temp.roster_id(20) and user_id = pg_temp.roster_id(12)$$,
  '42501', null, 'admin without manage_courses cannot move STUDENT into module course via RLS UPDATE');
delete from public.workspace_user_groups_users
  where group_id = pg_temp.roster_id(20) and user_id = pg_temp.roster_id(12);
select results_eq($$with removed as (
  delete from public.workspace_course_modules
  where id = pg_temp.roster_id(25)
  returning id
) select count(*) from removed$$, $$select 0::bigint$$,
  'admin without manage_courses cannot delete workspace_course_modules to strip draft course protection');
select throws_ok($$update public.workspace_course_modules
  set group_id = pg_temp.roster_id(20)
  where id = pg_temp.roster_id(25)$$,
  '42501', null, 'admin without manage_courses cannot reparent workspace_course_modules out of a draft course');
select throws_ok($$update public.workspace_course_modules
  set group_id = pg_temp.roster_id(20), module_group_id = pg_temp.roster_id(27)
  where id = pg_temp.roster_id(25)$$,
  '42501', null, 'admin without manage_courses cannot reparent workspace_course_modules with matching module_group_id');

-- 3. Member with update_user_groups only: RLS matrix
select pg_temp.roster_actor(3);
select lives_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(20), pg_temp.roster_id(11), 'STUDENT')$$,
  'update_user_groups member can insert STUDENT in ordinary Contacts group via RLS');
select results_eq($$with removed as (
  delete from public.workspace_user_groups_users
  where group_id = pg_temp.roster_id(20) and user_id = pg_temp.roster_id(11)
  returning user_id
) select count(*) from removed$$, $$select 1::bigint$$,
  'update_user_groups member can delete STUDENT in ordinary Contacts group via RLS');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(20), pg_temp.roster_id(12), 'TEACHER')$$,
  '42501', null, 'update_user_groups member cannot insert TEACHER via RLS');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(21), pg_temp.roster_id(12), 'STUDENT')$$,
  '42501', null, 'update_user_groups member cannot insert STUDENT in published course via RLS');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(22), pg_temp.roster_id(12), 'STUDENT')$$,
  '42501', null, 'update_user_groups member cannot insert STUDENT in module course via RLS');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(23), pg_temp.roster_id(12), 'STUDENT')$$,
  '42501', null, 'update_user_groups member cannot insert STUDENT in test course via RLS');
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(20), pg_temp.roster_id(14), 'STUDENT')$$,
  '42501', null, 'update_user_groups member cannot insert foreign-workspace contact via RLS');

-- 4. Plain member (no update_user_groups, no manage_courses): denied everywhere via RLS
select pg_temp.roster_actor(5);
select throws_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(20), pg_temp.roster_id(11), 'STUDENT')$$,
  '42501', null, 'plain member cannot insert STUDENT even in ordinary Contacts group via RLS');

-- 5. Delegated manage_courses holder: allowed everywhere via RLS
select pg_temp.roster_actor(4);
select lives_ok($$insert into public.workspace_user_groups_users (group_id, user_id, role)
  values (pg_temp.roster_id(21), pg_temp.roster_id(12), 'TEACHER')$$,
  'delegated manage_courses holder can insert TEACHER in published course via RLS');
select results_eq($$with removed as (
  delete from public.workspace_user_groups_users
  where group_id = pg_temp.roster_id(21) and user_id = pg_temp.roster_id(12)
  returning user_id
) select count(*) from removed$$, $$select 1::bigint$$,
  'delegated manage_courses holder can delete TEACHER in published course via RLS');

-- 6. Audited service_role RPC matrix
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Creator succeeds on published course with TEACHER
select lives_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(21),
  array[pg_temp.roster_id(12)], 'TEACHER', pg_temp.roster_id(1))$$,
  'RPC allows creator to add TEACHER to published course');
select lives_ok($$select private.admin_delete_workspace_user_group_member_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(21),
  pg_temp.roster_id(12), pg_temp.roster_id(1))$$,
  'RPC allows creator to remove TEACHER from published course');

-- Admin without manage_courses: allowed for STUDENT on ordinary group; denied for TEACHER/LMS
select lives_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(11), pg_temp.roster_id(12)], 'STUDENT', pg_temp.roster_id(2))$$,
  'RPC allows admin without manage_courses to add 2 STUDENTs to ordinary Contacts group');
select lives_ok($$select private.admin_delete_workspace_user_group_member_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  pg_temp.roster_id(12), pg_temp.roster_id(2))$$,
  'RPC allows admin without manage_courses to remove STUDENT from ordinary Contacts group');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(12)], 'TEACHER', pg_temp.roster_id(2))$$,
  '42501', null, 'RPC denies admin without manage_courses adding TEACHER to ordinary group');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(13)], 'STUDENT', pg_temp.roster_id(2))$$,
  '42501', null, 'RPC denies admin without manage_courses demoting existing TEACHER to STUDENT');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(12), pg_temp.roster_id(13)], 'STUDENT', pg_temp.roster_id(2))$$,
  '42501', null, 'RPC denies mixed [student, existing teacher] batch without manage_courses');
select lives_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(11), pg_temp.roster_id(11)], 'STUDENT', pg_temp.roster_id(2))$$,
  'RPC accepts duplicate p_user_ids for STUDENT on ordinary Contacts group');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(12)], 'student', pg_temp.roster_id(2))$$,
  '42501', null, 'RPC rejects non-uppercase role without manage_courses');
select throws_ok($$select private.admin_delete_workspace_user_group_member_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  pg_temp.roster_id(13), pg_temp.roster_id(2))$$,
  '42501', null, 'RPC denies admin without manage_courses removing existing TEACHER');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(21),
  array[pg_temp.roster_id(12)], 'STUDENT', pg_temp.roster_id(2))$$,
  '42501', null, 'RPC denies admin without manage_courses adding STUDENT to published course');
select throws_ok($$select private.admin_delete_workspace_user_group_member_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(21),
  pg_temp.roster_id(11), pg_temp.roster_id(2))$$,
  '42501', null, 'RPC denies admin without manage_courses removing STUDENT from published course');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(22),
  array[pg_temp.roster_id(12)], 'STUDENT', pg_temp.roster_id(2))$$,
  '42501', null, 'RPC denies admin without manage_courses adding STUDENT to module course');
select throws_ok($$select private.admin_delete_workspace_user_group_member_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(22),
  pg_temp.roster_id(11), pg_temp.roster_id(2))$$,
  '42501', null, 'RPC denies admin without manage_courses removing STUDENT from module course');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(23),
  array[pg_temp.roster_id(12)], 'STUDENT', pg_temp.roster_id(2))$$,
  '42501', null, 'RPC denies admin without manage_courses adding STUDENT to test course');
select throws_ok($$select private.admin_delete_workspace_user_group_member_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(23),
  pg_temp.roster_id(11), pg_temp.roster_id(2))$$,
  '42501', null, 'RPC denies admin without manage_courses removing STUDENT from test course');

-- Member with update_user_groups only: allowed for STUDENT on ordinary group; denied on TEACHER/LMS
select lives_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(12)], 'STUDENT', pg_temp.roster_id(3))$$,
  'RPC allows update_user_groups member to add STUDENT to ordinary Contacts group');
select lives_ok($$select private.admin_delete_workspace_user_group_member_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  pg_temp.roster_id(12), pg_temp.roster_id(3))$$,
  'RPC allows update_user_groups member to remove STUDENT from ordinary Contacts group');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(12)], 'TEACHER', pg_temp.roster_id(3))$$,
  '42501', null, 'RPC denies update_user_groups member adding TEACHER');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(21),
  array[pg_temp.roster_id(12)], 'STUDENT', pg_temp.roster_id(3))$$,
  '42501', null, 'RPC denies update_user_groups member adding STUDENT to published course');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(14)], 'STUDENT', pg_temp.roster_id(3))$$,
  '42501', 'user_group_member_workspace_mismatch',
  'RPC rejects foreign-workspace contact for update_user_groups member');

-- Plain member and null actor: denied
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(12)], 'STUDENT', pg_temp.roster_id(5))$$,
  '42501', null, 'RPC denies plain member even on ordinary Contacts group');
select throws_ok($$select private.admin_delete_workspace_user_group_member_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  pg_temp.roster_id(11), pg_temp.roster_id(5))$$,
  '42501', null, 'RPC delete denies plain member even on ordinary Contacts group');
select throws_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(20),
  array[pg_temp.roster_id(12)], 'STUDENT', null)$$,
  '42501', null, 'RPC requires an attributed actor');

-- Delegated manage_courses holder: succeeds on published/LMS course
select lives_ok($$select private.admin_upsert_workspace_user_group_members_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(21),
  array[pg_temp.roster_id(12)], 'STUDENT', pg_temp.roster_id(4))$$,
  'RPC allows delegated manage_courses holder to add STUDENT to published course');
select lives_ok($$select private.admin_delete_workspace_user_group_member_with_audit_actor(
  pg_temp.roster_id(10), pg_temp.roster_id(21),
  pg_temp.roster_id(12), pg_temp.roster_id(4))$$,
  'RPC allows delegated manage_courses holder to remove STUDENT from published course');

select * from finish();
rollback;
