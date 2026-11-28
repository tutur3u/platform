begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(33);

-- Privileges -----------------------------------------------------------------
select ok(
  not has_table_privilege('anon', 'private.upskii_link_workspaces', 'select, insert, update, delete')
  and not has_table_privilege('authenticated', 'private.upskii_link_workspaces', 'select, insert, update, delete')
  and has_table_privilege('service_role', 'private.upskii_link_workspaces', 'select')
  and not has_table_privilege('service_role', 'private.upskii_link_workspaces', 'insert, update, delete'),
  'only the service role reads workspace choices, and nobody writes them directly'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'private.upskii_link_workspaces'::regclass),
  'workspace choices enable RLS'
);
select ok(
  not has_function_privilege('anon', 'private.set_upskii_link_workspace(uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.set_upskii_link_workspace(uuid,uuid,uuid)', 'execute')
  and has_function_privilege('service_role', 'private.set_upskii_link_workspace(uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.upskii_workspace_options(uuid,uuid)', 'execute')
  and has_function_privilege('service_role', 'private.upskii_workspace_options(uuid,uuid)', 'execute'),
  'only the service role can list options or record a choice'
);
select ok(
  not has_function_privilege('service_role', 'private.upskii_workspace_ineligibility(uuid,uuid)', 'execute')
  and not has_function_privilege('service_role', 'private.upskii_workspace_ineligibility_locked(uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.upskii_room_workspace_allowed(uuid,uuid,uuid)', 'execute'),
  'the eligibility helpers are not callable from clients'
);

-- Fixtures -------------------------------------------------------------------
select set_config('request.jwt.claims', '{}', true);
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values
  ('e3a55000-0000-4000-8000-000000000001', 'ws-teacher@example.com', now(), '{}'::jsonb, '{}'::jsonb),
  ('e3a55000-0000-4000-8000-000000000002', 'ws-owner@example.com', now(), '{}'::jsonb, '{}'::jsonb);
insert into private.external_account_links (id, provider, external_subject, user_id)
values ('e3a55000-0000-4000-8000-000000000010', 'upskii', 'ws-teacher-subject', 'e3a55000-0000-4000-8000-000000000001');
insert into private.upskii_live_class_grants (link_id)
values ('e3a55000-0000-4000-8000-000000000010');

-- Owned by someone else: role grant, no permission, guest, member default,
-- not a member, deleted.
insert into public.workspaces (id, name, personal, creator_id)
values
  ('e3a55000-0000-4000-8000-0000000000a1', 'Role grant', false, 'e3a55000-0000-4000-8000-000000000002'),
  ('e3a55000-0000-4000-8000-0000000000a2', 'No permission', false, 'e3a55000-0000-4000-8000-000000000002'),
  ('e3a55000-0000-4000-8000-0000000000a3', 'Guest', false, 'e3a55000-0000-4000-8000-000000000002'),
  ('e3a55000-0000-4000-8000-0000000000a4', 'Member default', false, 'e3a55000-0000-4000-8000-000000000002'),
  ('e3a55000-0000-4000-8000-0000000000a5', 'Outsider', false, 'e3a55000-0000-4000-8000-000000000002'),
  ('e3a55000-0000-4000-8000-0000000000a6', 'Deleted', false, 'e3a55000-0000-4000-8000-000000000002'),
  ('e3a55000-0000-4000-8000-0000000000a7', 'Own team', false, 'e3a55000-0000-4000-8000-000000000001'),
  ('e3a55000-0000-4000-8000-0000000000a8', 'Admin role', false, 'e3a55000-0000-4000-8000-000000000002');
insert into public.workspace_members (ws_id, user_id, type)
values
  ('e3a55000-0000-4000-8000-0000000000a1', 'e3a55000-0000-4000-8000-000000000001', 'MEMBER'),
  ('e3a55000-0000-4000-8000-0000000000a2', 'e3a55000-0000-4000-8000-000000000001', 'MEMBER'),
  ('e3a55000-0000-4000-8000-0000000000a3', 'e3a55000-0000-4000-8000-000000000001', 'GUEST'),
  ('e3a55000-0000-4000-8000-0000000000a4', 'e3a55000-0000-4000-8000-000000000001', 'MEMBER'),
  ('e3a55000-0000-4000-8000-0000000000a6', 'e3a55000-0000-4000-8000-000000000001', 'MEMBER'),
  ('e3a55000-0000-4000-8000-0000000000a8', 'e3a55000-0000-4000-8000-000000000001', 'MEMBER')
on conflict do nothing;
-- Guests cannot hold workspace roles (guard_role_member_requires_membership),
-- so the guest case relies on a GUEST default permission below.
insert into public.workspace_roles (id, ws_id, name)
values
  ('e3a55000-0000-4000-8000-0000000000b1', 'e3a55000-0000-4000-8000-0000000000a1', 'Integrations'),
  ('e3a55000-0000-4000-8000-0000000000b8', 'e3a55000-0000-4000-8000-0000000000a8', 'Admins');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled)
values
  ('e3a55000-0000-4000-8000-0000000000b1', 'e3a55000-0000-4000-8000-0000000000a1', 'manage_workspace_integrations', true),
  ('e3a55000-0000-4000-8000-0000000000b8', 'e3a55000-0000-4000-8000-0000000000a8', 'admin', true);
insert into public.workspace_role_members (role_id, user_id)
values
  ('e3a55000-0000-4000-8000-0000000000b1', 'e3a55000-0000-4000-8000-000000000001'),
  ('e3a55000-0000-4000-8000-0000000000b8', 'e3a55000-0000-4000-8000-000000000001');
insert into public.workspace_default_permissions (ws_id, permission, enabled, member_type)
values
  ('e3a55000-0000-4000-8000-0000000000a4', 'manage_workspace_integrations', true, 'MEMBER'),
  -- A GUEST default never qualifies a guest.
  ('e3a55000-0000-4000-8000-0000000000a3', 'manage_workspace_integrations', true, 'GUEST')
on conflict (ws_id, permission, member_type) do update set enabled = true;
update public.workspaces set deleted = true where id = 'e3a55000-0000-4000-8000-0000000000a6';

-- Eligibility ----------------------------------------------------------------
create temporary table personal_ws on commit drop as
select id from public.workspaces
where personal is true and creator_id = 'e3a55000-0000-4000-8000-000000000001';
grant select on personal_ws to service_role;
select is((select count(*)::int from personal_ws), 1, 'signup created the teacher''s personal workspace');

select is(private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000001', (select id from personal_ws)), null, 'the personal workspace is eligible');
select is(private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a7'), null, 'a workspace the teacher created is eligible');
select is(private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a1'), null, 'a member with the permission through a role is eligible');
select is(private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a4'), null, 'a member with the permission as a MEMBER default is eligible');
select is(private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a8'), null, 'a member with the admin permission through a role is eligible');
select is(private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a2'), 'missing_permission', 'a member without the permission is not eligible');
select is(private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a3'), 'not_member', 'a guest is not eligible even with a guest default permission');
select is(private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a5'), 'not_member', 'a workspace without membership is not eligible');
select is(private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a6'), 'not_found', 'a deleted workspace is not eligible');
select is(
  private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000002',
    (select id from personal_ws)),
  'not_member',
  'another person''s personal workspace is not eligible'
);

select is(
  (select count(*)::int from public.workspaces as ws
   where ws.id::text like 'e3a55000-%'
     and private.upskii_workspace_ineligibility_locked('e3a55000-0000-4000-8000-000000000001', ws.id)
       is distinct from private.upskii_workspace_ineligibility('e3a55000-0000-4000-8000-000000000001', ws.id)),
  0,
  'the locking check gives the same answer as the read-only one for every fixture'
);

set local role service_role;
select is(
  (select array_agg(ws_id::text || ':' || coalesce(ineligible_reason, 'ok') order by ws_id)
   from private.upskii_workspace_options('e3a55000-0000-4000-8000-000000000001')
   where ws_id::text like 'e3a55000-%'),
  array[
    'e3a55000-0000-4000-8000-0000000000a1:ok',
    'e3a55000-0000-4000-8000-0000000000a2:missing_permission',
    'e3a55000-0000-4000-8000-0000000000a3:not_member',
    'e3a55000-0000-4000-8000-0000000000a4:ok',
    'e3a55000-0000-4000-8000-0000000000a7:ok',
    'e3a55000-0000-4000-8000-0000000000a8:ok'
  ],
  'options list the teacher''s own workspaces with reasons, never outsiders or deleted ones'
);
select ok(
  (select bool_and(tier is not null) from private.upskii_workspace_options('e3a55000-0000-4000-8000-000000000001')),
  'every option carries a tier'
);
select is(
  (select array_agg(ws_id) from private.upskii_workspace_options('e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a2')),
  array['e3a55000-0000-4000-8000-0000000000a2'::uuid],
  'options can be narrowed to one workspace'
);

-- Recording a choice -----------------------------------------------------------
select is(private.set_upskii_link_workspace('e3a55000-0000-4000-8000-000000000010', 'e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a2'), 'missing_permission', 'an ineligible workspace is refused');
select is(private.set_upskii_link_workspace('e3a55000-0000-4000-8000-000000000010', 'e3a55000-0000-4000-8000-000000000002', 'e3a55000-0000-4000-8000-0000000000a1'), 'not_linked', 'another user cannot choose for this link');
select is((select count(*)::int from private.upskii_link_workspaces), 0, 'refused choices write nothing');

-- Rooms before any choice stay in the personal workspace.
select is(
  public.open_upskii_live_class_room('ws-class', 'e3a55000-0000-4000-8000-000000000010', 'ws-teacher-subject',
    'e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a1', 'Class') ->> 'kind',
  'denied',
  'without a choice, a team workspace is refused'
);
create temporary table first_room on commit drop as
select (public.open_upskii_live_class_room('ws-class', 'e3a55000-0000-4000-8000-000000000010', 'ws-teacher-subject',
  'e3a55000-0000-4000-8000-000000000001', (select id from personal_ws), 'Class') ->> 'meetingId')::uuid as id;
select isnt((select id from first_room), null, 'without a choice, the personal workspace opens a room');

select is(private.set_upskii_link_workspace('e3a55000-0000-4000-8000-000000000010', 'e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a1'), 'ok', 'an eligible workspace is recorded');
select is((select ws_id from private.upskii_link_workspaces where link_id = 'e3a55000-0000-4000-8000-000000000010'), 'e3a55000-0000-4000-8000-0000000000a1'::uuid, 'the choice is stored on the link');

select is(
  public.open_upskii_live_class_room('ws-class', 'e3a55000-0000-4000-8000-000000000010', 'ws-teacher-subject',
    'e3a55000-0000-4000-8000-000000000001', (select id from personal_ws), 'Class') ->> 'kind',
  'denied',
  'after a choice, the personal workspace is refused'
);
create temporary table team_room on commit drop as
select (public.open_upskii_live_class_room('ws-class', 'e3a55000-0000-4000-8000-000000000010', 'ws-teacher-subject',
  'e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a1', 'Class') ->> 'meetingId')::uuid as id;
select ok(
  (select id from team_room) is not null and (select id from team_room) <> (select id from first_room),
  'the class opens a new room in the chosen workspace'
);
select is(
  (select ws_id from public.workspace_meetings where id = (select id from team_room)),
  'e3a55000-0000-4000-8000-0000000000a1'::uuid,
  'the new room belongs to the chosen workspace'
);

-- The QA-aware initializer follows the same choice for an ordinary teacher.
select is(
  public.open_upskii_live_class_room_with_qa_grant('ws-class-2', 'e3a55000-0000-4000-8000-000000000010', 'ws-teacher-subject',
    'e3a55000-0000-4000-8000-000000000001', (select id from personal_ws), 'Class') ->> 'kind',
  'denied',
  'the QA-aware initializer refuses the personal workspace after a choice'
);
select is(
  public.open_upskii_live_class_room_with_qa_grant('ws-class-2', 'e3a55000-0000-4000-8000-000000000010', 'ws-teacher-subject',
    'e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a1', 'Class') ->> 'kind',
  'room',
  'the QA-aware initializer opens the room in the chosen workspace'
);

-- Losing the permission stops new starts without changing the choice.
reset role;
update public.workspace_role_permissions set enabled = false
where role_id = 'e3a55000-0000-4000-8000-0000000000b1';
set local role service_role;
select is(
  public.open_upskii_live_class_room('ws-class', 'e3a55000-0000-4000-8000-000000000010', 'ws-teacher-subject',
    'e3a55000-0000-4000-8000-000000000001', 'e3a55000-0000-4000-8000-0000000000a1', 'Class') ->> 'kind',
  'denied',
  'a chosen workspace that lost the permission is refused'
);
reset role;

-- Unlinking removes the choice.
delete from private.external_account_links where id = 'e3a55000-0000-4000-8000-000000000010';
select is((select count(*)::int from private.upskii_link_workspaces), 0, 'deleting the link deletes its choice');

select * from finish();
rollback;
