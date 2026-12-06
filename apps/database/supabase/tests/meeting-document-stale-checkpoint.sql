begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(10);

insert into auth.users (id, aud, role, email, email_confirmed_at)
values ('5ca10000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'stale-host@example.invalid', now());

select id as ws_id from public.workspaces
where personal and creator_id = '5ca10000-0000-4000-8000-000000000001'
\gset

insert into public.workspace_meetings (id, ws_id, creator_id, name, time)
values ('5ca10000-0000-4000-8000-000000000010', :'ws_id', '5ca10000-0000-4000-8000-000000000001', 'Stale fixture', now());

set local role service_role;
select private.read_meeting_document('5ca10000-0000-4000-8000-000000000010')->>'documentId' as doc_id
\gset

select is(private.checkpoint_meeting_document(
  '5ca10000-0000-4000-8000-000000000010', :'doc_id', '5ca10000-0000-4000-8000-000000000001',
  '[1,2]', '{"type":"doc","content":[{"type":"paragraph"}]}', repeat('a',64), 2),
  2, 'a newer version writes and returns its revision');
select is(private.checkpoint_meeting_document(
  '5ca10000-0000-4000-8000-000000000010', :'doc_id', '5ca10000-0000-4000-8000-000000000001',
  '[1,2]', '{"type":"doc","content":[{"type":"paragraph"}]}', repeat('a',64), 2),
  2, 'the same version with the same hash is idempotent');
select throws_ok(
  format('select private.checkpoint_meeting_document(%L,%L,%L,%L,%L,%L,%s)',
    '5ca10000-0000-4000-8000-000000000010', :'doc_id', '5ca10000-0000-4000-8000-000000000001',
    '[9]', '{"type":"doc","content":[{"type":"heading"}]}', repeat('b',64), 1),
  '40001', 'Stale checkpoint', 'a version older than the stored revision is a conflict, not a save'
);
select throws_ok(
  format('select private.checkpoint_meeting_document(%L,%L,%L,%L,%L,%L,%s)',
    '5ca10000-0000-4000-8000-000000000010', :'doc_id', '5ca10000-0000-4000-8000-000000000001',
    '[1,2]', '{"type":"doc","content":[{"type":"paragraph"}]}', repeat('a',64), 1),
  '40001', 'Stale checkpoint', 'a stale version is refused even with the stored hash'
);
select is((select content from public.workspace_documents where id = :'doc_id'),
  '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb,
  'a stale checkpoint leaves the workspace document unchanged');
select is(private.read_meeting_document('5ca10000-0000-4000-8000-000000000010')->'state',
  '[1,2]'::jsonb, 'a stale checkpoint leaves the stored room state unchanged');
select is(private.read_meeting_document('5ca10000-0000-4000-8000-000000000010')->>'revision',
  '2', 'a stale checkpoint leaves the revision unchanged');
select is(private.checkpoint_meeting_document(
  '5ca10000-0000-4000-8000-000000000010', :'doc_id', '5ca10000-0000-4000-8000-000000000001',
  '[1,2,3]', '{"type":"doc","content":[{"type":"heading"}]}', repeat('c',64), 3),
  3, 'a newer version still writes after a stale refusal');
select is((select content from public.workspace_documents where id = :'doc_id'),
  '{"type":"doc","content":[{"type":"heading"}]}'::jsonb,
  'the newer checkpoint reaches the workspace document');

reset role;
select ok(
  not has_function_privilege('authenticated', 'private.checkpoint_meeting_document(uuid,uuid,uuid,jsonb,jsonb,text,integer)', 'execute'),
  'browsers still cannot call the checkpoint function'
);
select * from finish();
rollback;
