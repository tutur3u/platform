begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

insert into public.users (id, display_name) values
  ('8ea50000-0000-4000-8000-000000000001', 'Contract admin'),
  ('8ea50000-0000-4000-8000-000000000002', 'Contract host'),
  ('8ea50000-0000-4000-8000-000000000003', 'Contract co-host');

insert into public.workspaces (id, name, creator_id)
values ('8ea50000-0000-4000-8000-000000000004', 'Contract workspace', '8ea50000-0000-4000-8000-000000000002');

-- Root workspace authorization fixture.
update public.workspaces set creator_id = '8ea50000-0000-4000-8000-000000000001'
where id = '00000000-0000-0000-0000-000000000000';
insert into public.workspace_members (ws_id, user_id, type)
values
  ('00000000-0000-0000-0000-000000000000', '8ea50000-0000-4000-8000-000000000001', 'MEMBER'),
  ('00000000-0000-0000-0000-000000000000', '8ea50000-0000-4000-8000-000000000002', 'MEMBER'),
  ('00000000-0000-0000-0000-000000000000', '8ea50000-0000-4000-8000-000000000003', 'MEMBER')
on conflict do nothing;

create function pg_temp.write_room(
  action text, fields jsonb, preview boolean default false,
  actor uuid default '8ea50000-0000-4000-8000-000000000001'
)
returns jsonb language sql as $$
  select private.meet_event_rooms_write(
    actor, action, 'e5-contract-event', fields, false, preview
  );
$$;

create function pg_temp.create_fields()
returns jsonb language sql as $$
  select '{
    "title":"Contract event",
    "ws_id":"8ea50000-0000-4000-8000-000000000004",
    "short_slug":"e5-contract-event",
    "host_ids":["8ea50000-0000-4000-8000-000000000002"],
    "co_host_ids":["8ea50000-0000-4000-8000-000000000003"],
    "access_mode":"link",
    "allowlist_user_ids":[],
    "waiting_room":true,
    "recording":false,
    "transcription":false,
    "mira":false,
    "pinned_qr":false,
    "default_activities":[],
    "capacity":100,
    "enabled":true
  }'::jsonb;
$$;

select is(
  pg_temp.write_room('create', pg_temp.create_fields(), true),
  '{"dryRun":true}'::jsonb,
  'ensure previews a new alias'
);
select is(
  array[
    (select count(*) from public.shortened_links where slug = 'e5-contract-event'),
    (select count(*) from public.workspace_meetings where creator_id = '8ea50000-0000-4000-8000-000000000001'),
    (select count(*) from private.meet_event_rooms where slug = 'e5-contract-event'),
    (select count(*) from private.meet_event_room_audit where actor_id = '8ea50000-0000-4000-8000-000000000001')
  ],
  array[0, 0, 0, 0]::bigint[],
  'ensure preview creates no alias, call, room or audit event'
);

create temp table contract_versions (stage text primary key, room jsonb);
insert into contract_versions values ('created', pg_temp.write_room('create', pg_temp.create_fields())->'room');
select ok(
  (select room #>> '{meeting_id}' is not null from contract_versions where stage = 'created'),
  'authorized ensure provisions a backing call'
);
select results_eq(
  $$select link from public.shortened_links where slug = 'e5-contract-event'$$,
  $$values ('https://tuturuuu.com/meet/e/e5-contract-event'::text)$$,
  'ensure creates a short link to the stable public URL'
);

select is(
  pg_temp.write_room('archive', '{}', false, entry.actor_id)->>'error',
  'forbidden',
  entry.call_role || ' cannot archive the event record'
)
from (values
  ('8ea50000-0000-4000-8000-000000000002'::uuid, 'host'),
  ('8ea50000-0000-4000-8000-000000000003'::uuid, 'co-host')
) as entry(actor_id, call_role);

insert into contract_versions values ('edited', pg_temp.write_room('update', '{"title":"Edited event"}')->'room');
select ok(
  (select edited.room->>'meeting_id' <> original.room->>'meeting_id'
    and edited.room->>'title' = 'Edited event'
    and edited.room->>'id' = original.room->>'id'
    and edited.room->>'slug' = original.room->>'slug'
    and edited.room->>'short_link_id' = original.room->>'short_link_id'
    and edited.room->>'short_slug' = original.room->>'short_slug'
   from contract_versions edited, contract_versions original
   where edited.stage = 'edited' and original.stage = 'created'),
  'editing an enabled event rotates its call and preserves room and alias identity'
);
select results_eq(
  $$select link from public.shortened_links where slug = 'e5-contract-event'$$,
  $$values ('https://tuturuuu.com/meet/e/e5-contract-event'::text)$$,
  'the short link retains its destination after the rotation'
);

insert into contract_versions values ('disabled', pg_temp.write_room('update', '{"enabled":false}')->'room');
insert into contract_versions values ('resumed', pg_temp.write_room('update', '{"enabled":true}')->'room');
select ok(
  (select disabled.room->>'enabled' = 'false'
    and resumed.room->>'enabled' = 'true'
    and resumed.room->>'id' = disabled.room->>'id'
    and resumed.room->>'meeting_id' <> disabled.room->>'meeting_id'
   from contract_versions disabled, contract_versions resumed
   where disabled.stage = 'disabled' and resumed.stage = 'resumed'),
  'disable and re-enable resumes the same event with a fresh call'
);

select is(
  private.meet_event_rooms_read(
    p_meeting_id => (select (room->>'meeting_id')::uuid from contract_versions where stage = 'created')
  )->>'meeting_id',
  (select room->>'meeting_id' from contract_versions where stage = 'resumed'),
  'the retired call ID still resolves to the event policy bound to the replacement call'
);

insert into contract_versions values ('archived', pg_temp.write_room('archive', '{}')->'room');
select ok(
  (select room->>'enabled' = 'false' and room->>'archived_at' is not null
   from contract_versions where stage = 'archived'),
  'archive permanently disables the event'
);
select is(
  pg_temp.write_room(
    'create', pg_temp.create_fields() || '{"title":"Edited event","enabled":false}'::jsonb
  )->>'error',
  'slug_taken',
  'the original slug stays reserved even for an exact create replay'
);
select is(
  pg_temp.write_room('update', '{"enabled":true}')->>'error',
  'room_archived',
  'an archived event cannot be re-enabled'
);
select results_eq(
  $$select action from private.meet_event_room_audit
    where actor_id = '8ea50000-0000-4000-8000-000000000001' order by id$$,
  $$values ('create'::text), ('update'), ('update'), ('update'), ('archive')$$,
  'the audit records each successful operation once with its verified actor'
);

update public.workspaces set creator_id = '8ea50000-0000-4000-8000-000000000002'
where id = '00000000-0000-0000-0000-000000000000';
delete from public.workspace_members
where ws_id = '00000000-0000-0000-0000-000000000000'
  and user_id = '8ea50000-0000-4000-8000-000000000001';

select is(
  pg_temp.write_room('delete', '{}', preview)->>'error',
  'forbidden',
  case when preview then 'the RPC denies preview after revocation'
    else 'the RPC denies the write after revocation' end
)
from unnest(array[true, false]) preview;

set local role authenticated;
select throws_ok(
  $$select * from private.meet_event_room_audit$$,
  '42501', null,
  'the authenticated database role cannot read event audit records'
);
reset role;

select * from finish();
rollback;
