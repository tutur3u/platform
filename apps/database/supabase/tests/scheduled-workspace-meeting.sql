begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(10);

-- Fixtures: 6121 creator, 6131 workspace (its insert trigger creates the
-- private system calendars, including the primary one).
insert into auth.users (id)
values ('00000000-0000-4000-8000-000000006121')
on conflict (id) do nothing;

insert into public.workspaces (id, name, personal, creator_id)
values (
  '00000000-0000-4000-8000-000000006131',
  'Scheduled meeting workspace',
  false,
  '00000000-0000-4000-8000-000000006121'
)
on conflict (id) do nothing;

select ok(
  exists (
    select 1 from private.workspace_calendars
    where ws_id = '00000000-0000-4000-8000-000000006131'
      and calendar_type = 'primary'
  ),
  'the workspace has a private primary calendar'
);

set local role service_role;

select lives_ok(
  $$
    select public.create_scheduled_workspace_meeting(
      '00000000-0000-4000-8000-000000006141',
      '00000000-0000-4000-8000-000000006131',
      '00000000-0000-4000-8000-000000006121',
      'Catch-up',
      '2026-12-07 07:00:00+00',
      '2026-12-07 07:30:00+00',
      'enc-title', 'enc-description', 'enc-location', true,
      'https://meet.example.test/ws/meetings/00000000-0000-4000-8000-000000006141'
    )
  $$,
  'service role schedules a meeting on the workspace primary calendar'
);

reset role;

select is(
  (select name from public.workspace_meetings
   where id = '00000000-0000-4000-8000-000000006141'),
  'Catch-up',
  'the meeting row exists'
);

select is(
  (select count(*)::integer from public.workspace_calendar_events
   where ws_id = '00000000-0000-4000-8000-000000006131'
     and scheduling_metadata->>'meeting_id'
       = '00000000-0000-4000-8000-000000006141'),
  1,
  'exactly one calendar event links the meeting'
);

select is(
  (select event.source_calendar_id from public.workspace_calendar_events event
   where event.scheduling_metadata->>'meeting_id'
     = '00000000-0000-4000-8000-000000006141'),
  (select calendar.id from private.workspace_calendars calendar
   where calendar.ws_id = '00000000-0000-4000-8000-000000006131'
     and calendar.calendar_type = 'primary'),
  'the calendar event is on the primary calendar'
);

select is(
  (select end_at from public.workspace_calendar_events
   where scheduling_metadata->>'meeting_id'
     = '00000000-0000-4000-8000-000000006141'),
  '2026-12-07 07:30:00+00'::timestamptz,
  'the calendar event keeps the requested end time'
);

set local role service_role;

select throws_ok(
  $$
    select public.create_scheduled_workspace_meeting(
      '00000000-0000-4000-8000-000000006142',
      '00000000-0000-4000-8000-000000006131',
      '00000000-0000-4000-8000-000000006121',
      'Backwards',
      '2026-12-07 08:00:00+00',
      '2026-12-07 08:00:00+00',
      'enc-title', 'enc-description', 'enc-location', true,
      'https://meet.example.test/ws/meetings/backwards'
    )
  $$,
  'P0001',
  'meeting end time must be after its start time',
  'an end time at or before the start is rejected'
);

reset role;

select ok(
  not has_function_privilege(
    'authenticated',
    'public.create_scheduled_workspace_meeting(uuid, uuid, uuid, text, timestamptz, timestamptz, text, text, text, boolean, text)',
    'execute'
  ),
  'authenticated users cannot call the scheduler directly'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.create_scheduled_workspace_meeting(uuid, uuid, uuid, text, timestamptz, timestamptz, text, text, text, boolean, text)',
    'execute'
  ),
  'anonymous users cannot call the scheduler directly'
);

select is(
  (select proconfig from pg_proc
   where oid = 'public.create_scheduled_workspace_meeting(uuid, uuid, uuid, text, timestamptz, timestamptz, text, text, text, boolean, text)'::regprocedure),
  array['search_path=pg_catalog, pg_temp'],
  'the scheduler runs with the hardened definer search path'
);

select * from finish();
rollback;
