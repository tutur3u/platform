begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(41);

insert into auth.users (id) values ('8ea00000-0000-4000-8000-000000000002');
insert into public.users (id, display_name) values
  ('8ea00000-0000-4000-8000-000000000001', 'Event admin'),
  ('8ea00000-0000-4000-8000-000000000002', 'Event attendee')
on conflict (id) do update set display_name = excluded.display_name;
insert into public.workspaces (id, name, creator_id)
values ('8ea00000-0000-4000-8000-000000000003', 'Event workspace', '8ea00000-0000-4000-8000-000000000002');
update public.workspaces set creator_id = '8ea00000-0000-4000-8000-000000000001'
where id = '00000000-0000-0000-0000-000000000000';
insert into public.workspace_members (ws_id, user_id, type)
values ('00000000-0000-0000-0000-000000000000', '8ea00000-0000-4000-8000-000000000001', 'MEMBER'),
       ('00000000-0000-0000-0000-000000000000', '8ea00000-0000-4000-8000-000000000002', 'MEMBER')
on conflict do nothing;
insert into public.workspace_members (ws_id, user_id, type)
values ('8ea00000-0000-4000-8000-000000000003', '8ea00000-0000-4000-8000-000000000002', 'MEMBER')
on conflict do nothing;

create function pg_temp.fields(alias text)
returns jsonb language sql as $$
  select jsonb_build_object(
    'title', 'Event fixture', 'short_slug', alias, 'host_ids', array['8ea00000-0000-4000-8000-000000000001'],
    'ws_id', '8ea00000-0000-4000-8000-000000000003',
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

select is(pg_temp.write_room('create', 'event-room-fixture', pg_temp.fields('event-adopt-fixture') - 'ws_id')->>'error',
  'invalid_input', 'workspace is required to create a room');
select is(pg_temp.write_room('create', 'event-room-fixture', pg_temp.fields('event-adopt-fixture') ||
  '{"ws_id":"8ea00000-0000-4000-8000-000000000004"}'::jsonb, false, true)->>'error',
  'invalid_input', 'dry-run validates that the workspace exists');
select is(pg_temp.write_room('create', 'event-room-fixture', pg_temp.fields('event-adopt-fixture'), true, true),
  '{"dryRun":true}'::jsonb, 'dry-run checks adoption');
select is((select count(*) from private.meet_event_rooms where slug = 'event-room-fixture'), 0::bigint, 'preview writes no room');
select ok(pg_temp.write_room('create', 'event-room-fixture', pg_temp.fields('event-adopt-fixture'), false) ? 'room',
  'ensure adopts an existing alias with the same target');
select ok((select m.is_event_room
  from private.meet_event_rooms e join public.workspace_meetings m on m.id = e.meeting_id
  where e.slug = 'event-room-fixture'), 'provisioning marks the underlying call for staged rollout');
select is((select ws_id from private.meet_event_rooms where slug = 'event-room-fixture'),
  '8ea00000-0000-4000-8000-000000000003'::uuid, 'room belongs to the configured workspace');
select is((select m.ws_id from private.meet_event_rooms e join public.workspace_meetings m on m.id = e.meeting_id
  where e.slug = 'event-room-fixture'),
  '8ea00000-0000-4000-8000-000000000003'::uuid, 'backing meeting belongs to the configured workspace');
select is((select short_link_id from private.meet_event_rooms where slug = 'event-room-fixture'),
  (select id from public.shortened_links where slug = 'event-adopt-fixture'), 'room owns the original alias id');
select throws_ok(
  $$update public.shortened_links set domain = 'example.com' where slug = 'event-adopt-fixture'$$,
  '42501', 'Event room alias is managed by Meet', 'event alias domain is immutable'
);
select throws_ok(
  $$update public.shortened_links set ws_id = '8ea00000-0000-4000-8000-000000000003' where slug = 'event-adopt-fixture'$$,
  '42501', 'Event room alias is managed by Meet', 'event alias workspace is immutable'
);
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
insert into public.shortened_links (slug, link, domain, ws_id, creator_id) values
  ('event-foreign-fixture', 'https://tuturuuu.com/meet/e/event-foreign-fixture', 'tuturuuu.com', '8ea00000-0000-4000-8000-000000000003', '8ea00000-0000-4000-8000-000000000002'),
  ('event-domain-fixture', 'https://tuturuuu.com/meet/e/event-domain-fixture', 'tuturuuu.com', '00000000-0000-0000-0000-000000000000', '8ea00000-0000-4000-8000-000000000001');
update public.shortened_links set domain = 'example.com' where slug = 'event-domain-fixture';
select is(pg_temp.write_room('create', 'event-foreign-fixture', pg_temp.fields('event-foreign-fixture'), true, true)->>'error',
  'alias_conflict', 'adopt refuses a foreign-workspace alias with the matching destination');
select is(pg_temp.write_room('create', 'event-domain-fixture', pg_temp.fields('event-domain-fixture'), true, true)->>'error',
  'alias_conflict', 'adopt requires the shortener storage domain');

select ok(pg_temp.write_room('create', 'event-new-fixture', pg_temp.fields('event-new-fixture')) ? 'room',
  'ensure creates the exact requested alias when unallocated');

select is(pg_temp.write_room('update', 'event-room-fixture', '{"ws_id":"00000000-0000-0000-0000-000000000000"}')->>'error',
  'invalid_input', 'the owning workspace is fixed at creation');
select ok(pg_temp.write_room('update', 'event-room-fixture', '{"title":"Rotated event fixture"}') ? 'room',
  'an enabled room accepts a settings change');
select is((select count(*) from private.meet_event_rooms e
  join private.meet_event_room_calls c on c.event_room_id = e.id
  join public.workspace_meetings m on m.id = c.meeting_id and m.ws_id = e.ws_id
  where e.slug = 'event-room-fixture'), 2::bigint, 'both meetings belong to the owning workspace');
select ok(public.has_workspace_permission(
  '8ea00000-0000-4000-8000-000000000003', '8ea00000-0000-4000-8000-000000000002', 'admin'),
  'the non-platform-admin fixture administers the owning workspace');
select is(pg_temp.write_room(action, 'event-room-fixture', '{}'::jsonb, false, false,
  '8ea00000-0000-4000-8000-000000000002')->>'error', 'forbidden',
  'owning workspace admin is denied for ' || action)
from unnest(array['create','update','delete']) action;

create function pg_temp.reject_event_room_audit()
returns trigger language plpgsql as $$
begin
  raise exception 'event audit fixture failure';
end;
$$;
create trigger reject_event_room_audit before insert on private.meet_event_room_audit
for each row execute function pg_temp.reject_event_room_audit();
select throws_ok(
  $$select pg_temp.write_room('create', 'event-audit-fixture', pg_temp.fields('event-audit-fixture'))$$,
  'P0001', 'event audit fixture failure', 'audit failure rejects create'
);
select is((select count(*) from private.meet_event_rooms where slug = 'event-audit-fixture'),
  0::bigint, 'audit failure rolls back the room');
select is((select count(*) from public.shortened_links where slug = 'event-audit-fixture'),
  0::bigint, 'audit failure rolls back the alias');
select is((select count(*) from public.workspace_meetings
  where is_event_room and ws_id = '8ea00000-0000-4000-8000-000000000003'),
  3::bigint, 'audit failure rolls back the backing meeting');
select is((select count(*) from private.meet_event_room_calls),
  3::bigint, 'audit failure rolls back the call mapping');
drop trigger reject_event_room_audit on private.meet_event_room_audit;

select set_config('request.jwt.claim.sub', '8ea00000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims',
  '{"sub":"8ea00000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from public.workspace_meetings
  where is_event_room and ws_id = '8ea00000-0000-4000-8000-000000000003'),
  3::bigint, 'owning workspace admin can see backing meetings');
with changed as (
  update public.workspace_meetings set name = 'Changed by workspace admin'
  where is_event_room and ws_id = '8ea00000-0000-4000-8000-000000000003'
  returning id
)
select is((select count(*) from changed), 0::bigint,
  'owning workspace admin cannot edit backing meetings directly');
reset role;

set local role service_role;
select throws_ok(
  $$update public.workspace_meetings set is_event_room = false where is_event_room$$,
  '42501', 'Event room classification is managed by Meet',
  'a direct service-role update cannot clear the event marker'
);
reset role;

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{}', true);
select is(pg_temp.write_room('create', 'event-foreign-fixture', pg_temp.fields('event-foreign-fixture'))->>'error',
  'alias_conflict', 'ensure refuses a foreign-workspace alias with the matching destination');

select * from finish();
rollback;
