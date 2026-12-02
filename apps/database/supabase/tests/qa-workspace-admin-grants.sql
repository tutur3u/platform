begin;
select plan(68);
set local search_path = public, extensions;
select set_config('request.jwt.claims', '{}', true);

-- Privilege & search_path invariants.
select ok(
  not has_table_privilege('authenticated', 'private.qa_workspace_admin_grants', 'select')
    and not has_table_privilege('service_role', 'private.qa_workspace_admin_grants', 'select'),
  'QA workspace admin grants table is private and definer-only'
);
select ok(
  not has_function_privilege('authenticated', 'private.qa_test_grant_workspace_admin(uuid,uuid,uuid,integer)', 'execute')
    and has_function_privilege('service_role', 'private.qa_test_grant_workspace_admin(uuid,uuid,uuid,integer)', 'execute'),
  'only service_role can grant QA workspace admin'
);
select ok(
  not has_function_privilege('authenticated', 'private.qa_test_revoke_workspace_admin(uuid,uuid,text,uuid,text)', 'execute')
    and has_function_privilege('service_role', 'private.qa_test_revoke_workspace_admin(uuid,uuid,text,uuid,text)', 'execute'),
  'only service_role can revoke QA workspace admin'
);
select ok(
  not has_function_privilege('authenticated', 'private.qa_test_cleanup_workspace_admin_grants(text,boolean,text,uuid,integer)', 'execute')
    and has_function_privilege('service_role', 'private.qa_test_cleanup_workspace_admin_grants(text,boolean,text,uuid,integer)', 'execute'),
  'only service_role can clean up QA workspace admin grants'
);
select is(
  (
    select count(*)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.prosecdef
      and (
        p.proname like 'qa\_test\_%'
        or p.proname like 'guard\_qa\_workspace\_admin\_%'
      )
      and p.proconfig is distinct from array['search_path=pg_catalog, pg_temp']
  ),
  0::bigint,
  'all QA workspace admin definers pin search_path to pg_catalog, pg_temp'
);

-- Seed real operator, real user, real workspace, and two QA runs.
insert into auth.users (id, email, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values
  ('7b000000-0000-4000-8000-000000000001', 'operator-admin-qa@tuturuuu.com', 'authenticated', now(), '{}', '{}'),
  ('7b000000-0000-4000-8000-000000000002', 'real-person-qa@example.test', 'authenticated', now(), '{}', '{}');

insert into auth.identities (provider_id, user_id, identity_data, provider)
values (
  '7b000000-0000-4000-8000-000000000001',
  '7b000000-0000-4000-8000-000000000001',
  '{"sub":"7b000000-0000-4000-8000-000000000001","email":"operator-admin-qa@tuturuuu.com"}',
  'email'
);
insert into public.workspace_members (ws_id, user_id, type)
values ('00000000-0000-0000-0000-000000000000', '7b000000-0000-4000-8000-000000000001', 'MEMBER');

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
select id, '7b000000-0000-4000-8000-000000000001' from operator_role;

select ok(
  private.is_verified_root_staff_operator('7b000000-0000-4000-8000-000000000001'),
  'fixture operator is verified root staff'
);

create temporary table real_ws on commit drop as
with ins as (
  insert into public.workspaces (name, personal, creator_id)
  values ('Real Production Team', false, '7b000000-0000-4000-8000-000000000002')
  returning id
)
select id from ins;

insert into public.workspace_members (ws_id, user_id, type)
select id, '7b000000-0000-4000-8000-000000000001', 'MEMBER' from real_ws;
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
select id, '7b000000-0000-4000-8000-000000000001' from ordinary_admin_role;
select is(
  private.workspace_active_role_permissions((select id from real_ws), '7b000000-0000-4000-8000-000000000001'),
  array['admin']::public.workspace_role_permission[],
  'ordinary workspace admin roles still work through the filtered reader'
);

-- Run 1: QA owner (#1) + QA non-owner member (#2) sharing an isolated [QA] workspace.
create temporary table qa_run1 on commit drop as
select private.qa_test_reserve_users(
  '7b000000-0000-4000-8000-000000000001', null, 'meet-admin-qa', 21600, 2, false, 'FREE', true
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
  private.qa_test_activate_user((select id from qa_u1 where ordinal = 1), '7b000000-0000-4000-8000-000000000001') ->> 'runWorkspaceId' is not null,
  'QA owner activates and creates QA run workspace'
);
select ok(
  private.qa_test_activate_user((select id from qa_u1 where ordinal = 2), '7b000000-0000-4000-8000-000000000001') is not null,
  'QA non-owner member activates in the same QA run workspace'
);

-- Run 2: separate QA user in a different run (must not cross into Run 1's workspace).
create temporary table qa_run2 on commit drop as
select private.qa_test_reserve_users(
  '7b000000-0000-4000-8000-000000000001', null, 'meet-other-qa', 7200, 1, false, 'FREE', true
) as result;
create temporary table qa_u2 on commit drop as
select (result #>> '{users,0,userId}')::uuid as id, result #>> '{users,0,email}' as email, result ->> 'runId' as run_id
from qa_run2;
insert into auth.users (id, email, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
select u.id, u.email, 'authenticated', now(),
  jsonb_build_object('qa_test', true, 'qa_run', u.run_id, 'qa_staff', false, 'qa_expires_at', r.expires_at), '{}'
from qa_u2 u join private.qa_test_runs r on r.id = u.run_id;
select ok(
  private.qa_test_activate_user((select id from qa_u2), '7b000000-0000-4000-8000-000000000001') is not null,
  'other QA run activates'
);

create temporary table qa_ws1 on commit drop as
select workspace_id as id from private.qa_test_runs where id = (select result ->> 'runId' from qa_run1);

-- Refusals: real user, real workspace, root workspace, owner self-grant, cross-run user, out-of-range TTL.
select throws_ok(
  format(
    $sql$ select private.qa_test_grant_workspace_admin('7b000000-0000-4000-8000-000000000002', %L, '7b000000-0000-4000-8000-000000000001', 3600) $sql$,
    (select id from qa_ws1)
  ),
  '42501',
  'Target must be an active QA test user',
  'refuses granting workspace admin to a real (non-QA) user'
);
select throws_ok(
  format(
    $sql$ select private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 3600) $sql$,
    (select id from qa_u1 where ordinal = 2),
    (select id from real_ws)
  ),
  '42501',
  'Target workspace must be an active QA run workspace for this user',
  'refuses granting workspace admin on a real (non-QA) workspace'
);
select throws_ok(
  format(
    $sql$ select private.qa_test_grant_workspace_admin(%L, '00000000-0000-0000-0000-000000000000', '7b000000-0000-4000-8000-000000000001', 3600) $sql$,
    (select id from qa_u1 where ordinal = 2)
  ),
  '42501',
  'QA workspace admin grants cannot target the root workspace',
  'refuses granting workspace admin on the root workspace'
);
select throws_ok(
  format(
    $sql$ select private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 3600) $sql$,
    (select id from qa_u1 where ordinal = 1),
    (select id from qa_ws1)
  ),
  '22023',
  'Target QA user is already the owner of this QA workspace',
  'refuses granting non-owner admin to the QA workspace owner'
);
select throws_ok(
  format(
    $sql$ select private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 3600) $sql$,
    (select id from qa_u2),
    (select id from qa_ws1)
  ),
  '42501',
  'Target workspace must be an active QA run workspace for this user',
  'refuses cross-run QA workspace admin grants'
);
select throws_ok(
  format(
    $sql$ select private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 14401) $sql$,
    (select id from qa_u1 where ordinal = 2),
    (select id from qa_ws1)
  ),
  '22023',
  'Invalid QA workspace admin grant request',
  'refuses TTL above 4 hours'
);
select throws_ok(
  format(
    $sql$ select private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 59) $sql$,
    (select id from qa_u1 where ordinal = 2),
    (select id from qa_ws1)
  ),
  '22023',
  'Invalid QA workspace admin grant request',
  'refuses TTL below 1 minute'
);

select ok(
  not has_function_privilege('anon', 'private.qa_test_grant_workspace_admin(uuid,uuid,uuid,integer)', 'execute')
    and not has_function_privilege('anon', 'private.qa_test_list_workspace_admin_grants(text,uuid,boolean)', 'execute')
    and not has_function_privilege('authenticated', 'private.workspace_active_role_permissions(uuid,uuid)', 'execute')
    and has_function_privilege('service_role', 'private.workspace_active_role_permissions(uuid,uuid)', 'execute'),
  'QA grant mutation and its filtered role reader are unavailable to untrusted roles'
);
select throws_ok(
  format('select private.qa_test_grant_workspace_admin(%L, %L, %L, 3600)',
    (select id from qa_u1 where ordinal = 2),
    (select id from qa_ws1),
    '7b000000-0000-4000-8000-000000000002'),
  '42501', 'QA workspace admin grant requires verified root staff',
  'a service call cannot attribute a grant to an unverified operator'
);
select throws_ok(
  format('select private.qa_test_revoke_workspace_admin(%L, null, %L, null)',
    (select id from qa_u1 where ordinal = 2), 'operator'),
  '22023', 'Invalid QA workspace admin revoke request',
  'operator revocation rejects a missing audit actor before matching grants'
);
select throws_ok(
  format('select private.qa_test_revoke_workspace_admin(%L, null, %L, %L)',
    (select id from qa_u1 where ordinal = 2), 'cron', '7b000000-0000-4000-8000-000000000001'),
  '22023', 'Invalid QA workspace admin revoke request',
  'cron revocation rejects an unexpected audit actor'
);
select throws_ok(
  $$select private.qa_test_cleanup_workspace_admin_grants(null, true, 'operator', null)$$,
  '22023', 'Invalid QA workspace admin cleanup request',
  'operator cleanup rejects a missing audit actor'
);
select throws_ok(
  $$select private.qa_test_cleanup_workspace_admin_grants(null, true, 'cron', '7b000000-0000-4000-8000-000000000001')$$,
  '22023', 'Invalid QA workspace admin cleanup request',
  'cron cleanup rejects an unexpected audit actor'
);

update private.qa_test_user_control set provisioning_enabled = false;
select throws_ok(
  format('select private.qa_test_grant_workspace_admin(%L, %L, %L, 3600)',
    (select id from qa_u1 where ordinal = 2), (select id from qa_ws1), '7b000000-0000-4000-8000-000000000001'),
  '55000', 'QA test user provisioning is disabled', 'the provisioning fence rejects new grants'
);
update private.qa_test_user_control set provisioning_enabled = true;

update auth.users set banned_until = now() + interval '1 hour'
where id = (select id from qa_u1 where ordinal = 2);
select throws_ok(
  format('select private.qa_test_grant_workspace_admin(%L, %L, %L, 3600)',
    (select id from qa_u1 where ordinal = 2), (select id from qa_ws1), '7b000000-0000-4000-8000-000000000001'),
  '42501', 'Target must be an active QA test user', 'banned QA users cannot receive grants'
);
update auth.users set banned_until = null where id = (select id from qa_u1 where ordinal = 2);

select throws_ok(
  format($sql$ do $do$ begin
    update private.qa_test_runs set created_at = now() - interval '3 hours', expires_at = now() - interval '1 hour'
    where workspace_id = %L;
    perform private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 3600);
  end $do$ $sql$, (select id from qa_ws1), (select id from qa_u1 where ordinal = 2), (select id from qa_ws1)),
  '42501', 'Target workspace must be an active QA run workspace for this user', 'expired QA runs cannot receive grants'
);
select throws_ok(
  format($sql$ do $do$ begin
    update public.workspaces set name = 'Unmarked workspace' where id = %L;
    perform private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 3600);
  end $do$ $sql$, (select id from qa_ws1), (select id from qa_u1 where ordinal = 2), (select id from qa_ws1)),
  '42501', 'Target workspace must be an active QA run workspace for this user', 'the run workspace needs the QA name marker'
);

select throws_ok(
  format($sql$ do $do$ begin
    insert into private.fleet_smoke_operations (id, state) values (%L, 'retired');
    perform private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 3600);
  end $do$ $sql$, (select id from qa_u1 where ordinal = 2), (select id from qa_u1 where ordinal = 2), (select id from qa_ws1)),
  '42501', 'Target must be an active QA test user', 'the fleet-smoke registry always disqualifies a target'
);

select throws_ok(
  format($sql$ do $do$ begin
    update private.qa_test_users
    set ordinal = 3, email = replace(email, '-2@', '-3@')
    where user_id = %L;
    perform private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 3600);
  end $do$ $sql$, (select id from qa_u1 where ordinal = 2), (select id from qa_u1 where ordinal = 2), (select id from qa_ws1)),
  '42501', 'Target must be an active QA test user', 'the Auth address must match the reserved ledger address'
);
select throws_ok(
  format($sql$ do $do$ begin
    update public.workspaces set deleted = true where id = %L;
    perform private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 3600);
  end $do$ $sql$, (select id from qa_ws1), (select id from qa_u1 where ordinal = 2), (select id from qa_ws1)),
  '42501', 'Target workspace must be an active QA run workspace for this user', 'a deleted QA workspace cannot receive grants'
);

select throws_ok(
  format($sql$ do $do$ declare reservation jsonb; pending_id uuid; begin
    reservation := private.qa_test_reserve_users(
      '7b000000-0000-4000-8000-000000000001', %L, null, null, 1, false, 'FREE', true
    );
    pending_id := (reservation #>> '{users,0,userId}')::uuid;
    insert into auth.users (id, email, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
    values (pending_id, reservation #>> '{users,0,email}', 'authenticated', now(), '{}', '{}');
    update private.qa_test_users set state = 'active' where user_id = pending_id;
    perform private.qa_test_grant_workspace_admin(pending_id, %L, '7b000000-0000-4000-8000-000000000001', 3600);
  end $do$ $sql$, (select run_id from qa_u1 where ordinal = 2), (select id from qa_ws1)),
  '42501', 'Target must be an active QA test user', 'an active ledger row cannot stand in for the immutable Auth marker'
);
select throws_ok(
  format($sql$ do $do$ declare personal_ws uuid; begin
    update public.workspaces set name = '[QA] Personal candidate'
    where creator_id = %L and personal returning id into strict personal_ws;
    update private.qa_test_runs set workspace_id = personal_ws where workspace_id = %L;
    perform private.qa_test_grant_workspace_admin(%L, personal_ws, '7b000000-0000-4000-8000-000000000001', 3600);
  end $do$ $sql$, (select id from qa_u1 where ordinal = 1), (select id from qa_ws1),
    (select id from qa_u1 where ordinal = 2)),
  '42501', 'Target workspace must be an active QA run workspace for this user', 'a personal workspace cannot receive grants'
);

-- Baseline: non-owner QA member is not an admin yet.
select ok(
  not public.has_workspace_permission((select id from qa_ws1), (select id from qa_u1 where ordinal = 2), 'admin'),
  'non-owner QA member does not hold admin before grant'
);

-- Grant non-owner admin (60m default).
create temporary table granted1 on commit drop as
select private.qa_test_grant_workspace_admin(
  (select id from qa_u1 where ordinal = 2),
  (select id from qa_ws1),
  '7b000000-0000-4000-8000-000000000001',
  3600
) as result;

select is((select result ->> 'role' from granted1), 'admin', 'grant returns admin role metadata');
select ok(
  public.has_workspace_permission((select id from qa_ws1), (select id from qa_u1 where ordinal = 2), 'admin'),
  'granted non-owner QA user holds workspace admin permission'
);
select ok(
  public.has_workspace_permission((select id from qa_ws1), (select id from qa_u1 where ordinal = 2), 'manage_workspace_settings'),
  'granted non-owner QA user holds manage_workspace_settings via admin'
);
select ok(
  not public.has_workspace_permission((select id from qa_ws1), (select id from qa_u1 where ordinal = 2), 'manage_subscription'),
  'QA workspace admin never implies manage_subscription'
);
select is(
  (select count(*) from private.qa_test_user_events where action = 'workspace_admin_grant' and user_id = (select id from qa_u1 where ordinal = 2)),
  1::bigint,
  'grant writes an append-only audit event'
);

-- Duplicate active grant is refused.
select throws_ok(
  format(
    $sql$ select private.qa_test_grant_workspace_admin(%L, %L, '7b000000-0000-4000-8000-000000000001', 3600) $sql$,
    (select id from qa_u1 where ordinal = 2),
    (select id from qa_ws1)
  ),
  '23505',
  'QA workspace admin grant already active; revoke it before re-granting',
  'duplicate active grant is refused'
);

-- Role guards refuse adding another user or escalating permissions on the QA admin role.
select throws_ok(
  format(
    $sql$ insert into public.workspace_role_members (role_id, user_id) values (%L, '7b000000-0000-4000-8000-000000000002') $sql$,
    (select (result ->> 'roleId')::uuid from granted1)
  ),
  '42501',
  'QA workspace admin role is confined to its active QA grant',
  'a real user cannot be added to a QA admin role'
);
select throws_ok(
  format(
    $sql$ insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled) values (%L, %L, 'manage_subscription', true) $sql$,
    (select id from qa_ws1),
    (select (result ->> 'roleId')::uuid from granted1)
  ),
  '42501',
  'QA workspace admin role permits only workspace admin while active',
  'a QA admin role cannot gain manage_subscription'
);

select is(
  private.workspace_active_role_permissions((select id from qa_ws1), (select id from qa_u1 where ordinal = 2)),
  array['admin']::public.workspace_role_permission[],
  'the role reader returns the active temporary admin'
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

select throws_ok(
  format('insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled) values (%L, %L, %L, true)',
    (select id from qa_ws1), (select id from ordinary_qa_role), 'admin'),
  '42501', 'QA run workspace admin roles must have an active tracked grant',
  'a service-side writer cannot create durable admin in the QA run'
);
select throws_ok(
  format('update public.workspace_role_permissions set permission = %L where role_id = %L',
    'admin', (select id from ordinary_qa_role)),
  '42501', 'QA run workspace admin roles must have an active tracked grant',
  'a service-side writer cannot turn an ordinary QA role into durable admin'
);
select throws_ok(
  format('insert into public.workspace_default_permissions (ws_id, permission, member_type, enabled) values (%L, %L, %L, true)
    on conflict (ws_id, permission, member_type) do update set enabled = true',
    (select id from qa_ws1), 'admin', 'MEMBER'),
  '42501', 'QA run workspace admin roles must have an active tracked grant',
  'a service-side writer cannot enable default admin in a QA run'
);
select throws_ok(
  format('update public.workspace_role_members set user_id = %L where role_id = %L',
    (select id from qa_u1 where ordinal = 1), (select (result ->> 'roleId')::uuid from granted1)),
  '42501', 'QA workspace admin role is confined to its active QA grant',
  'an existing tracked role membership cannot transfer to a different QA member'
);
select throws_ok(
  format('update public.workspace_role_permissions set ws_id = %L where role_id = %L',
    (select id from real_ws), (select (result ->> 'roleId')::uuid from granted1)),
  '42501', 'QA workspace admin role permits only workspace admin while active',
  'an existing tracked role permission cannot transfer to a real workspace'
);

-- Model an older ordinary admin role without weakening the guard under test.
alter table public.workspace_role_permissions disable trigger guard_qa_workspace_admin_role_permission;
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
values ((select id from qa_ws1), (select id from ordinary_qa_role), 'admin', true);
alter table public.workspace_role_permissions enable trigger guard_qa_workspace_admin_role_permission;
select throws_ok(
  format('insert into public.workspace_role_members (role_id, user_id) values (%L, %L)',
    (select id from ordinary_qa_role), (select id from qa_u1 where ordinal = 1)),
  '42501', 'QA run workspace admin roles must have an active tracked grant',
  'existing untracked admin roles cannot be assigned to another QA member'
);
delete from public.workspace_role_permissions
where role_id = (select id from ordinary_qa_role) and permission = 'admin';

-- Preserve raw role rows to check the reader's revocation fence directly.
update private.qa_workspace_admin_grants
set revoked_at = clock_timestamp(), revoked_by_actor = 'cron', revoke_reason = 'expired'
where id = (select (result ->> 'grantId')::uuid from granted1);
select ok(
  not public.has_workspace_permission((select id from qa_ws1), (select id from qa_u1 where ordinal = 2), 'admin'),
  'SQL permission checks deny a revoked grant ahead of role purge'
);
select is(
  private.workspace_active_role_permissions((select id from qa_ws1), (select id from qa_u1 where ordinal = 2)),
  array['manage_users']::public.workspace_role_permission[],
  'the application role reader ignores a revoked grant and keeps ordinary permissions'
);
update private.qa_workspace_admin_grants
set revoked_at = null, revoked_by_actor = null, revoke_reason = null
where id = (select (result ->> 'grantId')::uuid from granted1);

-- Read-time TTL expiry: immediately revoked on expiry even before cleanup runs.
update private.qa_workspace_admin_grants
set granted_at = now() - interval '2 hours',
    expires_at = now() - interval '1 minute'
where id = (select (result ->> 'grantId')::uuid from granted1);

select ok(
  not public.has_workspace_permission((select id from qa_ws1), (select id from qa_u1 where ordinal = 2), 'admin'),
  'expired QA workspace admin grant fails closed immediately before cleanup runs'
);

select is(
  private.workspace_active_role_permissions((select id from qa_ws1), (select id from qa_u1 where ordinal = 2)),
  array['manage_users']::public.workspace_role_permission[],
  'the application role reader ignores an expired grant and keeps ordinary permissions'
);
select ok(
  public.has_workspace_permission((select id from qa_ws1), (select id from qa_u1 where ordinal = 2), 'manage_users'),
  'expiry preserves a permission from an unrelated role'
);

-- Construct a legacy tracked row with an explicit permission to verify the
-- evaluator independently of the dedicated role's write-time invariant.
alter table public.workspace_role_permissions disable trigger guard_qa_workspace_admin_role_permission;
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
values ((select id from qa_ws1), (select (result ->> 'roleId')::uuid from granted1), 'manage_projects', true);
alter table public.workspace_role_permissions enable trigger guard_qa_workspace_admin_role_permission;
select ok(
  not public.has_workspace_permission((select id from qa_ws1), (select id from qa_u1 where ordinal = 2), 'manage_projects'),
  'the explicit-grant branch also denies an expired tracked role'
);

-- Cleanup fence stops expired grant cleanup; un-fencing purges expired grant and role.
update private.qa_test_user_control set cleanup_enabled = false;
select is(
  (private.qa_test_cleanup_workspace_admin_grants(null, true, 'cron', null, 50) ->> 'fenced')::boolean,
  true,
  'cleanup fence halts QA workspace admin grant purge'
);
update private.qa_test_user_control set cleanup_enabled = true;

select is(
  (private.qa_test_cleanup_workspace_admin_grants(null, true, 'cron', null, 50) ->> 'revokedCount')::int,
  1,
  'expired cleanup revokes and purges the expired grant'
);
select is(
  (select count(*) from public.workspace_roles where id = (select (result ->> 'roleId')::uuid from granted1)),
  0::bigint,
  'expired cleanup deletes the dedicated QA admin workspace_roles row'
);
select is(
  (select count(*) from private.qa_test_user_events where action = 'workspace_admin_revoke' and user_id = (select id from qa_u1 where ordinal = 2)),
  1::bigint,
  'expired cleanup writes a workspace_admin_revoke audit event'
);

-- A re-grant sweeps an unswept expiry, clamps to the run, and can be revoked manually.
update private.qa_test_runs set expires_at = now() + interval '90 minutes'
where workspace_id = (select id from qa_ws1);
create temporary table to_expire on commit drop as
select private.qa_test_grant_workspace_admin(
  (select id from qa_u1 where ordinal = 2), (select id from qa_ws1), '7b000000-0000-4000-8000-000000000001', 14400
) as result;
select is(
  (select (result ->> 'expiresAt')::timestamptz from to_expire),
  (select expires_at from private.qa_test_runs where workspace_id = (select id from qa_ws1)),
  'the admin grant expiry is clamped to the QA run'
);
update private.qa_workspace_admin_grants
set granted_at = now() - interval '2 hours', expires_at = now() - interval '1 minute'
where id = (select (result ->> 'grantId')::uuid from to_expire);
select is(
  private.qa_test_grant_workspace_admin(
    (select id from qa_u1 where ordinal = 2), (select id from qa_ws1), '7b000000-0000-4000-8000-000000000001', 1800
  ) ->> 'role', 'admin', 're-granting first retires the previous unswept expired grant'
);
select is(
  jsonb_array_length(private.qa_test_list_workspace_admin_grants(null, (select id from qa_u1 where ordinal = 2))),
  1, 'listing without revoked entries returns only the active grant'
);
select is(
  (private.qa_test_revoke_workspace_admin(
    (select id from qa_u1 where ordinal = 2), (select id from qa_ws1), 'operator',
    '7b000000-0000-4000-8000-000000000001'
  ) ->> 'revokedCount')::integer,
  1, 'manual revocation retires the active grant'
);
select is(
  (private.qa_test_revoke_workspace_admin(
    (select id from qa_u1 where ordinal = 2), (select id from qa_ws1), 'operator',
    '7b000000-0000-4000-8000-000000000001'
  ) ->> 'revokedCount')::integer,
  0, 'repeating manual revocation is idempotent'
);
select is(
  jsonb_array_length(private.qa_test_list_workspace_admin_grants(null, (select id from qa_u1 where ordinal = 2), true)),
  3, 'listing can include grants revoked by cleanup, re-grant, and operator'
);

-- Re-grant after purge, then verify qa_test_begin_delete auto-revokes and purges it.
create temporary table granted2 on commit drop as
select private.qa_test_grant_workspace_admin(
  (select id from qa_u1 where ordinal = 2),
  (select id from qa_ws1),
  '7b000000-0000-4000-8000-000000000001',
  1800
) as result;

select is(
  private.qa_test_begin_delete((select id from qa_u1 where ordinal = 2), 'operator', '7b000000-0000-4000-8000-000000000001') ->> 'state',
  'deleting',
  'deleting the QA user begins cleanly'
);
select is(
  (select count(*) from public.workspace_roles where id = (select (result ->> 'roleId')::uuid from granted2)),
  0::bigint,
  'deleting the QA user auto-revokes and purges its active QA admin role'
);

-- A grantee already deleting can still have an unswept grant at rollout.
update private.qa_test_users set state = 'active', lease_until = null
where user_id = (select id from qa_u1 where ordinal = 2);
create temporary table interrupted_grant on commit drop as
select private.qa_test_grant_workspace_admin(
  (select id from qa_u1 where ordinal = 2), (select id from qa_ws1), '7b000000-0000-4000-8000-000000000001', 1800
) as result;
update private.qa_test_users set state = 'deleting', lease_until = now() + interval '5 minutes'
where user_id = (select id from qa_u1 where ordinal = 2);
select is(
  (private.qa_test_begin_delete(
    (select id from qa_u1 where ordinal = 1), 'operator', '7b000000-0000-4000-8000-000000000001'
  ) ->> 'runWorkspaceId')::uuid,
  (select id from qa_ws1),
  'the last active QA owner selects the isolated workspace for deletion'
);
select ok(
  not exists (select 1 from public.workspace_roles where id in (select (result ->> 'roleId')::uuid from interrupted_grant)),
  'workspace deletion begin purges another user’s unswept QA admin role'
);

select * from finish();
rollback;
