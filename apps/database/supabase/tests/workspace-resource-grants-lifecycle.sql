-- Workspace resource grants: server (service role) write path, actor
-- authorization, constraints, expiry, revocation, audit immutability and
-- cross-workspace isolation. Client-role RLS lives in
-- workspace-resource-grants-rls.sql.
begin;

create extension if not exists pgtap with schema extensions;

set local search_path = public, extensions;

select plan(62);

-- Fixture: A owns resources, B and D receive grants, C is unrelated, P is the
-- personal workspace signup creates for user 05.
--   01 creator of A      02 manager of A (role with manage_workspace_members)
--   03 plain member of A 04 member of B   05 creator of C and P
--   06 member of D
select set_config('request.jwt.claims', null, true);

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
select ('e6000000-0000-4000-8000-0000000000' || n)::uuid,
  'rg-' || n || '@example.com', now(), '{}'::jsonb, '{}'::jsonb
from unnest(array['01', '02', '03', '04', '05', '06']) n;

insert into public.workspaces (id, name, personal, creator_id) values
  ('e6000000-0000-4000-8000-000000000010', 'rg owner A', false, 'e6000000-0000-4000-8000-000000000001'),
  ('e6000000-0000-4000-8000-000000000011', 'rg grantee B', false, 'e6000000-0000-4000-8000-000000000004'),
  ('e6000000-0000-4000-8000-000000000012', 'rg other C', false, 'e6000000-0000-4000-8000-000000000005'),
  ('e6000000-0000-4000-8000-000000000014', 'rg grantee D', false, 'e6000000-0000-4000-8000-000000000006');

insert into public.workspaces (id, name, personal, creator_id)
values ('00000000-0000-0000-0000-000000000000', 'Tuturuuu', false, 'e6000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;

insert into public.workspace_members (ws_id, user_id, type) values
  ('e6000000-0000-4000-8000-000000000010', 'e6000000-0000-4000-8000-000000000002', 'MEMBER'),
  ('e6000000-0000-4000-8000-000000000010', 'e6000000-0000-4000-8000-000000000003', 'MEMBER')
on conflict do nothing;

-- Plain members get no implied permissions in A.
delete from public.workspace_default_permissions
where ws_id = 'e6000000-0000-4000-8000-000000000010';

insert into public.workspace_roles (id, ws_id, name)
values ('e6000000-0000-4000-8000-000000000020', 'e6000000-0000-4000-8000-000000000010', 'Grant managers');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled)
values ('e6000000-0000-4000-8000-000000000020', 'e6000000-0000-4000-8000-000000000010', 'manage_workspace_members', true);
insert into public.workspace_role_members (role_id, user_id)
values ('e6000000-0000-4000-8000-000000000020', 'e6000000-0000-4000-8000-000000000002');

-- Structure and exposure ---------------------------------------------------

select ok(
  (select relrowsecurity from pg_class where oid = 'private.workspace_resource_grants'::regclass)
  and (select relrowsecurity from pg_class where oid = 'private.workspace_resource_grant_events'::regclass),
  'both grant tables have RLS enabled'
);

select ok(
  not has_schema_privilege('anon', 'private', 'usage')
  and not has_schema_privilege('authenticated', 'private', 'usage'),
  'client roles cannot reach the private schema'
);

select ok(
  not exists (
    select 1
    from unnest(array['anon', 'authenticated']) r,
      unnest(array['private.workspace_resource_grants', 'private.workspace_resource_grant_events']) t
    where has_table_privilege(r, t, 'select, insert, update, delete, truncate, references, trigger')
  ),
  'client roles hold no privilege on the grant tables'
);

select ok(
  not has_table_privilege('service_role', 'private.workspace_resource_grants', 'delete')
  and not has_table_privilege('service_role', 'private.workspace_resource_grants', 'truncate')
  and not has_table_privilege('service_role', 'private.workspace_resource_grant_events', 'update')
  and not has_table_privilege('service_role', 'private.workspace_resource_grant_events', 'delete')
  and not has_table_privilege('service_role', 'private.workspace_resource_grant_events', 'truncate'),
  'the service role cannot delete grants or edit, delete or truncate events'
);

select ok(
  not has_column_privilege('service_role', 'private.workspace_resource_grants', 'grantee_ws_id', 'update')
  and not has_column_privilege('service_role', 'private.workspace_resource_grants', 'owner_ws_id', 'update')
  and not has_column_privilege('service_role', 'private.workspace_resource_grants', 'resource_id', 'update')
  and not has_column_privilege('service_role', 'private.workspace_resource_grants', 'created_by', 'update')
  and has_column_privilege('service_role', 'private.workspace_resource_grants', 'role', 'update'),
  'the service role may update only role, expiry, actor and revocation columns'
);

-- The guard reads updated_at = -infinity as "the statement named updated_by",
-- so no role other than the owner may write updated_at (or revoked_by).
select ok(
  not has_column_privilege('service_role', 'private.workspace_resource_grants', 'updated_at', 'update')
  and not has_column_privilege('service_role', 'private.workspace_resource_grants', 'revoked_by', 'update')
  and not has_column_privilege('authenticated', 'private.workspace_resource_grants', 'updated_at', 'update')
  and not has_column_privilege('authenticated', 'private.workspace_resource_grants', 'revoked_by', 'update')
  and not has_column_privilege('anon', 'private.workspace_resource_grants', 'updated_at', 'update')
  and not has_column_privilege('anon', 'private.workspace_resource_grants', 'revoked_by', 'update'),
  'no client or service-role write can set the actor marker or the revoker'
);

select is(
  (
    select count(*)::int
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname in (
        'resource_grant_role_rank',
        'workspace_resource_grants_guard', 'workspace_resource_grants_audit',
        'workspace_resource_grant_events_guard', 'has_resource_grant',
        'user_resource_grant_role'
      )
      and p.prosecdef
  ),
  0,
  'no grant helper or trigger function is SECURITY DEFINER'
);

select ok(
  not has_function_privilege('authenticated', 'private.has_resource_grant(text,uuid,text,uuid,text)', 'execute')
  and not has_function_privilege('anon', 'private.user_resource_grant_role(text,uuid,text,uuid)', 'execute')
  and has_function_privilege('service_role', 'private.has_resource_grant(text,uuid,text,uuid,text)', 'execute'),
  'only the service role executes the check helpers'
);

-- Server write path ----------------------------------------------------------

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

select lives_ok(
  $$insert into private.workspace_resource_grants
      (id, resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('e6000000-0000-4000-8000-000000000101', 'research_project', 'lumen',
      'e6000000-0000-4000-8000-000000000010', 'e6000000-0000-4000-8000-000000000011',
      'reviewer', now() + interval '30 days', 'e6000000-0000-4000-8000-000000000001')$$,
  'the owner-workspace creator grants a partner workspace'
);

select lives_ok(
  $$insert into private.workspace_resource_grants
      (id, resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('e6000000-0000-4000-8000-000000000102', 'research_project', 'lumen',
      'e6000000-0000-4000-8000-000000000010', 'e6000000-0000-4000-8000-000000000014',
      'viewer', now() + interval '7 days', 'e6000000-0000-4000-8000-000000000002')$$,
  'a manage_workspace_members holder of the owner workspace grants access'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen-2', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'viewer', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000003')$$,
  '42501', null,
  'a plain member of the owner workspace cannot grant'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen-2', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'owner', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000004')$$,
  '42501', null,
  'a grantee member cannot grant themselves access to the owner resource'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000012', 'owner', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000005')$$,
  '42501', null,
  'a manager of another workspace cannot grant an A resource (IDOR on owner)'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at)
    values ('research_project', 'lumen-2', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'viewer', now() + interval '1 day')$$,
  '42501', null,
  'a grant without an actor is rejected'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen-2', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000010', 'viewer', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000001')$$,
  '23514', null,
  'a workspace cannot grant to itself'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, created_by)
    values ('research_project', 'lumen-2', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'viewer',
      'e6000000-0000-4000-8000-000000000001')$$,
  '23514', null,
  'a partner grant must carry an expiry'
);

select lives_ok(
  $$insert into private.workspace_resource_grants
      (id, resource_type, resource_id, owner_ws_id, grantee_ws_id, role, created_by)
    values ('e6000000-0000-4000-8000-000000000103', 'research_project', 'lumen',
      'e6000000-0000-4000-8000-000000000010', '00000000-0000-0000-0000-000000000000',
      'editor', 'e6000000-0000-4000-8000-000000000001')$$,
  'a grant to the internal root workspace may be open-ended'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen-2', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'viewer', now() - interval '1 minute',
      'e6000000-0000-4000-8000-000000000001')$$,
  '22023', null,
  'an expiry in the past is rejected'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen-2', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'viewer', now() + interval '367 days',
      'e6000000-0000-4000-8000-000000000001')$$,
  '22023', null,
  'an expiry beyond 366 days is rejected'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen-2', 'e6000000-0000-4000-8000-000000000010',
      (select id from public.workspaces
        where personal and creator_id = 'e6000000-0000-4000-8000-000000000005'),
      'viewer', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000001')$$,
  '22023', null,
  'a personal workspace cannot receive a grant'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'editor', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000001')$$,
  '23505', null,
  'a second live grant for the same resource and grantee is rejected'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('drive_file', 'lumen', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'viewer', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000001')$$,
  '23514', null,
  'an unregistered resource type is rejected'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', '../lumen', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'viewer', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000001')$$,
  '23514', null,
  'a malformed resource id is rejected'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen-2', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'admin', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000001')$$,
  '23514', null,
  'an unknown role is rejected'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by, revoked_at)
    values ('research_project', 'lumen-2', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000011', 'viewer', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000001', now())$$,
  '22023', null,
  'a grant cannot be created already revoked'
);

-- Checks ---------------------------------------------------------------------

select ok(
  private.has_resource_grant('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000011', 'reviewer')
  and private.has_resource_grant('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000011', 'viewer'),
  'a reviewer grant satisfies reviewer and viewer checks'
);

select ok(
  not private.has_resource_grant('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000011', 'editor'),
  'a reviewer grant does not satisfy an editor check'
);

select ok(
  not private.has_resource_grant('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000012', 'viewer'),
  'an ungranted workspace has no access'
);

select ok(
  not private.has_resource_grant('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000011', 'superuser'),
  'an unknown minimum role never passes'
);

select is(
  private.user_resource_grant_role('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000004'),
  'reviewer',
  'a grantee member reaches the grant role'
);

select is(
  private.user_resource_grant_role('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000005'),
  null,
  'a user outside every grantee workspace reaches no role'
);

-- IDOR: C may label one of its own resources "lumen", but that grant is keyed
-- to C as owner and never authorizes A's resource.
select lives_ok(
  $$insert into private.workspace_resource_grants
      (id, resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('e6000000-0000-4000-8000-000000000104', 'research_project', 'lumen',
      'e6000000-0000-4000-8000-000000000012', 'e6000000-0000-4000-8000-000000000014',
      'owner', now() + interval '1 day', 'e6000000-0000-4000-8000-000000000005')$$,
  'C grants its own same-named resource'
);

select ok(
  not private.has_resource_grant('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000014', 'editor')
  and private.user_resource_grant_role('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000006') = 'viewer',
  'a grant on C''s resource adds nothing to A''s resource of the same id'
);

-- Role and expiry changes ----------------------------------------------------

select lives_ok(
  $$update private.workspace_resource_grants
    set role = 'editor', updated_by = 'e6000000-0000-4000-8000-000000000002'
    where id = 'e6000000-0000-4000-8000-000000000101'$$,
  'an owner-workspace manager changes the role'
);

select throws_ok(
  $$update private.workspace_resource_grants
    set role = 'viewer'
    where id = 'e6000000-0000-4000-8000-000000000101'$$,
  '42501', 'A grant change needs an actor',
  'a server update that leaves updated_by out is refused, not attributed to the previous updater'
);

select throws_ok(
  $$update private.workspace_resource_grants
    set role = 'owner', updated_by = 'e6000000-0000-4000-8000-000000000004'
    where id = 'e6000000-0000-4000-8000-000000000101'$$,
  '42501', null,
  'a grantee member cannot raise their own role'
);

select throws_ok(
  $$update private.workspace_resource_grants
    set role = 'owner', updated_by = 'e6000000-0000-4000-8000-000000000003'
    where id = 'e6000000-0000-4000-8000-000000000101'$$,
  '42501', null,
  'a plain owner-workspace member cannot change the role'
);

select throws_ok(
  $$update private.workspace_resource_grants
    set grantee_ws_id = 'e6000000-0000-4000-8000-000000000012',
      updated_by = 'e6000000-0000-4000-8000-000000000001'
    where id = 'e6000000-0000-4000-8000-000000000101'$$,
  '42501', null,
  'the server cannot move a grant to another workspace'
);

select throws_ok(
  $$update private.workspace_resource_grants
    set expires_at = null, updated_by = 'e6000000-0000-4000-8000-000000000001'
    where id = 'e6000000-0000-4000-8000-000000000101'$$,
  '23514', null,
  'a partner grant cannot drop its expiry'
);

select throws_ok(
  $$update private.workspace_resource_grants
    set expires_at = now() + interval '400 days', updated_by = 'e6000000-0000-4000-8000-000000000001'
    where id = 'e6000000-0000-4000-8000-000000000101'$$,
  '22023', null,
  'an extension beyond 366 days is rejected'
);

select is(
  private.user_resource_grant_role('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000004'),
  'editor',
  'the role change applies to grantee members'
);

-- Revocation -----------------------------------------------------------------

select throws_ok(
  $$update private.workspace_resource_grants
    set revoked_at = now(), updated_by = 'e6000000-0000-4000-8000-000000000004'
    where id = 'e6000000-0000-4000-8000-000000000101'$$,
  '42501', null,
  'a grantee member cannot revoke'
);

select lives_ok(
  $$update private.workspace_resource_grants
    set revoked_at = now() - interval '9 days', updated_by = 'e6000000-0000-4000-8000-000000000002'
    where id = 'e6000000-0000-4000-8000-000000000101'$$,
  'an owner-workspace manager revokes'
);

select ok(
  (
    select revoked_at = now() and revoked_by = 'e6000000-0000-4000-8000-000000000002'
    from private.workspace_resource_grants
    where id = 'e6000000-0000-4000-8000-000000000101'
  ),
  'revocation stamps the database clock and the acting manager'
);

select ok(
  not private.has_resource_grant('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000011', 'viewer'),
  'a revoked grant authorizes nothing'
);

select throws_ok(
  $$update private.workspace_resource_grants
    set revoked_at = null, updated_by = 'e6000000-0000-4000-8000-000000000001'
    where id = 'e6000000-0000-4000-8000-000000000101'$$,
  '42501', null,
  'a revoked grant cannot be restored'
);

select lives_ok(
  $$insert into private.workspace_resource_grants
      (id, resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('e6000000-0000-4000-8000-000000000105', 'research_project', 'lumen',
      'e6000000-0000-4000-8000-000000000010', 'e6000000-0000-4000-8000-000000000011',
      'viewer', now() + interval '1 day', 'e6000000-0000-4000-8000-000000000001')$$,
  'a revoked grantee can be granted again'
);

-- Expiry ---------------------------------------------------------------------

-- Age grant 102 past its expiry without the guard (fixture only).
reset role;
set local session_replication_role = replica;
update private.workspace_resource_grants
set created_at = now() - interval '10 days', expires_at = now() - interval '1 second'
where id = 'e6000000-0000-4000-8000-000000000102';
set local session_replication_role = origin;
set local role service_role;

select ok(
  not private.has_resource_grant('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000014', 'viewer'),
  'an expired grant authorizes nothing'
);

select is(
  private.user_resource_grant_role('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000006'),
  null,
  'an expired grant gives grantee members no role'
);

select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen', 'e6000000-0000-4000-8000-000000000010',
      'e6000000-0000-4000-8000-000000000014', 'viewer', now() + interval '1 day',
      'e6000000-0000-4000-8000-000000000001')$$,
  '23505', null,
  'an expired but unrevoked grant is extended, not duplicated'
);

select lives_ok(
  $$update private.workspace_resource_grants
    set expires_at = now() + interval '5 days', updated_by = 'e6000000-0000-4000-8000-000000000001'
    where id = 'e6000000-0000-4000-8000-000000000102'$$,
  'a manager extends an expired grant'
);

select ok(
  private.has_resource_grant('research_project', 'e6000000-0000-4000-8000-000000000010', 'lumen',
    'e6000000-0000-4000-8000-000000000014', 'viewer'),
  'an extended grant authorizes again'
);

-- Audit ------------------------------------------------------------------------

select results_eq(
  $$select event_type, actor_id::text, old_role, new_role
    from private.workspace_resource_grant_events
    where grant_id = 'e6000000-0000-4000-8000-000000000101'
    order by occurred_at$$,
  $$values
    ('created'::text, 'e6000000-0000-4000-8000-000000000001'::text, null::text, 'reviewer'::text),
    ('updated', 'e6000000-0000-4000-8000-000000000002', 'reviewer', 'editor'),
    ('revoked', 'e6000000-0000-4000-8000-000000000002', 'editor', 'editor')$$,
  'create, role change and revocation are audited with their actors'
);

select is(
  (select count(*)::int from private.workspace_resource_grant_events
   where grant_id = 'e6000000-0000-4000-8000-000000000102'),
  2,
  'an expiry extension is audited'
);

select throws_ok(
  $$insert into private.workspace_resource_grant_events
      (grant_id, event_type, resource_type, resource_id, owner_ws_id, grantee_ws_id, actor_id)
    values (gen_random_uuid(), 'created', 'research_project', 'lumen',
      'e6000000-0000-4000-8000-000000000010', 'e6000000-0000-4000-8000-000000000012',
      'e6000000-0000-4000-8000-000000000001')$$,
  '42501', null,
  'the service role cannot forge an audit event'
);

select throws_ok(
  $$update private.workspace_resource_grant_events set actor_id = null
    where grant_id = 'e6000000-0000-4000-8000-000000000101'$$,
  '42501', null,
  'the service role cannot edit audit events'
);

select throws_ok(
  $$delete from private.workspace_resource_grant_events
    where grant_id = 'e6000000-0000-4000-8000-000000000101'$$,
  '42501', null,
  'the service role cannot delete audit events'
);

select throws_ok(
  $$delete from private.workspace_resource_grants
    where id = 'e6000000-0000-4000-8000-000000000105'$$,
  '42501', null,
  'the service role cannot delete a grant instead of revoking it'
);

reset role;
select set_config('request.jwt.claims', null, true);

-- Even the table owner cannot rewrite the audit while triggers are active.
select throws_ok(
  $$update private.workspace_resource_grant_events set actor_id = null
    where grant_id = 'e6000000-0000-4000-8000-000000000101'$$,
  '42501', null,
  'the database owner cannot edit audit events'
);

select throws_ok(
  $$delete from private.workspace_resource_grant_events$$,
  '42501', null,
  'the database owner cannot delete audit events'
);

select throws_ok(
  $$truncate private.workspace_resource_grant_events$$,
  '42501', null,
  'the database owner cannot truncate audit events'
);

-- Deleting a grantee workspace cascades its grants and audits the removal.
delete from public.workspaces where id = 'e6000000-0000-4000-8000-000000000014';

select ok(
  not exists (
    select 1 from private.workspace_resource_grants
    where grantee_ws_id = 'e6000000-0000-4000-8000-000000000014'
  )
  and exists (
    select 1 from private.workspace_resource_grant_events
    where grant_id = 'e6000000-0000-4000-8000-000000000102' and event_type = 'deleted'
  )
  and (
    select count(*) from private.workspace_resource_grant_events
    where grant_id = 'e6000000-0000-4000-8000-000000000102'
  ) = 3,
  'a workspace deletion removes its grants and keeps their audit trail'
);

select * from finish();
rollback;
