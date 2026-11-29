-- Workspace Meet defaults (20261130050102): a service-only private table. The
-- service role reads and writes it; clients reach nothing; the revision and
-- timestamp advance on every change; the JSON shape and size are bounded; the
-- row follows its workspace and outlives a deleted editor.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
  ('3c0a0000-0000-4000-8000-000000000001', 'mws-owner@example.com', now(), '{}', '{}'),
  ('3c0a0000-0000-4000-8000-000000000002', 'mws-editor@example.com', now(), '{}', '{}');

insert into public.workspaces (id, name, personal, creator_id) values
  ('3c0a0000-0000-4000-8000-0000000000a1', 'MWS workspace', false, '3c0a0000-0000-4000-8000-000000000001');

select ok(
  (select relrowsecurity from pg_class where oid = 'private.workspace_meet_settings'::regclass),
  'row level security is on'
);
select is(
  has_table_privilege('authenticated', 'private.workspace_meet_settings', 'select'),
  false,
  'signed-in clients cannot read workspace Meet defaults'
);
select is(
  has_table_privilege('anon', 'private.workspace_meet_settings', 'insert'),
  false,
  'anonymous clients cannot write workspace Meet defaults'
);

set local role service_role;
select lives_ok($$
  insert into private.workspace_meet_settings (ws_id, room_defaults, updated_by)
  values ('3c0a0000-0000-4000-8000-0000000000a1', '{"skipLobby": true}', '3c0a0000-0000-4000-8000-000000000002')
$$, 'the service role stores a workspace default');
select is(
  (select revision from private.workspace_meet_settings where ws_id = '3c0a0000-0000-4000-8000-0000000000a1'),
  1::bigint,
  'a new row starts at revision 1'
);
update private.workspace_meet_settings
set room_defaults = '{"skipLobby": false}', revision = 1
where ws_id = '3c0a0000-0000-4000-8000-0000000000a1';
select is(
  (select revision from private.workspace_meet_settings where ws_id = '3c0a0000-0000-4000-8000-0000000000a1'),
  2::bigint,
  'every change advances the revision, whatever the writer sends'
);
select throws_ok($$
  update private.workspace_meet_settings set room_defaults = '[]'
  where ws_id = '3c0a0000-0000-4000-8000-0000000000a1'
$$, '23514', null, 'room defaults must be a JSON object');
select throws_ok($$
  update private.workspace_meet_settings
  set room_defaults = jsonb_build_object(
    'padding',
    (select string_agg(md5(i::text), '') from generate_series(1, 400) as i)
  )
  where ws_id = '3c0a0000-0000-4000-8000-0000000000a1'
$$, '23514', null, 'room defaults are bounded in size');
reset role;

-- A user row is removed through account erasure, which first clears its
-- memberships; the foreign key keeps the defaults and forgets the editor.
select is(
  (select confdeltype::text from pg_constraint
   where conrelid = 'private.workspace_meet_settings'::regclass
     and conname = 'workspace_meet_settings_updated_by_fkey'),
  'n',
  'a deleted editor leaves the defaults in place'
);
delete from public.workspaces where id = '3c0a0000-0000-4000-8000-0000000000a1';
select is(
  (select count(*)::integer from private.workspace_meet_settings where ws_id = '3c0a0000-0000-4000-8000-0000000000a1'),
  0,
  'deleting the workspace removes its Meet defaults'
);

select * from finish();
rollback;
