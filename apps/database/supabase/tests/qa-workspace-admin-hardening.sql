begin;
select plan(45);
set local search_path = public, extensions;
select set_config('request.jwt.claims', '{}', true);

select ok(
  not has_function_privilege('anon', 'private.qa_test_revoke_workspace_admin(uuid,uuid,text,uuid,text)', 'execute')
    and not has_function_privilege('anon', 'private.qa_test_cleanup_workspace_admin_grants(text,boolean,text,uuid,integer)', 'execute')
    and not has_function_privilege('anon', 'private.qa_test_list_workspace_admin_grants(text,uuid,boolean)', 'execute'),
  'anon cannot execute grant management RPCs'
);
select ok(
  not has_function_privilege('anon', 'private.workspace_active_role_permissions(uuid,uuid)', 'execute')
    and has_function_privilege('service_role', 'private.workspace_active_role_permissions(uuid,uuid)', 'execute'),
  'anon cannot execute the effective role reader'
);
select ok(
  not has_function_privilege('anon', 'private.require_tracked_qa_workspace_admin(uuid,uuid)', 'execute')
    and not has_function_privilege('authenticated', 'private.require_tracked_qa_workspace_admin(uuid,uuid)', 'execute')
    and not has_function_privilege('service_role', 'private.require_tracked_qa_workspace_admin(uuid,uuid)', 'execute'),
  'only internal code can require a tracked grant'
);
select ok(
  not has_function_privilege('anon', 'private.guard_qa_workspace_admin_role_write()', 'execute')
    and not has_function_privilege('authenticated', 'private.guard_qa_workspace_admin_role_write()', 'execute')
    and not has_function_privilege('service_role', 'private.guard_qa_workspace_admin_role_write()', 'execute'),
  'clients cannot call the role-write trigger'
);

-- Seed real operator, real user, real workspace, and two QA runs.
insert into auth.users (id, email, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values
  ('7c000000-0000-4000-8000-000000000001', 'operator-hardening-qa@tuturuuu.com', 'authenticated', now(), '{}', '{}'),
  ('7c000000-0000-4000-8000-000000000002', 'real-person-hardening-qa@example.test', 'authenticated', now(), '{}', '{}');

insert into auth.identities (provider_id, user_id, identity_data, provider)
values (
  '7c000000-0000-4000-8000-000000000001',
  '7c000000-0000-4000-8000-000000000001',
  '{"sub":"7c000000-0000-4000-8000-000000000001","email":"operator-hardening-qa@tuturuuu.com"}',
  'email'
);
insert into public.workspace_members (ws_id, user_id, type)
values ('00000000-0000-0000-0000-000000000000', '7c000000-0000-4000-8000-000000000001', 'MEMBER');

create temporary table operator_role on commit drop as
with inserted as (
  insert into public.workspace_roles (ws_id, name)
  values ('00000000-0000-0000-0000-000000000000', 'Synthetic QA operator')
  returning id, ws_id
)
select id, ws_id from inserted;
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
select ws_id, id, 'manage_qa_test_users', true from operator_role;
insert into public.workspace_role_members (role_id, user_id)
select id, '7c000000-0000-4000-8000-000000000001' from operator_role;

create temporary table real_ws on commit drop as
with ins as (
  insert into public.workspaces (name, personal, creator_id)
  values ('Real Production Team', false, '7c000000-0000-4000-8000-000000000002')
  returning id
)
select id from ins;

insert into public.workspace_members (ws_id, user_id, type)
select id, '7c000000-0000-4000-8000-000000000001', 'MEMBER' from real_ws;
create temporary table ordinary_admin_role on commit drop as
with inserted as (
  insert into public.workspace_roles (ws_id, name)
  select id, 'Ordinary workspace admin' from real_ws
  returning id, ws_id
)
select id, ws_id from inserted;
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
select ws_id, id, 'admin', true from ordinary_admin_role;
insert into public.workspace_role_members (role_id, user_id)
select id, '7c000000-0000-4000-8000-000000000001' from ordinary_admin_role;

-- Run 1: QA owner (#1) + QA non-owner member (#2) sharing an isolated [QA] workspace.
create temporary table qa_run1 on commit drop as
select private.qa_test_reserve_users(
  '7c000000-0000-4000-8000-000000000001', null, 'qa-admin-hardening', 21600, 2, false, 'FREE', true
) as result;

create temporary table qa_u1 on commit drop as
select (value ->> 'userId')::uuid as id, value ->> 'email' as email, (value ->> 'ordinal')::int as ordinal,
  (select result ->> 'runId' from qa_run1) as run_id
from qa_run1, jsonb_array_elements(result -> 'users');

insert into auth.users (id, email, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
select u.id, u.email, 'authenticated', now(),
  jsonb_build_object('qa_test', true, 'qa_run', u.run_id, 'qa_staff', false, 'qa_expires_at', r.expires_at), '{}'
from qa_u1 u join private.qa_test_runs r on r.id = u.run_id;

select ok(
  private.qa_test_activate_user((select id from qa_u1 where ordinal = 1), '7c000000-0000-4000-8000-000000000001') ->> 'runWorkspaceId' is not null,
  'QA owner activates and creates QA run workspace'
);
select ok(
  private.qa_test_activate_user((select id from qa_u1 where ordinal = 2), '7c000000-0000-4000-8000-000000000001') is not null,
  'QA non-owner member activates in the same QA run workspace'
);

create temporary table qa_ws1 on commit drop as
select workspace_id as id from private.qa_test_runs where id = (select result ->> 'runId' from qa_run1);

-- Grant non-owner admin (60m default).
create temporary table granted1 on commit drop as
select private.qa_test_grant_workspace_admin(
  (select id from qa_u1 where ordinal = 2),
  (select id from qa_ws1),
  '7c000000-0000-4000-8000-000000000001',
  3600
) as result;

select ok(
  not public.has_workspace_permission((select id from qa_ws1), (select id from qa_u1 where ordinal = 2), 'manage_workspace_roles'),
  'active QA admin cannot authorize a role mutation'
);
select ok(
  private.external_app_workspace_has_admin((select id from qa_ws1), (select id from qa_u1 where ordinal = 1), false),
  'external admin reader sees the active QA grant'
);
select ok(
  (select business from private.policy_notice_accounts() where email = (select email from private.qa_test_users where user_id = (select id from qa_u1 where ordinal = 2))),
  'notice audience sees the active workspace admin'
);
select throws_ok(
  format('select private.qa_test_revoke_workspace_admin(%L, %L, %L, %L)',
    (select id from qa_u1 where ordinal = 2), (select id from qa_ws1), 'operator',
    '7c000000-0000-4000-8000-000000000002'),
  '42501', 'QA workspace admin operator must be verified root staff',
  'revoke refuses a nonstaff operator attribution'
);
select throws_ok(
  'select private.qa_test_cleanup_workspace_admin_grants(null, true, ''operator'', ''7c000000-0000-4000-8000-000000000002'', 50)',
  '42501', 'QA workspace admin operator must be verified root staff',
  'cleanup refuses nonstaff attribution before selecting any grants'
);

select throws_ok(
  format('select private.prepare_inventory_pos_operator_access(%L, %L)',
    (select id from qa_ws1), (select id from qa_u1 where ordinal = 2)),
  'P0001', 'Workspace member and role management permissions are required',
  'POS role mutation denies an active temporary grant'
);

create temporary table ordinary_qa_role on commit drop as
with inserted as (
  insert into public.workspace_roles (ws_id, name)
  values ((select id from qa_ws1), 'ordinary QA role')
  returning id
)
select id from inserted;
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
values ((select id from qa_ws1), (select id from ordinary_qa_role), 'manage_users', true);
insert into public.workspace_role_members (role_id, user_id)
values ((select id from ordinary_qa_role), (select id from qa_u1 where ordinal = 2));

-- Supply actor claims to privileged fixture SQL to isolate the row trigger
-- from the separate client ACL that already denies direct role table writes.
select set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub',
  (select id from qa_u1 where ordinal = 2))::text, true);
select throws_ok(
  format('insert into public.workspace_roles (ws_id, name) values (%L, %L)',
    (select id from qa_ws1), 'role write denial fixture'),
  '42501', 'Temporary QA workspace admins cannot directly change workspace roles',
  'the role trigger fences an active grantee'
);
select throws_ok(
  format('update public.workspace_role_permissions set enabled = false where role_id = %L',
    (select id from ordinary_qa_role)),
  '42501', 'Temporary QA workspace admins cannot directly change workspace roles',
  'the role-permission trigger fences an active grantee'
);
select throws_ok(
  format('delete from public.workspace_role_members where role_id = %L',
    (select id from ordinary_qa_role)),
  '42501', 'Temporary QA workspace admins cannot directly change workspace roles',
  'the role-membership trigger fences an active grantee'
);
select throws_ok(
  format('insert into public.workspace_default_permissions (ws_id, permission, member_type, enabled) values (%L, %L, %L, true)
    on conflict (ws_id, permission, member_type) do update set enabled = true',
    (select id from qa_ws1), 'manage_workspace_roles', 'MEMBER'),
  '42501', 'Temporary QA workspace admins cannot directly change workspace roles',
  'the default-permissions trigger fences an active grantee'
);
select lives_ok(
  format('insert into public.workspace_roles (ws_id, name) values (%L, %L)',
    (select id from real_ws), 'different workspace fence control'),
  'the grant fence is scoped to its own workspace'
);
select set_config('request.jwt.claims', '{}', true);

-- Model an older ordinary admin role without weakening the guard under test.
alter table public.workspace_role_permissions disable trigger guard_qa_workspace_admin_role_permission;
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
values ((select id from qa_ws1), (select id from ordinary_qa_role), 'admin', true);
alter table public.workspace_role_permissions enable trigger guard_qa_workspace_admin_role_permission;
alter table public.workspace_default_permissions disable trigger guard_qa_workspace_default_admin;
insert into public.workspace_default_permissions (ws_id, permission, member_type, enabled)
values ((select id from qa_ws1), 'admin', 'MEMBER', true)
on conflict (ws_id, permission, member_type) do update set enabled = true;
alter table public.workspace_default_permissions enable trigger guard_qa_workspace_default_admin;
select private.disable_untracked_qa_workspace_admin((select id from real_ws));
select private.disable_untracked_qa_workspace_admin((select id from qa_ws1));
select ok(
  (select enabled from public.workspace_role_permissions where role_id = (select id from ordinary_admin_role) and permission = 'admin'),
  'backfill preserves a real workspace role'
);
select ok(
  not (select enabled from public.workspace_role_permissions where role_id = (select id from ordinary_qa_role) and permission = 'admin'),
  'backfill disables a legacy untracked admin role in a QA workspace'
);
select ok(
  not (select enabled from public.workspace_default_permissions where ws_id = (select id from qa_ws1) and member_type = 'MEMBER' and permission = 'admin'),
  'backfill disables legacy default admin in a QA workspace'
);
select ok(
  public.has_workspace_permission((select id from qa_ws1), (select id from qa_u1 where ordinal = 2), 'admin'),
  'backfill preserves the active tracked grant'
);

-- Isolate the lease's Drive access from the workspace's independent defaults.
delete from public.workspace_default_permissions
where ws_id = (select id from qa_ws1) and permission in ('view_drive', 'manage_drive');

create temporary table report_actor on commit drop as
select public.ensure_workspace_user_link(
  (select id from qa_u1 where ordinal = 2), (select id from qa_ws1)
) as id;

select is(private.workspace_api_key_role_permissions(
  (select id from real_ws), (select id from ordinary_admin_role)
), array['admin']::public.workspace_role_permission[], 'an ordinary API key role keeps its permissions');
select ok(private.workspace_has_member_manager(
  (select id from qa_ws1), (select id from qa_u1 where ordinal = 2)
), 'active grant counts as a member manager');
select ok(private.can_review_report_entry(
  (select id from qa_ws1), (select id from qa_u1 where ordinal = 2),
  (select id from report_actor), 'periodic'
), 'active grant allows report approval');
select is((select permission from public.get_task_board_workspace_members((select id from qa_ws1))
  where user_id = (select id from qa_u1 where ordinal = 2)), 'edit',
  'board access projects active grant as edit');
select is(private.upskii_workspace_ineligibility(
  (select id from qa_u1 where ordinal = 2), (select id from qa_ws1)
), null::text, 'Upskii read eligibility evaluates a active grant');
select is(private.upskii_workspace_ineligibility_locked(
  (select id from qa_u1 where ordinal = 2), (select id from qa_ws1)
), null::text, 'Upskii locked eligibility evaluates a active grant');
select is(private.workspace_api_key_role_permissions(
  (select id from qa_ws1), (select (result ->> 'roleId')::uuid from granted1)
), '{}'::public.workspace_role_permission[], 'keys cannot use a active user grant');

select set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub',
  (select id from qa_u1 where ordinal = 2))::text, true);
select ok((select id from qa_ws1) = any((workspace_storage.actor_access()).member_ws)
  and ((select id from qa_ws1) = any((workspace_storage.actor_access()).view_ws))
  and ((select id from qa_ws1) = any((workspace_storage.actor_access()).manage_ws)),
  'Drive keeps membership and evaluates a active grant for both permission arrays');
select set_config('request.jwt.claims', '{}', true);

-- Read-time TTL expiry: immediately revoked on expiry even before cleanup runs.
update private.qa_workspace_admin_grants
set granted_at = now() - interval '2 hours',
    expires_at = now() - interval '1 minute'
where id = (select (result ->> 'grantId')::uuid from granted1);

select ok(
  not private.external_app_workspace_has_admin((select id from qa_ws1), (select id from qa_u1 where ordinal = 1), false),
  'external admin reader excludes the expired raw role'
);
select ok(
  not (select business from private.policy_notice_accounts() where email = (select email from private.qa_test_users where user_id = (select id from qa_u1 where ordinal = 2))),
  'notice audience excludes the expired raw role'
);
select throws_ok(
  format('select private.prepare_inventory_pos_operator_access(%L, %L)',
    (select id from qa_ws1), (select id from qa_u1 where ordinal = 2)),
  'P0001', 'Workspace member and role management permissions are required',
  'POS role mutation denies the expired raw admin role'
);

select ok(not private.workspace_has_member_manager(
  (select id from qa_ws1), (select id from qa_u1 where ordinal = 2)
), 'expired grant cannot count as a member manager before sweep');
select ok(not private.can_review_report_entry(
  (select id from qa_ws1), (select id from qa_u1 where ordinal = 2),
  (select id from report_actor), 'periodic'
), 'expired grant denies report approval before sweep');
select is((select permission from public.get_task_board_workspace_members((select id from qa_ws1))
  where user_id = (select id from qa_u1 where ordinal = 2)), 'view',
  'board access projects expired grant as view');
select is(private.upskii_workspace_ineligibility(
  (select id from qa_u1 where ordinal = 2), (select id from qa_ws1)
), 'missing_permission', 'Upskii read eligibility evaluates a expired grant');
select is(private.upskii_workspace_ineligibility_locked(
  (select id from qa_u1 where ordinal = 2), (select id from qa_ws1)
), 'missing_permission', 'Upskii locked eligibility evaluates a expired grant');
select is(private.workspace_api_key_role_permissions(
  (select id from qa_ws1), (select (result ->> 'roleId')::uuid from granted1)
), '{}'::public.workspace_role_permission[], 'keys cannot use a expired user grant');

select set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub',
  (select id from qa_u1 where ordinal = 2))::text, true);
select ok((select id from qa_ws1) = any((workspace_storage.actor_access()).member_ws)
  and not ((select id from qa_ws1) = any((workspace_storage.actor_access()).view_ws))
  and not ((select id from qa_ws1) = any((workspace_storage.actor_access()).manage_ws)),
  'Drive keeps membership and evaluates a expired grant for both permission arrays');
select set_config('request.jwt.claims', '{}', true);

select ok(not (select roles @> jsonb_build_array(jsonb_build_object('id', granted1.result ->> 'roleId'))
  from public.get_task_board_workspace_members((select id from qa_ws1)), granted1
  where user_id = (select id from qa_u1 where ordinal = 2)),
  'board projection omits expired role metadata');
select ok(not has_function_privilege('service_role', 'private.qa_test_revoke_workspace_admin_internal(uuid,uuid,text,uuid,text)', 'execute')
  and not has_function_privilege('service_role', 'private.qa_test_cleanup_workspace_admin_grants_internal(text,boolean,text,uuid,integer)', 'execute'),
  'service callers cannot bypass attribution by calling the internal implementations');

-- Test the row trigger separately from the parent deletion's own ACL.
update private.qa_workspace_admin_grants set expires_at = now() + interval '30 minutes'
where id = (select (result ->> 'grantId')::uuid from granted1);
select set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub',
  (select id from qa_u1 where ordinal = 2))::text, true);
select lives_ok(format('delete from public.workspace_members where ws_id = %L and user_id = %L',
  (select id from qa_ws1), (select id from qa_u1 where ordinal = 2)),
  'membership deletion can clean up a grantee role assignment');
select ok(not exists (
  select 1 from public.workspace_role_members m join public.workspace_roles r on r.id = m.role_id
  where m.user_id = (select id from qa_u1 where ordinal = 2) and r.ws_id = (select id from qa_ws1)
), 'member departure removed the role assignments');
select lives_ok(format('delete from public.workspaces where id = %L', (select id from qa_ws1)),
  'workspace deletion can cascade when admitted by its own authorization');
select ok(not exists (select 1 from public.workspace_roles where ws_id = (select id from qa_ws1)),
  'workspace deletion removed the roles');
select set_config('request.jwt.claims', '{}', true);

select * from finish();
rollback;
