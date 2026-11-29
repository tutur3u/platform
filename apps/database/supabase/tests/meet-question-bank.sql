begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

insert into auth.users(id, email) values
  ('9c7302b3-aaaa-4000-8000-000000000001', 'qb-owner@example.com'),
  ('9c7302b3-aaaa-4000-8000-000000000002', 'qb-member@example.com'),
  ('9c7302b3-aaaa-4000-8000-000000000003', 'qb-other@example.com');
insert into public.users(id)
select id from auth.users where id::text like '9c7302b3-aaaa-%'
on conflict do nothing;

insert into public.workspaces(id, name, personal, creator_id) values
  ('9c7302b3-aaaa-4000-8000-000000000011', 'Question bank A', false, '9c7302b3-aaaa-4000-8000-000000000001'),
  ('9c7302b3-aaaa-4000-8000-000000000012', 'Question bank B', false, '9c7302b3-aaaa-4000-8000-000000000003');
insert into public.workspace_members(ws_id, user_id, type) values
  ('9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'MEMBER'),
  ('9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000002', 'MEMBER'),
  ('9c7302b3-aaaa-4000-8000-000000000012', '9c7302b3-aaaa-4000-8000-000000000003', 'MEMBER')
on conflict do nothing;
insert into public.workspace_meetings(id, ws_id, creator_id, name, time) values
  ('9c7302b3-aaaa-4000-8000-000000000021', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'Question bank first meeting', now()),
  ('9c7302b3-aaaa-4000-8000-000000000022', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'Question bank second meeting', now()),
  ('9c7302b3-aaaa-4000-8000-000000000023', '9c7302b3-aaaa-4000-8000-000000000012', '9c7302b3-aaaa-4000-8000-000000000003', 'Question bank other meeting', now());

select ok((select relrowsecurity from pg_class where oid = 'private.meet_question_bank'::regclass), 'RLS is enabled');
select ok(not has_table_privilege('authenticated', 'private.meet_question_bank', 'select'), 'No direct client table reads');
select ok(not has_function_privilege('anon', 'private.operate_meet_question_bank(uuid,uuid,uuid,text,jsonb)', 'execute'), 'Anonymous role cannot call the RPC');
select ok(not has_function_privilege('authenticated', 'private.operate_meet_question_bank(uuid,uuid,uuid,text,jsonb)', 'execute'), 'Authenticated role cannot spoof the RPC actor');

set local role service_role;

select is(private.operate_meet_question_bank(
  '9c7302b3-aaaa-4000-8000-000000000021', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'save',
  '{"entries":[{"id":"9c7302b3-aaaa-4000-8000-000000000031","subject":"Math","grade":"7","topic":"Geometry","tags":["Shapes"],"question":{"type":"single_choice","question":"How many sides?","options":["3","4"],"correctIndex":1}}]}'::jsonb
), 'true'::jsonb, 'Host can save a question');

select throws_ok($$
  select private.operate_meet_question_bank(
    '9c7302b3-aaaa-4000-8000-000000000021', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'save',
    '{"entries":{}}'::jsonb
  )
$$, '22023', 'Invalid question count', 'Saving rejects entries that are not an array');

select is(private.operate_meet_question_bank(
  '9c7302b3-aaaa-4000-8000-000000000022', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'read',
  '{"ids":["9c7302b3-aaaa-4000-8000-000000000031"]}'::jsonb
), '[{"type":"single_choice","question":"How many sides?","options":["3","4"],"correctIndex":1}]'::jsonb, 'A subsequent meeting can load the same question and key for reuse');

select is((private.operate_meet_question_bank(
  '9c7302b3-aaaa-4000-8000-000000000022', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'list',
  '{"search":"MANY","subject":"math","grade":"7","topic":"geometry","tag":"shapes"}'::jsonb
) -> 0) - 'revision', '{"id":"9c7302b3-aaaa-4000-8000-000000000031","subject":"Math","grade":"7","topic":"Geometry","tags":["Shapes"],"prompt":"How many sides?"}'::jsonb,
'Filtered search matches the prompt and metadata and excludes the key');
select is(private.operate_meet_question_bank(
  '9c7302b3-aaaa-4000-8000-000000000022', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'list',
  '{"search":"%","tag":"Shapes"}'::jsonb
), '[]'::jsonb, 'Search treats wildcard characters literally');
select is(private.operate_meet_question_bank(
  '9c7302b3-aaaa-4000-8000-000000000023', '9c7302b3-aaaa-4000-8000-000000000012', '9c7302b3-aaaa-4000-8000-000000000003', 'read',
  '{"ids":["9c7302b3-aaaa-4000-8000-000000000031"]}'::jsonb
), '[]'::jsonb, 'A valid host in another workspace cannot load the key by ID');
select is(private.operate_meet_question_bank(
  '9c7302b3-aaaa-4000-8000-000000000023', '9c7302b3-aaaa-4000-8000-000000000012', '9c7302b3-aaaa-4000-8000-000000000003', 'list','{}'
), '[]'::jsonb, 'Another workspace has an independent bank');

select throws_ok($$
  select private.operate_meet_question_bank('9c7302b3-aaaa-4000-8000-000000000021', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000002', 'list','{}')
$$, '42501', null, 'A member without the course permission cannot use the bank');
select throws_ok($$
  select private.operate_meet_question_bank('9c7302b3-aaaa-4000-8000-000000000021', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000003', 'list','{}')
$$, '42501', null, 'Meeting possession does not grant workspace access');

select private.operate_meet_question_bank(
  '9c7302b3-aaaa-4000-8000-000000000022', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'list','{}'
) -> 0 ->> 'revision' as original_revision \gset

select is(private.operate_meet_question_bank(
  '9c7302b3-aaaa-4000-8000-000000000022', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'edit',
  jsonb_build_object('id','9c7302b3-aaaa-4000-8000-000000000031','revision',:'original_revision','subject','Math','grade','7','topic','Geometry','tags',jsonb_build_array('Polygon'),
    'question','{"type":"open_text","question":"Name the shape","acceptedAnswers":["square"]}'::jsonb)
), 'true'::jsonb, 'Question and tags can be edited');
select is(private.operate_meet_question_bank(
  '9c7302b3-aaaa-4000-8000-000000000022', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'delete',
  jsonb_build_object('id','9c7302b3-aaaa-4000-8000-000000000031','revision',:'original_revision')
), 'false'::jsonb, 'An edit invalidates a stale delete');
select is(private.operate_meet_question_bank(
  '9c7302b3-aaaa-4000-8000-000000000022', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'delete',
  private.operate_meet_question_bank(
    '9c7302b3-aaaa-4000-8000-000000000022', '9c7302b3-aaaa-4000-8000-000000000011', '9c7302b3-aaaa-4000-8000-000000000001', 'list','{"tag":"polygon"}'
  ) -> 0
), 'true'::jsonb, 'A matching revision allows deletion after filtering by the edited tag');

reset role;
select * from finish();
rollback;
