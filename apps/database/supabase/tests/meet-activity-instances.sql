-- Meet activity instances (20261130050103): per workspace + meeting series
-- persistence with workspace-membership RLS and actor-bound service RPCs.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
  ('4c0b0000-0000-4000-8000-000000000001', 'mai-owner@example.com', now(), '{}', '{}'),
  ('4c0b0000-0000-4000-8000-000000000002', 'mai-host@example.com', now(), '{}', '{}'),
  ('4c0b0000-0000-4000-8000-000000000003', 'mai-member@example.com', now(), '{}', '{}'),
  ('4c0b0000-0000-4000-8000-000000000004', 'mai-admin@example.com', now(), '{}', '{}'),
  ('4c0b0000-0000-4000-8000-000000000005', 'mai-outsider@example.com', now(), '{}', '{}'),
  ('4c0b0000-0000-4000-8000-000000000006', 'mai-guest@example.com', now(), '{}', '{}');

insert into public.workspaces (id, name, personal, creator_id) values
  ('4c0b0000-0000-4000-8000-0000000000a1', 'MAI workspace', false, '4c0b0000-0000-4000-8000-000000000001'),
  ('4c0b0000-0000-4000-8000-0000000000a2', 'MAI other', false, '4c0b0000-0000-4000-8000-000000000005');

-- Ordinary members must not inherit admin through workspace defaults.
update public.workspace_default_permissions set enabled = false
where ws_id = '4c0b0000-0000-4000-8000-0000000000a1' and permission = 'admin';

insert into public.workspace_members (ws_id, user_id, type) values
  ('4c0b0000-0000-4000-8000-0000000000a1', '4c0b0000-0000-4000-8000-000000000002', 'MEMBER'),
  ('4c0b0000-0000-4000-8000-0000000000a1', '4c0b0000-0000-4000-8000-000000000003', 'MEMBER'),
  ('4c0b0000-0000-4000-8000-0000000000a1', '4c0b0000-0000-4000-8000-000000000004', 'MEMBER'),
  ('4c0b0000-0000-4000-8000-0000000000a1', '4c0b0000-0000-4000-8000-000000000006', 'GUEST')
on conflict do nothing;

insert into public.workspace_roles (id, ws_id, name)
values ('4c0b0000-0000-4000-8000-0000000000c1', '4c0b0000-0000-4000-8000-0000000000a1', 'MAI admin');
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
values ('4c0b0000-0000-4000-8000-0000000000a1', '4c0b0000-0000-4000-8000-0000000000c1', 'admin', true);
insert into public.workspace_role_members (role_id, user_id)
values ('4c0b0000-0000-4000-8000-0000000000c1', '4c0b0000-0000-4000-8000-000000000004');

insert into public.workspace_meetings (id, ws_id, creator_id, name) values
  ('4c0b0000-0000-4000-8000-0000000000b1', '4c0b0000-0000-4000-8000-0000000000a1', '4c0b0000-0000-4000-8000-000000000002', 'Weekly Sync 1'),
  ('4c0b0000-0000-4000-8000-0000000000b2', '4c0b0000-0000-4000-8000-0000000000a1', '4c0b0000-0000-4000-8000-000000000002', 'Weekly Sync 2'),
  ('4c0b0000-0000-4000-8000-0000000000b3', '4c0b0000-0000-4000-8000-0000000000a1', '4c0b0000-0000-4000-8000-000000000002', 'Standalone Call'),
  ('4c0b0000-0000-4000-8000-0000000000b4', '4c0b0000-0000-4000-8000-0000000000a2', '4c0b0000-0000-4000-8000-000000000005', 'Foreign Call');

insert into public.task_projects (id, ws_id, name, creator_id) values
  ('4c0b0000-0000-4000-8000-0000000000f1', '4c0b0000-0000-4000-8000-0000000000a1', 'Weekly Sync Series', '4c0b0000-0000-4000-8000-000000000002');

insert into private.task_project_links (project_id, ws_id, entity_kind, entity_id, created_by) values
  ('4c0b0000-0000-4000-8000-0000000000f1', '4c0b0000-0000-4000-8000-0000000000a1', 'meeting', '4c0b0000-0000-4000-8000-0000000000b1', '4c0b0000-0000-4000-8000-000000000002'),
  ('4c0b0000-0000-4000-8000-0000000000f1', '4c0b0000-0000-4000-8000-0000000000a1', 'meeting', '4c0b0000-0000-4000-8000-0000000000b2', '4c0b0000-0000-4000-8000-000000000002');

insert into public.workspace_whiteboards (id, ws_id, creator_id, title) values
  ('4c0b0000-0000-4000-8000-0000000000d1', '4c0b0000-0000-4000-8000-0000000000a1', '4c0b0000-0000-4000-8000-000000000002', 'Architecture Board'),
  ('4c0b0000-0000-4000-8000-0000000000d2', '4c0b0000-0000-4000-8000-0000000000a1', '4c0b0000-0000-4000-8000-000000000004', 'Sprint 2 Board'),
  ('4c0b0000-0000-4000-8000-0000000000d3', '4c0b0000-0000-4000-8000-0000000000a2', '4c0b0000-0000-4000-8000-000000000005', 'Foreign Board');

insert into private.learn_playgrounds (id, actor_id, personal_ws_id, name, language) values
  ('4c0b0000-0000-4000-8000-0000000000e1', '4c0b0000-0000-4000-8000-000000000002', '4c0b0000-0000-4000-8000-0000000000a1', 'Host Playground', 'python'),
  ('4c0b0000-0000-4000-8000-0000000000e2', '4c0b0000-0000-4000-8000-000000000004', '4c0b0000-0000-4000-8000-0000000000a1', 'Admin Playground', 'python');

-- Catalog and ACL contract.
select ok((select relrowsecurity from pg_class where oid = 'private.meet_activity_instances'::regclass),
  'meet_activity_instances keeps row level security enabled');
select ok(
  not has_table_privilege('anon', 'private.meet_activity_instances', 'select, insert, update, delete, truncate, references, trigger')
  and not has_table_privilege('authenticated', 'private.meet_activity_instances', 'select, insert, update, delete, truncate, references, trigger'),
  'client roles hold no direct meet_activity_instances privilege'
);
select ok(
  has_table_privilege('service_role', 'private.meet_activity_instances', 'select, insert, update, delete'),
  'service role keeps meet_activity_instances operations'
);
select ok(
  not exists (
    select 1 from pg_class c cross join lateral aclexplode(c.relacl) acl
    where c.oid = 'private.meet_activity_instances'::regclass and acl.grantee = 0
  ),
  'meet_activity_instances has no PUBLIC ACL'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'private'
      and tablename = 'meet_activity_instances'
      and policyname = 'meet_activity_instances_member_select'
      and roles = array['authenticated'::name]
  ),
  'authenticated workspace-membership RLS policy exists'
);
select is(
  (select count(*)::integer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private'
     and p.proname in (
       'resolve_meet_series_key',
       'list_meet_activity_instances',
       'upsert_meet_activity_instance',
       'activate_meet_activity_instance',
       'update_meet_activity_instance_state'
     )
     and p.prosecdef
     and has_function_privilege('service_role', p.oid, 'execute')
     and not has_function_privilege('authenticated', p.oid, 'execute')
     and not has_function_privilege('anon', p.oid, 'execute')
     and p.proconfig = array['search_path=pg_catalog, pg_temp']),
  5,
  'the five RPCs are definer, pinned, and service-only'
);
select ok(
  not has_function_privilege('service_role', 'private.meet_activity_can_manage(uuid,uuid)', 'execute')
  and not has_function_privilege('service_role', 'private.guard_meet_activity_instance_scope()', 'execute')
  and not has_function_privilege('service_role', 'private.guard_meet_activity_instance_meeting_move()', 'execute'),
  'internal helpers and triggers are non-callable'
);

-- Series key resolution.
select is(
  private.resolve_meet_series_key('4c0b0000-0000-4000-8000-0000000000b1'),
  'project:4c0b0000-0000-4000-8000-0000000000f1',
  'linked project meeting resolves project series key'
);
select is(
  private.resolve_meet_series_key('4c0b0000-0000-4000-8000-0000000000b2'),
  private.resolve_meet_series_key('4c0b0000-0000-4000-8000-0000000000b1'),
  'second meeting in same project shares series key'
);
select is(
  private.resolve_meet_series_key('4c0b0000-0000-4000-8000-0000000000b3'),
  'meeting:4c0b0000-0000-4000-8000-0000000000b3',
  'standalone meeting falls back to meeting series key'
);

-- Create once, reuse across recurring meeting in same series.
set local role service_role;

create temp table mai_created as
select (private.upsert_meet_activity_instance(
  '4c0b0000-0000-4000-8000-000000000002',
  '4c0b0000-0000-4000-8000-0000000000b1',
  'board',
  'Architecture Board',
  '4c0b0000-0000-4000-8000-0000000000d1',
  '{"guestAccess":"view"}'::jsonb,
  'reuse_or_create'
)).id as first_id;

select is(
  (private.upsert_meet_activity_instance(
    '4c0b0000-0000-4000-8000-000000000002',
    '4c0b0000-0000-4000-8000-0000000000b2',
    'board',
    'Should Not Replace',
    '4c0b0000-0000-4000-8000-0000000000d2',
    '{}'::jsonb,
    'reuse_or_create'
  )).id,
  (select first_id from mai_created),
  'reuse_or_create reuses the active instance in the next meeting of the same series'
);

select throws_ok(
  format($sql$select private.upsert_meet_activity_instance(
    '4c0b0000-0000-4000-8000-000000000002',
    '4c0b0000-0000-4000-8000-0000000000b1',
    'board', 'Foreign Board', '4c0b0000-0000-4000-8000-0000000000d3', '{}', %L
  )$sql$, mode),
  'P0002', null, mode || ' rejects a board from another workspace'
)
from unnest(array['reuse_or_create', 'create_fresh', 'link_or_activate']) as modes(mode);

select throws_ok(
  $$select private.upsert_meet_activity_instance(
    '4c0b0000-0000-4000-8000-000000000002',
    '4c0b0000-0000-4000-8000-0000000000b1',
    'unknown', 'Invalid Kind'
  )$$,
  '22023', null, 'unknown activity kind is rejected before table writes'
);

select throws_ok(
  $$select private.upsert_meet_activity_instance(
    '4c0b0000-0000-4000-8000-000000000002',
    '4c0b0000-0000-4000-8000-0000000000b1',
    'polls', 'Invalid Link', '4c0b0000-0000-4000-8000-0000000000d1'
  )$$,
  '22023', null, 'metadata-only activities cannot attach resource ids'
);

select throws_ok(
  $$select private.upsert_meet_activity_instance(
    '4c0b0000-0000-4000-8000-000000000002',
    '4c0b0000-0000-4000-8000-0000000000b3',
    'programming', 'Admin Playground', '4c0b0000-0000-4000-8000-0000000000e2',
    '{"kind":"playground","language":"python"}', 'link_or_activate'
  )$$,
  'P0002', null, 'a playground must belong to the meeting host'
);

select is(
  (private.upsert_meet_activity_instance(
    '4c0b0000-0000-4000-8000-000000000002',
    '4c0b0000-0000-4000-8000-0000000000b3',
    'programming', 'Host Playground', '4c0b0000-0000-4000-8000-0000000000e1',
    '{"kind":"playground","language":"python"}', 'link_or_activate'
  )).external_resource_id,
  '4c0b0000-0000-4000-8000-0000000000e1'::uuid,
  'the meeting host can link their own playground'
);

-- Start fresh creates a second instance and marks only it active.
create temp table mai_fresh as
select (private.upsert_meet_activity_instance(
  '4c0b0000-0000-4000-8000-000000000004',
  '4c0b0000-0000-4000-8000-0000000000b2',
  'board',
  'Sprint 2 Board',
  '4c0b0000-0000-4000-8000-0000000000d2',
  '{"guestAccess":"view"}'::jsonb,
  'create_fresh'
)).id as second_id;

select isnt(
  (select second_id from mai_fresh),
  (select first_id from mai_created),
  'create_fresh creates a new instance id'
);
select is(
  (select count(*)::integer from private.list_meet_activity_instances(
    '4c0b0000-0000-4000-8000-000000000003',
    '4c0b0000-0000-4000-8000-0000000000b1',
    'board'
  )),
  2,
  'workspace MEMBER can list both instances in the series'
);
select is(
  (select id from private.list_meet_activity_instances(
    '4c0b0000-0000-4000-8000-000000000003',
    '4c0b0000-0000-4000-8000-0000000000b1',
    'board'
  ) where is_active = true),
  (select second_id from mai_fresh),
  'only the newly created fresh instance is active'
);

-- Switching back reactivates the first instance.
select is(
  (private.activate_meet_activity_instance(
    '4c0b0000-0000-4000-8000-000000000002',
    '4c0b0000-0000-4000-8000-0000000000b2',
    (select first_id from mai_created)
  )).is_active,
  true,
  'host can switch back to an earlier instance in the series'
);

-- Updating metadata works for host and persists.
select is(
  (private.update_meet_activity_instance_state(
    '4c0b0000-0000-4000-8000-000000000002',
    '4c0b0000-0000-4000-8000-0000000000b2',
    (select first_id from mai_created),
    'Architecture Board v2',
    '{"guestAccess":"draw"}'::jsonb
  )).title,
  'Architecture Board v2',
  'host can update instance title and metadata'
);

-- Authorization checks: member cannot mutate, guest and outsider cannot read or mutate.
select throws_ok(
  $$select private.upsert_meet_activity_instance(
    '4c0b0000-0000-4000-8000-000000000003',
    '4c0b0000-0000-4000-8000-0000000000b1',
    'board',
    'Member Board',
    null,
    '{}'::jsonb,
    'create_fresh'
  )$$,
  '42501',
  null,
  'ordinary workspace MEMBER cannot create activity instances'
);
select throws_ok(
  $$select * from private.list_meet_activity_instances(
    '4c0b0000-0000-4000-8000-000000000006',
    '4c0b0000-0000-4000-8000-0000000000b1',
    'board'
  )$$,
  '42501',
  null,
  'workspace GUEST member cannot list activity instances'
);
select throws_ok(
  $$select * from private.list_meet_activity_instances(
    '4c0b0000-0000-4000-8000-000000000005',
    '4c0b0000-0000-4000-8000-0000000000b1',
    'board'
  )$$,
  '42501',
  null,
  'outsider from another workspace cannot list activity instances'
);
select throws_ok(
  $$select private.activate_meet_activity_instance(
    '4c0b0000-0000-4000-8000-000000000005',
    '4c0b0000-0000-4000-8000-0000000000b4',
    (select first_id from mai_created)
  )$$,
  'P0002',
  null,
  'foreign workspace host cannot activate another workspace instance'
);

-- Verify workspace-membership RLS directly under authenticated role (inside rolled-back tx).
reset role;
grant usage on schema private to authenticated;
grant select on table private.meet_activity_instances to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub', '4c0b0000-0000-4000-8000-000000000003', true);
select is(
  (select count(*)::integer from private.meet_activity_instances where activity_kind = 'board'),
  2,
  'RLS allows active workspace MEMBER to see only their workspace instances'
);
select set_config('request.jwt.claim.sub', '4c0b0000-0000-4000-8000-000000000005', true);
select is(
  (select count(*)::integer from private.meet_activity_instances),
  0,
  'RLS hides all instances from outsider in another workspace'
);
select set_config('request.jwt.claim.sub', '4c0b0000-0000-4000-8000-000000000006', true);
select is(
  (select count(*)::integer from private.meet_activity_instances),
  0,
  'RLS hides all instances from GUEST workspace member'
);

reset role;
select * from finish();
rollback;
