begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(39);

insert into auth.users (id, aud, role, email, email_confirmed_at) values
  ('193c0000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'personal-boundary-owner@example.invalid', now()),
  ('193c0000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'personal-boundary-outsider@example.invalid', now());

select id as personal_id from public.workspaces where personal
  and creator_id = '193c0000-0000-4000-8000-000000000001'
\gset

create function pg_temp.grant_rejected(statement text, description text)
returns text language sql as $$
  select throws_ok(statement, '23514', 'Personal workspaces cannot grant workspace access', description)
$$;

set local role service_role;

select pg_temp.grant_rejected(format(
  'insert into public.workspace_invites (ws_id, user_id) values (%L, %L)',
  :'personal_id', '193c0000-0000-4000-8000-000000000002'), 'account invitations are refused');
select pg_temp.grant_rejected(format(
  'insert into public.workspace_email_invites (ws_id, email) values (%L, %L)',
  :'personal_id', 'personal-boundary-outsider@example.invalid'), 'email invitations are refused');
select pg_temp.grant_rejected(format(
  'insert into public.workspace_invite_links (ws_id, creator_id, code) values (%L, %L, %L)',
  :'personal_id', '193c0000-0000-4000-8000-000000000001', 'sample-boundary-link'), 'invite links are refused');
select pg_temp.grant_rejected(format(
  'insert into public.workspace_invite_link_uses (ws_id, invite_link_id, user_id) values (%L, %L, %L)',
  :'personal_id', gen_random_uuid(), '193c0000-0000-4000-8000-000000000002'), 'invite link use is refused');
select pg_temp.grant_rejected(format(
  'insert into public.workspace_guests (ws_id, user_id) values (%L, %L)',
  :'personal_id', '193c0000-0000-4000-8000-000000000002'), 'workspace guest records are refused');
select pg_temp.grant_rejected(format(
  'insert into public.workspace_roles (ws_id, name) values (%L, %L)',
  :'personal_id', 'Boundary role'), 'workspace roles are refused');
select pg_temp.grant_rejected(format(
  'insert into public.workspace_user_groups (ws_id, name) values (%L, %L)',
  :'personal_id', 'Boundary group'), 'workspace groups are refused');
select pg_temp.grant_rejected(format(
  'insert into public.workspace_role_permissions (ws_id, permission, enabled, role_id) values (%L, %L, true, %L)',
  :'personal_id', 'view_drive', gen_random_uuid()), 'workspace permission grants are refused');
select pg_temp.grant_rejected(format(
  'insert into public.workspace_default_permissions (ws_id, permission, member_type, enabled) values (%L, %L, %L, true)',
  :'personal_id', 'admin', 'GUEST'), 'new default roles are refused');
select throws_ok(format('update public.workspaces set personal = false where id = %L', :'personal_id'),
  '23514', 'Personal workspace identity is immutable', 'service role cannot disable Personal');
select throws_ok(format('update public.workspaces set creator_id = %L where id = %L',
  '193c0000-0000-4000-8000-000000000002', :'personal_id'),
  '23514', 'Personal workspace identity is immutable', 'service role cannot transfer Personal');

reset role;
-- Seed legacy rows without changing the grants on any real account.
alter table public.workspace_roles disable trigger zz_guard_personal_workspace_access_grant;
insert into public.workspace_roles (ws_id, name) values (:'personal_id', 'Legacy role') returning id as role_id
\gset
alter table public.workspace_roles enable trigger zz_guard_personal_workspace_access_grant;
alter table public.workspace_default_permissions disable trigger zz_guard_personal_workspace_access_grant;
insert into public.workspace_default_permissions (ws_id, permission, member_type, enabled)
values (:'personal_id', 'view_drive', 'MEMBER', false);
alter table public.workspace_default_permissions enable trigger zz_guard_personal_workspace_access_grant;

set local role service_role;
select pg_temp.grant_rejected(format(
  'insert into public.workspace_role_members (role_id, user_id) values (%L, %L)',
  :'role_id', '193c0000-0000-4000-8000-000000000001'), 'legacy Personal roles cannot receive even the creator');
select pg_temp.grant_rejected(format(
  'update public.workspace_default_permissions set enabled = true where ws_id = %L',
  :'personal_id'), 'default roles in legacy Personal records cannot be changed');
reset role;

alter table public.workspace_members disable trigger trg_enforce_personal_workspace_single_member;
alter table public.workspace_members disable trigger trg_enforce_personal_ws_member_limit;
insert into public.workspace_members (ws_id, user_id, type)
values (:'personal_id', '193c0000-0000-4000-8000-000000000002', 'MEMBER');
alter table public.workspace_members enable trigger trg_enforce_personal_workspace_single_member;
alter table public.workspace_members enable trigger trg_enforce_personal_ws_member_limit;

select is(public.is_org_member('193c0000-0000-4000-8000-000000000002', :'personal_id'), false,
  'legacy membership does not satisfy the authorization helper');
select is(public.has_workspace_permission(:'personal_id',
  '193c0000-0000-4000-8000-000000000002', 'view_drive'), false,
  'legacy membership does not satisfy the permissions helper');

alter table public.workspace_invites disable trigger zz_guard_personal_workspace_access_grant;
insert into public.workspace_invites (ws_id, user_id)
values (:'personal_id', '193c0000-0000-4000-8000-000000000002');
alter table public.workspace_invites enable trigger zz_guard_personal_workspace_access_grant;
alter table public.workspace_email_invites disable trigger zz_guard_personal_workspace_access_grant;
insert into public.workspace_email_invites (ws_id, email)
values (:'personal_id', 'personal-boundary-outsider@example.invalid');
alter table public.workspace_email_invites enable trigger zz_guard_personal_workspace_access_grant;

-- A historical role grant exercises the role-members self-read policy.
alter table public.workspace_role_members disable trigger zz_guard_personal_workspace_access_grant;
alter table public.workspace_role_members disable trigger guard_role_member_requires_membership;
insert into public.workspace_role_members (role_id, user_id)
values (:'role_id', '193c0000-0000-4000-8000-000000000002');
alter table public.workspace_role_members enable trigger guard_role_member_requires_membership;
alter table public.workspace_role_members enable trigger zz_guard_personal_workspace_access_grant;
alter table public.workspace_invite_links disable trigger zz_guard_personal_workspace_access_grant;
insert into public.workspace_invite_links (ws_id, creator_id, code)
values (:'personal_id', '193c0000-0000-4000-8000-000000000001', 'legacy-personal-fk-rekey-fixture');
alter table public.workspace_invite_links enable trigger zz_guard_personal_workspace_access_grant;

select ok(not has_function_privilege('authenticated',
  'public.enforce_personal_workspace_single_member()', 'EXECUTE'),
  'membership trigger cannot be executed by an authenticated API role');

set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
set local request.jwt.claim.sub = '193c0000-0000-4000-8000-000000000002';
select is((select count(*) from public.workspaces where id = :'personal_id'), 0::bigint,
  'authenticated outsiders see no Personal workspace row');
set local request.jwt.claim.email = 'personal-boundary-outsider@example.invalid';
select is((select count(*) from public.workspace_members where ws_id = :'personal_id'), 0::bigint,
  'legacy self-membership policy cannot reveal any Personal memberships');
select is((select count(*) from public.workspace_invites where ws_id = :'personal_id'), 0::bigint,
  'legacy self-invitation policy cannot reveal a Personal invite');
select is((select count(*) from public.workspace_email_invites where ws_id = :'personal_id'), 0::bigint,
  'legacy self-email policy cannot reveal a Personal email invite');
select is((select count(*) from public.workspace_role_members where role_id = :'role_id'), 0::bigint,
  'legacy role-member self-read grants no Personal visibility');
set local request.jwt.claim.sub = '193c0000-0000-4000-8000-000000000001';
select is((select count(*) from public.workspaces where id = :'personal_id'), 1::bigint,
  'the creator still sees Personal');
reset role;
reset request.jwt.claim.sub;
reset request.jwt.claim.role;
reset request.jwt.claim.email;

-- Existing membership and private-details FKs require these maintenance steps for a rekey.
-- Keep the outsider's stale membership, invitation, and role rows in place.
delete from public.workspace_members where ws_id = :'personal_id'
  and user_id = '193c0000-0000-4000-8000-000000000001';
delete from public.user_private_details where user_id = '193c0000-0000-4000-8000-000000000001';
select lives_ok($$
  update public.users set id = '193c0000-0000-4000-8000-000000000003'
  where id = '193c0000-0000-4000-8000-000000000001'
$$, 'an actual creator account rekey cascades through the Personal workspace and stale invite link');
-- Clear the cutoff created by the fixture's membership removal before rekeying
-- the auth identity. Storage requires a matching auth record.
delete from private.external_app_session_cutoffs
where ws_id = :'personal_id' and user_id = '193c0000-0000-4000-8000-000000000001';
update auth.users set id = '193c0000-0000-4000-8000-000000000003'
where id = '193c0000-0000-4000-8000-000000000001';
select is((select creator_id from public.workspaces where id = :'personal_id'),
  '193c0000-0000-4000-8000-000000000003'::uuid, 'the same creator now uses the rekeyed id');
select is((select creator_id from public.workspace_invite_links
  where code = 'legacy-personal-fk-rekey-fixture'),
  '193c0000-0000-4000-8000-000000000003'::uuid, 'the historical link audit creator also rekeys');
select is(public.is_org_member('193c0000-0000-4000-8000-000000000003', :'personal_id'),
  true, 'the creator still holds membership after rekey');
select is(public.is_org_member('193c0000-0000-4000-8000-000000000002', :'personal_id'),
  false, 'the stale membership still has no authority after rekey');
set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
set local request.jwt.claim.sub = '193c0000-0000-4000-8000-000000000003';
select lives_ok(format('update public.workspaces set name = %L where id = %L',
  'Renamed Personal', :'personal_id'), 'the creator retains ordinary settings updates');
reset role;
reset request.jwt.claim.role;
reset request.jwt.claim.sub;

alter table public.workspace_default_permissions disable trigger zz_guard_personal_workspace_access_grant;
update public.workspace_default_permissions set enabled = true
where ws_id = :'personal_id' and permission = 'view_drive';
alter table public.workspace_default_permissions enable trigger zz_guard_personal_workspace_access_grant;

insert into storage.buckets (id, name) values ('workspaces', 'workspaces') on conflict do nothing;
insert into storage.objects (bucket_id, name, owner)
values ('workspaces', :'personal_id' || '/owner-private.pdf', '193c0000-0000-4000-8000-000000000003');

select ok(not has_function_privilege('anon', 'private.personal_workspace_actor_may_read(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.personal_workspace_role_actor_may_read(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.is_org_member(uuid,uuid)', 'EXECUTE'),
  'anonymous callers cannot execute membership and Personal policy helpers directly');

select private.reconcile_personal_workspace_access();
select is((select array_agg(user_id) from public.workspace_members where ws_id = :'personal_id'),
  array['193c0000-0000-4000-8000-000000000003'::uuid], 'only the creator membership remains live');
select is((select count(distinct source_table) from private.personal_workspace_access_archive
    where workspace_id = :'personal_id'), 6::bigint, 'stale member, invitations, link, role, and default are archived');
select count(*) as archived_count from private.personal_workspace_access_archive where workspace_id = :'personal_id'
\gset
select private.reconcile_personal_workspace_access();
select is((select count(*) from private.personal_workspace_access_archive where workspace_id = :'personal_id'),
  :'archived_count'::bigint, 'reconciliation is idempotent');
select ok(not has_table_privilege('authenticated', 'private.personal_workspace_access_archive', 'SELECT')
  and not has_table_privilege('anon', 'private.personal_workspace_access_archive', 'SELECT'),
  'the archive is unavailable to client roles');
select is(private.cloudflare_channel_role('193c0000-0000-4000-8000-000000000002',
  'ws-presence-' || :'personal_id'), null, 'former member has no Personal presence role');
select is(private.cloudflare_channel_role('193c0000-0000-4000-8000-000000000003',
  'ws-presence-' || :'personal_id'), 'editor', 'creator retains Personal presence access');

set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
set local request.jwt.claim.sub = '193c0000-0000-4000-8000-000000000002';
select ok(not (:'personal_id'::uuid = any((workspace_storage.actor_access()).member_ws)),
  'privileged storage access excludes the Personal workspace for the former member');
select is((select count(*) from storage.objects where bucket_id = 'workspaces'
  and name = :'personal_id' || '/owner-private.pdf'), 0::bigint, 'former member cannot read Personal Drive');
set local request.jwt.claim.sub = '193c0000-0000-4000-8000-000000000003';
select is((select count(*) from storage.objects where bucket_id = 'workspaces'
  and name = :'personal_id' || '/owner-private.pdf'), 1::bigint, 'creator retains Personal Drive access');
select is(public.has_workspace_permission(:'personal_id', '193c0000-0000-4000-8000-000000000003', 'view_drive'),
  true, 'creator retains Drive permission without the default grant');
reset role;
select * from finish();
rollback;
