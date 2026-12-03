begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

insert into auth.users (id, aud, role, email, email_confirmed_at)
values
  ('4ba10000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'tab-host@example.invalid', now()),
  ('4ba10000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'tab-guest@example.invalid', now());

select id as ws_id from public.workspaces
where personal and creator_id = '4ba10000-0000-4000-8000-000000000001'
\gset

insert into public.workspace_meetings (id, ws_id, creator_id, name, time)
values
  ('4ba10000-0000-4000-8000-000000000010', :'ws_id', '4ba10000-0000-4000-8000-000000000001', 'Tab fixture', now()),
  ('4ba10000-0000-4000-8000-000000000011', :'ws_id', '4ba10000-0000-4000-8000-000000000001', 'Other room', now());

select ok(
  not has_function_privilege('authenticated', 'private.read_meeting_document_tab(uuid,uuid,text)', 'execute'),
  'a browser cannot register a backing document'
);

set local role service_role;
select private.read_meeting_document('4ba10000-0000-4000-8000-000000000010')->>'documentId' as primary_id
\gset
select private.read_meeting_document_tab(
  '4ba10000-0000-4000-8000-000000000010',
  '4ba10000-0000-4000-8000-000000000020',
  'Planning tab')->>'documentId' as tab_id
\gset

select is(:'tab_id'::text, '4ba10000-0000-4000-8000-000000000020',
  'a backed tab keeps its existing channel document identity');
select isnt(:'tab_id'::text, :'primary_id'::text, 'the tab has its own document');
select is(private.read_meeting_document('4ba10000-0000-4000-8000-000000000010')->>'documentId',
  :'primary_id', 'primary readers remain pinned to the original channel');
select is(private.read_meeting_document_tab(
  '4ba10000-0000-4000-8000-000000000010', :'tab_id', 'Planning tab')->>'documentId',
  :'tab_id', 'opening the tab again reuses the same backing');
select throws_ok(
  format('select private.read_meeting_document_tab(%L,%L,%L)',
    '4ba10000-0000-4000-8000-000000000011', :'tab_id', 'Collision'),
  '23505', null, 'another meeting cannot take over the tab UUID'
);

select is(private.checkpoint_meeting_document(
  '4ba10000-0000-4000-8000-000000000010', :'tab_id', '4ba10000-0000-4000-8000-000000000001',
  '[1,2]', '{"type":"doc","content":[]}', repeat('a',64), 2),
  2, 'checkpoint updates the requested tab revision');
select is(private.read_meeting_document('4ba10000-0000-4000-8000-000000000010')->>'revision',
  '0', 'the primary revision is independent of the tab checkpoint');
select is(private.meeting_document_links('4ba10000-0000-4000-8000-000000000010',
  '4ba10000-0000-4000-8000-000000000002')->'tabs', '[]'::jsonb,
  'a guest who did not open the tab has no artifact link');
select ok(private.record_meeting_document_interaction(
  '4ba10000-0000-4000-8000-000000000010', :'tab_id', '4ba10000-0000-4000-8000-000000000002', 'editor'),
  'an admitted user can keep a tab-specific grant');
select is(private.read_shared_meeting_document_channel(:'tab_id',
  '4ba10000-0000-4000-8000-000000000002')->>'tabId', :'tab_id',
  'Docs opens the same tab channel instead of the primary channel');

reset role;
select * from finish();
rollback;
