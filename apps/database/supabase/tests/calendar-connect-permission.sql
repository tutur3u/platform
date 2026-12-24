begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(12);

-- ...8841 is a member, ...8842 a member with the calendar permission and
-- ...8843 is outside the workspace.
insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000008841'),
  ('00000000-0000-4000-8000-000000008842'),
  ('00000000-0000-4000-8000-000000008843')
on conflict (id) do nothing;

insert into public.workspaces (id, name, personal, creator_id)
values (
  '00000000-0000-4000-8000-000000008851',
  'Calendar Connect Workspace',
  false,
  '00000000-0000-4000-8000-000000008842'
)
on conflict (id) do nothing;

insert into public.workspace_members (ws_id, user_id, type)
values
  (
    '00000000-0000-4000-8000-000000008851',
    '00000000-0000-4000-8000-000000008841',
    'MEMBER'
  ),
  (
    '00000000-0000-4000-8000-000000008851',
    '00000000-0000-4000-8000-000000008842',
    'MEMBER'
  )
on conflict (ws_id, user_id) do update set type = excluded.type;

-- Only the role below grants the permission.
update public.workspace_default_permissions set enabled = false
where ws_id = '00000000-0000-4000-8000-000000008851'
  and permission in ('admin', 'manage_calendar');

insert into public.workspace_roles (id, ws_id, name)
values (
  '00000000-0000-4000-8000-000000008861',
  '00000000-0000-4000-8000-000000008851',
  'Calendar manager'
)
on conflict (id) do nothing;

insert into public.workspace_role_permissions (
  ws_id, role_id, permission, enabled
)
values (
  '00000000-0000-4000-8000-000000008851',
  '00000000-0000-4000-8000-000000008861',
  'manage_calendar',
  true
)
on conflict (ws_id, permission, role_id)
do update set enabled = excluded.enabled;

insert into public.workspace_role_members (role_id, user_id)
values (
  '00000000-0000-4000-8000-000000008861',
  '00000000-0000-4000-8000-000000008842'
)
on conflict (role_id, user_id) do nothing;

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000008841',
  true
);
set local role authenticated;

select throws_ok(
  $$select public.get_or_create_external_calendar(
      '00000000-0000-4000-8000-000000008851',
      'team@example.test', 'Team', 'RED', 'google'
    )$$,
  '42501',
  'Forbidden: Connecting a calendar needs manage_calendar',
  'a member without manage_calendar cannot connect a calendar'
);

reset role;

select is(
  (
    select count(*)::integer
    from private.workspace_calendars
    where ws_id = '00000000-0000-4000-8000-000000008851'
      and not is_system
  ),
  0,
  'a refused call creates no calendar'
);

select is(
  (
    select count(*)::integer
    from public.calendar_connections
    where ws_id = '00000000-0000-4000-8000-000000008851'
  ),
  0,
  'a refused call creates no connection'
);

select set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000008842',
  true
);
set local role authenticated;

select lives_ok(
  $$select public.get_or_create_external_calendar(
      '00000000-0000-4000-8000-000000008851',
      'team@example.test', 'Team', 'RED', 'google'
    )$$,
  'a member with manage_calendar connects a calendar'
);

reset role;

select results_eq(
  $$select wc.name::text, cc.calendar_name::text, cc.calendar_id::text,
      cc.provider::text, cc.is_enabled
    from public.calendar_connections cc
    join private.workspace_calendars wc on wc.id = cc.workspace_calendar_id
    where cc.ws_id = '00000000-0000-4000-8000-000000008851'$$,
  $$values (
      'Team'::text, 'Team'::text, 'team@example.test'::text, 'google'::text, true
    )$$,
  'the call creates one calendar with its connection'
);

-- Lets the member's call below be compared with the id the manager created.
select set_config(
  'test.connected_calendar',
  (
    select workspace_calendar_id::text
    from public.calendar_connections
    where ws_id = '00000000-0000-4000-8000-000000008851'
  ),
  true
);

select set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000008841',
  true
);
set local role authenticated;

select is(
  public.get_or_create_external_calendar(
    '00000000-0000-4000-8000-000000008851',
    'team@example.test', 'Renamed', 'RED', 'google'
  )::text,
  current_setting('test.connected_calendar'),
  'a member gets the id of a calendar that is already connected'
);

select throws_ok(
  $$select public.get_or_create_external_calendar(
      '00000000-0000-4000-8000-000000008851',
      'other@example.test', 'Other', 'RED', 'google'
    )$$,
  '42501',
  'Forbidden: Connecting a calendar needs manage_calendar',
  'a member cannot connect another calendar'
);

select set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000008843',
  true
);

select throws_ok(
  $$select public.get_or_create_external_calendar(
      '00000000-0000-4000-8000-000000008851',
      'team@example.test', 'Team', 'RED', 'google'
    )$$,
  'P0001',
  'Forbidden: User is not a member of this workspace',
  'someone outside the workspace is refused'
);

select set_config('request.jwt.claim.sub', '', true);

select throws_ok(
  $$select public.get_or_create_external_calendar(
      '00000000-0000-4000-8000-000000008851',
      'team@example.test', 'Team', 'RED', 'google'
    )$$,
  'P0001',
  'Unauthorized: No authenticated user',
  'a call without a user is refused'
);

reset role;

select is(
  (
    select count(*)::integer
    from public.calendar_connections
    where ws_id = '00000000-0000-4000-8000-000000008851'
  ),
  1,
  'only the permitted call created a connection'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.get_or_create_external_calendar(uuid,text,text,text,public.calendar_provider)',
    'execute'
  ),
  'authenticated keeps execute on the function'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.get_or_create_external_calendar(uuid,text,text,text,public.calendar_provider)',
    'execute'
  ),
  'anon cannot execute the function'
);

select * from finish();

rollback;
