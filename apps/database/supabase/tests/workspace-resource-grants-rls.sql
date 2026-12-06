-- Workspace resource grants: client-role RLS matrix. Clients hold no grant on
-- the private tables; this suite adds a transaction-local grant so the
-- authenticated policies are reachable and proves they still fence every
-- path (owner managers read and write, grantee members read only their own
-- grants, everyone else sees nothing).
begin;

create extension if not exists pgtap with schema extensions;

set local search_path = public, extensions;

select plan(29);

-- Same fixture shape as workspace-resource-grants-lifecycle.sql.
--   01 creator of A      02 manager of A   03 plain member of A
--   04 member of B       05 creator of C   06 member of D
select set_config('request.jwt.claims', null, true);

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
select ('e6100000-0000-4000-8000-0000000000' || n)::uuid,
  'rg-rls-' || n || '@example.com', now(), '{}'::jsonb, '{}'::jsonb
from unnest(array['01', '02', '03', '04', '05', '06']) n;

insert into public.workspaces (id, name, personal, creator_id) values
  ('e6100000-0000-4000-8000-000000000010', 'rg-rls owner A', false, 'e6100000-0000-4000-8000-000000000001'),
  ('e6100000-0000-4000-8000-000000000011', 'rg-rls grantee B', false, 'e6100000-0000-4000-8000-000000000004'),
  ('e6100000-0000-4000-8000-000000000012', 'rg-rls other C', false, 'e6100000-0000-4000-8000-000000000005'),
  ('e6100000-0000-4000-8000-000000000014', 'rg-rls grantee D', false, 'e6100000-0000-4000-8000-000000000006');

insert into public.workspace_members (ws_id, user_id, type) values
  ('e6100000-0000-4000-8000-000000000010', 'e6100000-0000-4000-8000-000000000002', 'MEMBER'),
  ('e6100000-0000-4000-8000-000000000010', 'e6100000-0000-4000-8000-000000000003', 'MEMBER')
on conflict do nothing;

delete from public.workspace_default_permissions
where ws_id = 'e6100000-0000-4000-8000-000000000010';

insert into public.workspace_roles (id, ws_id, name)
values ('e6100000-0000-4000-8000-000000000020', 'e6100000-0000-4000-8000-000000000010', 'Grant managers');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled)
values ('e6100000-0000-4000-8000-000000000020', 'e6100000-0000-4000-8000-000000000010', 'manage_workspace_members', true);
insert into public.workspace_role_members (role_id, user_id)
values ('e6100000-0000-4000-8000-000000000020', 'e6100000-0000-4000-8000-000000000002');

-- Seed through the server path: A shares with B and with D; C shares its own
-- resource with D.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
insert into private.workspace_resource_grants
  (id, resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
values
  ('e6100000-0000-4000-8000-000000000101', 'research_project', 'lumen',
    'e6100000-0000-4000-8000-000000000010', 'e6100000-0000-4000-8000-000000000011',
    'reviewer', now() + interval '30 days', 'e6100000-0000-4000-8000-000000000001'),
  ('e6100000-0000-4000-8000-000000000102', 'research_project', 'lumen',
    'e6100000-0000-4000-8000-000000000010', 'e6100000-0000-4000-8000-000000000014',
    'viewer', now() + interval '30 days', 'e6100000-0000-4000-8000-000000000001'),
  ('e6100000-0000-4000-8000-000000000103', 'research_project', 'atlas',
    'e6100000-0000-4000-8000-000000000012', 'e6100000-0000-4000-8000-000000000014',
    'viewer', now() + interval '30 days', 'e6100000-0000-4000-8000-000000000005');
reset role;

-- Make the policies reachable for this transaction only.
grant usage on schema private to authenticated;
grant select, insert on private.workspace_resource_grants to authenticated;
grant update (role, expires_at, updated_by, revoked_at)
  on private.workspace_resource_grants to authenticated;
grant select, insert on private.workspace_resource_grant_events to authenticated;

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text,
    true
  );
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated;

-- Reads ------------------------------------------------------------------------

select pg_temp.act_as('e6100000-0000-4000-8000-000000000001');
set local role authenticated;
select results_eq(
  $$select id::text from private.workspace_resource_grants order by id$$,
  $$values ('e6100000-0000-4000-8000-000000000101'), ('e6100000-0000-4000-8000-000000000102')$$,
  'the owner-workspace creator sees every grant of A and nothing of C'
);
reset role;

select pg_temp.act_as('e6100000-0000-4000-8000-000000000002');
set local role authenticated;
select is(
  (select count(*)::int from private.workspace_resource_grants),
  2,
  'an owner-workspace manager sees the grants of A'
);
select is(
  (select count(*)::int from private.workspace_resource_grant_events),
  2,
  'an owner-workspace manager sees the audit of A'
);
reset role;

select pg_temp.act_as('e6100000-0000-4000-8000-000000000003');
set local role authenticated;
select is(
  (select count(*)::int from private.workspace_resource_grants),
  0,
  'a plain owner-workspace member sees no grant'
);
select is(
  (select count(*)::int from private.workspace_resource_grant_events),
  0,
  'a plain owner-workspace member sees no audit'
);
reset role;

select pg_temp.act_as('e6100000-0000-4000-8000-000000000004');
set local role authenticated;
select results_eq(
  $$select id::text from private.workspace_resource_grants order by id$$,
  $$values ('e6100000-0000-4000-8000-000000000101')$$,
  'a grantee member sees only the grant made to their workspace'
);
select is(
  (select count(*)::int from private.workspace_resource_grant_events),
  0,
  'a grantee member sees no audit'
);
reset role;

select pg_temp.act_as('e6100000-0000-4000-8000-000000000006');
set local role authenticated;
select results_eq(
  $$select id::text from private.workspace_resource_grants order by id$$,
  $$values ('e6100000-0000-4000-8000-000000000102'), ('e6100000-0000-4000-8000-000000000103')$$,
  'a member of D sees the grants to D from both owners and nothing else'
);
reset role;

select pg_temp.act_as('e6100000-0000-4000-8000-000000000005');
set local role authenticated;
select results_eq(
  $$select id::text from private.workspace_resource_grants order by id$$,
  $$values ('e6100000-0000-4000-8000-000000000103')$$,
  'the creator of C sees only the grants of C'
);
reset role;

set local role anon;
select throws_ok(
  $$select count(*) from private.workspace_resource_grants$$,
  '42501', null,
  'anon cannot read grants even with the transaction-local grant'
);
reset role;

-- Writes -----------------------------------------------------------------------

select pg_temp.act_as('e6100000-0000-4000-8000-000000000002');
set local role authenticated;
select lives_ok(
  $$insert into private.workspace_resource_grants
      (id, resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('e6100000-0000-4000-8000-000000000104', 'research_project', 'lumen',
      'e6100000-0000-4000-8000-000000000010', 'e6100000-0000-4000-8000-000000000012',
      'viewer', now() + interval '1 day', 'e6100000-0000-4000-8000-000000000002')$$,
  'an owner-workspace manager creates a grant as themselves'
);
select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'beacon', 'e6100000-0000-4000-8000-000000000010',
      'e6100000-0000-4000-8000-000000000012', 'viewer', now() + interval '1 day',
      'e6100000-0000-4000-8000-000000000001')$$,
  '42501', null,
  'a manager cannot record another user as the actor'
);
select lives_ok(
  $$update private.workspace_resource_grants
    set role = 'editor', updated_by = 'e6100000-0000-4000-8000-000000000002'
    where id = 'e6100000-0000-4000-8000-000000000101'$$,
  'an owner-workspace manager changes a role'
);
reset role;

select pg_temp.act_as('e6100000-0000-4000-8000-000000000003');
set local role authenticated;
select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'beacon', 'e6100000-0000-4000-8000-000000000010',
      'e6100000-0000-4000-8000-000000000012', 'viewer', now() + interval '1 day',
      'e6100000-0000-4000-8000-000000000003')$$,
  '42501', null,
  'a plain owner-workspace member cannot create a grant'
);
reset role;

select pg_temp.act_as('e6100000-0000-4000-8000-000000000004');
set local role authenticated;
select is_empty(
  $$update private.workspace_resource_grants
    set role = 'owner', updated_by = 'e6100000-0000-4000-8000-000000000004'
    where id = 'e6100000-0000-4000-8000-000000000101'
    returning id$$,
  'a grantee member cannot raise their own role'
);
select is_empty(
  $$update private.workspace_resource_grants
    set revoked_at = now(), updated_by = 'e6100000-0000-4000-8000-000000000004'
    where id = 'e6100000-0000-4000-8000-000000000101'
    returning id$$,
  'a grantee member cannot revoke'
);
select throws_ok(
  $$insert into private.workspace_resource_grants
      (resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('research_project', 'lumen', 'e6100000-0000-4000-8000-000000000010',
      'e6100000-0000-4000-8000-000000000011', 'owner', now() + interval '1 day',
      'e6100000-0000-4000-8000-000000000004')$$,
  '42501', null,
  'a grantee member cannot grant themselves a role'
);
select throws_ok(
  $$insert into private.workspace_resource_grant_events
      (grant_id, event_type, resource_type, resource_id, owner_ws_id, grantee_ws_id, actor_id)
    values (gen_random_uuid(), 'revoked', 'research_project', 'lumen',
      'e6100000-0000-4000-8000-000000000010', 'e6100000-0000-4000-8000-000000000011',
      'e6100000-0000-4000-8000-000000000004')$$,
  '42501', null,
  'a client cannot write an audit event directly'
);
reset role;

select pg_temp.act_as('e6100000-0000-4000-8000-000000000005');
set local role authenticated;
select is_empty(
  $$update private.workspace_resource_grants
    set revoked_at = now(), updated_by = 'e6100000-0000-4000-8000-000000000005'
    where id = 'e6100000-0000-4000-8000-000000000101'
    returning id$$,
  'a manager of another workspace cannot revoke an A grant'
);
reset role;

select is(
  (select role from private.workspace_resource_grants where id = 'e6100000-0000-4000-8000-000000000101'),
  'editor',
  'only the owner-workspace manager change applied'
);

select ok(
  (select revoked_at is null from private.workspace_resource_grants where id = 'e6100000-0000-4000-8000-000000000101'),
  'the grant stays live after the rejected revocations'
);

select results_eq(
  $$select event_type, actor_id::text from private.workspace_resource_grant_events
    where grant_id in ('e6100000-0000-4000-8000-000000000101', 'e6100000-0000-4000-8000-000000000104')
    order by occurred_at$$,
  $$values
    ('created'::text, 'e6100000-0000-4000-8000-000000000001'::text),
    ('created', 'e6100000-0000-4000-8000-000000000002'),
    ('updated', 'e6100000-0000-4000-8000-000000000002')$$,
  'client-role writes are audited with the acting user'
);

-- The RLS layer on its own: with the guard trigger off for this transaction,
-- the insert and update WITH CHECK still refuse an actor other than auth.uid().
alter table private.workspace_resource_grants
  disable trigger workspace_resource_grants_guard;
select pg_temp.act_as('e6100000-0000-4000-8000-000000000002');
set local role authenticated;
select throws_ok(
  $$insert into private.workspace_resource_grants
      (id, resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('e6100000-0000-4000-8000-000000000105', 'research_project', 'forged',
      'e6100000-0000-4000-8000-000000000010', 'e6100000-0000-4000-8000-000000000012',
      'viewer', now() + interval '1 day', 'e6100000-0000-4000-8000-000000000001')$$,
  '42501', 'new row violates row-level security policy for table "workspace_resource_grants"',
  'RLS alone rejects an end-user insert that names another user as the actor'
);
select throws_ok(
  $$update private.workspace_resource_grants
    set role = 'viewer', updated_by = 'e6100000-0000-4000-8000-000000000001'
    where id = 'e6100000-0000-4000-8000-000000000101'$$,
  '42501', 'new row violates row-level security policy for table "workspace_resource_grants"',
  'RLS alone rejects an end-user update that names another user as the actor'
);
reset role;
alter table private.workspace_resource_grants
  enable trigger workspace_resource_grants_guard;

-- An end-user update that leaves updated_by out of its SET list is stamped
-- with the acting user, not left with the previous updater.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
update private.workspace_resource_grants
  set role = 'reviewer', updated_by = 'e6100000-0000-4000-8000-000000000001'
  where id = 'e6100000-0000-4000-8000-000000000102';
reset role;
select pg_temp.act_as('e6100000-0000-4000-8000-000000000002');
set local role authenticated;
select lives_ok(
  $$update private.workspace_resource_grants
    set role = 'viewer'
    where id = 'e6100000-0000-4000-8000-000000000102'$$,
  'an end-user update may leave updated_by out'
);
reset role;
select is(
  (select updated_by::text from private.workspace_resource_grants where id = 'e6100000-0000-4000-8000-000000000102'),
  'e6100000-0000-4000-8000-000000000002',
  'an update without updated_by is attributed to the acting user'
);
select is(
  (select actor_id::text from private.workspace_resource_grant_events
    where grant_id = 'e6100000-0000-4000-8000-000000000102'
      and old_role = 'reviewer' and new_role = 'viewer'),
  'e6100000-0000-4000-8000-000000000002',
  'the audit event of that update names the acting user'
);

-- The guard on its own: as the table owner, RLS does not apply, but the
-- request still carries an end-user JWT, so the guard binds the actor to
-- auth.uid() and refuses any other named actor.
select pg_temp.act_as('e6100000-0000-4000-8000-000000000002');
select throws_ok(
  $$insert into private.workspace_resource_grants
      (id, resource_type, resource_id, owner_ws_id, grantee_ws_id, role, expires_at, created_by)
    values ('e6100000-0000-4000-8000-000000000106', 'research_project', 'forged-owner',
      'e6100000-0000-4000-8000-000000000010', 'e6100000-0000-4000-8000-000000000012',
      'viewer', now() + interval '1 day', 'e6100000-0000-4000-8000-000000000001')$$,
  '42501', 'A client may only act as itself',
  'the guard alone rejects an end-user insert that names another user as the actor'
);
select throws_ok(
  $$update private.workspace_resource_grants
    set role = 'viewer', updated_by = 'e6100000-0000-4000-8000-000000000001'
    where id = 'e6100000-0000-4000-8000-000000000101'$$,
  '42501', 'A client may only act as itself',
  'the guard alone rejects an end-user update that names another user as the actor'
);
select set_config('request.jwt.claims', null, true);

select * from finish();
rollback;
