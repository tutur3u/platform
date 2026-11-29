begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(21);

insert into public.users (id, display_name) values
  ('8ea00000-0000-4000-8000-000000000001', 'Event admin'),
  ('8ea00000-0000-4000-8000-000000000002', 'Event attendee');
update public.workspaces set creator_id = '8ea00000-0000-4000-8000-000000000001'
where id = '00000000-0000-0000-0000-000000000000';
insert into public.workspace_members (ws_id, user_id, type)
values ('00000000-0000-0000-0000-000000000000', '8ea00000-0000-4000-8000-000000000001', 'MEMBER'),
       ('00000000-0000-0000-0000-000000000000', '8ea00000-0000-4000-8000-000000000002', 'MEMBER')
on conflict do nothing;

create function pg_temp.fields(alias text)
returns jsonb language sql as $$
  select jsonb_build_object(
    'title', 'Event fixture', 'short_slug', alias, 'host_ids', array['8ea00000-0000-4000-8000-000000000001'],
    'co_host_ids', '[]'::jsonb, 'access_mode', 'signed_in', 'allowlist_user_ids', '[]'::jsonb,
    'waiting_room', true, 'recording', false, 'transcription', false, 'mira', false,
    'pinned_qr', false, 'default_activities', '[]'::jsonb, 'capacity', 100, 'enabled', true
  );
$$;

select ok((select relrowsecurity from pg_class where oid = 'private.meet_event_rooms'::regclass), 'event room table uses RLS');
select ok(not has_table_privilege('authenticated', 'private.meet_event_rooms', 'SELECT'), 'all reads go through the server');
select ok(not has_table_privilege('authenticated', 'private.meet_event_rooms', 'INSERT'), 'direct insert denied');
select ok(not has_table_privilege('authenticated', 'private.meet_event_rooms', 'UPDATE'), 'direct update denied');
select ok(not has_table_privilege('authenticated', 'private.meet_event_rooms', 'DELETE'), 'direct delete denied');
select ok(not has_function_privilege('authenticated', 'private.meet_event_rooms_write(uuid,text,text,jsonb,boolean,boolean)', 'EXECUTE'), 'client cannot invoke admin mutation');

insert into public.shortened_links (slug, link, domain, ws_id, creator_id) values
  ('event-adopt-fixture', 'https://tuturuuu.com/meet/e/event-room-fixture', 'tuturuuu.com', '00000000-0000-0000-0000-000000000000', '8ea00000-0000-4000-8000-000000000001'),
  ('event-conflict-fixture', 'https://example.com/another-event', 'example.com', '00000000-0000-0000-0000-000000000000', '8ea00000-0000-4000-8000-000000000001'::uuid);

create function pg_temp.write_room(
  action text, slug text, fields jsonb, adopt boolean default false, preview boolean default false,
  actor uuid default '8ea00000-0000-4000-8000-000000000001'
)
returns jsonb language sql as $$
  select private.meet_event_rooms_write(actor, action, slug, fields, adopt, preview);
$$;

select is(pg_temp.write_room('create', 'event-room-fixture', pg_temp.fields('event-adopt-fixture'), true, true),
  '{"dryRun":true}'::jsonb, 'dry-run checks adoption');
select is((select count(*) from private.meet_event_rooms where slug = 'event-room-fixture'), 0::bigint, 'preview writes no room');
select ok(pg_temp.write_room('create', 'event-room-fixture', pg_temp.fields('event-adopt-fixture'), false) ? 'room',
  'ensure adopts an existing alias with the same target');
select ok((select m.is_event_room
  from private.meet_event_rooms e join public.workspace_meetings m on m.id = e.meeting_id
  where e.slug = 'event-room-fixture'), 'provisioning marks the underlying call for staged rollout');
select is((select short_link_id from private.meet_event_rooms where slug = 'event-room-fixture'),
  (select id from public.shortened_links where slug = 'event-adopt-fixture'), 'room owns the original alias id');
select ok(pg_temp.write_room('create', 'event-room-fixture', pg_temp.fields('event-adopt-fixture')) ? 'room',
  'an exact retry returns the room');
select is((select count(*) from private.meet_event_room_audit a join private.meet_event_rooms e on e.id = a.event_room_id
  where e.slug = 'event-room-fixture'), 1::bigint, 'retry does not duplicate the audit event');
select is(pg_temp.write_room('create', 'event-room-fixture', pg_temp.fields('another-name'))->>'error',
  'slug_taken', 'same event slug cannot create a different room');
select is(pg_temp.write_room('create', 'event-different-fixture', pg_temp.fields('event-conflict-fixture'))->>'error',
  'alias_conflict', 'existing alias with another target is refused');
select is((select link from public.shortened_links where slug = 'event-conflict-fixture'),
  'https://example.com/another-event', 'conflicting alias stays unchanged');
select ok(pg_temp.write_room('create', 'event-new-fixture', pg_temp.fields('event-new-fixture')) ? 'room',
  'ensure creates the exact requested alias when unallocated');

select is(pg_temp.write_room(action, 'event-room-fixture', '{}'::jsonb, false, false,
  '8ea00000-0000-4000-8000-000000000002')->>'error', 'forbidden',
  'non-admin RPC is denied for ' || action)
from unnest(array['create','update','delete']) action;

set local role service_role;
select throws_ok(
  $$update public.workspace_meetings set is_event_room = false where is_event_room$$,
  '42501', 'Event room classification is managed by Meet',
  'a direct service-role update cannot clear the event marker'
);
reset role;

select * from finish();
rollback;
