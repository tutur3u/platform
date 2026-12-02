-- Meet activity results (20261203011500, 20261203011501): bounded idempotent
-- worker writes with a sealing stop fence, manager-only class reads, marking,
-- release and AI drafts, and own-released-only learner reads.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
  ('a7e50000-0000-4000-8000-000000000001', 'mar-owner@example.com', now(), '{}', '{}'),
  ('a7e50000-0000-4000-8000-000000000002', 'mar-host@example.com', now(), '{}', '{}'),
  ('a7e50000-0000-4000-8000-000000000003', 'mar-member@example.com', now(), '{}', '{}'),
  ('a7e50000-0000-4000-8000-000000000004', 'mar-admin@example.com', now(), '{}', '{}'),
  ('a7e50000-0000-4000-8000-000000000005', 'mar-learner@example.com', now(), '{}', '{}'),
  ('a7e50000-0000-4000-8000-000000000006', 'mar-outsider@example.com', now(), '{}', '{}');

insert into public.workspaces (id, name, personal, creator_id) values
  ('a7e50000-0000-4000-8000-0000000000a1', 'MAR workspace', false, 'a7e50000-0000-4000-8000-000000000001'),
  ('a7e50000-0000-4000-8000-0000000000a2', 'MAR other', false, 'a7e50000-0000-4000-8000-000000000006');

update public.workspace_default_permissions set enabled = false
where ws_id = 'a7e50000-0000-4000-8000-0000000000a1' and permission = 'admin';

insert into public.workspace_members (ws_id, user_id, type) values
  ('a7e50000-0000-4000-8000-0000000000a1', 'a7e50000-0000-4000-8000-000000000002', 'MEMBER'),
  ('a7e50000-0000-4000-8000-0000000000a1', 'a7e50000-0000-4000-8000-000000000003', 'MEMBER'),
  ('a7e50000-0000-4000-8000-0000000000a1', 'a7e50000-0000-4000-8000-000000000004', 'MEMBER')
on conflict do nothing;

insert into public.workspace_roles (id, ws_id, name)
values ('a7e50000-0000-4000-8000-0000000000c1', 'a7e50000-0000-4000-8000-0000000000a1', 'MAR admin');
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
values ('a7e50000-0000-4000-8000-0000000000a1', 'a7e50000-0000-4000-8000-0000000000c1', 'admin', true);
insert into public.workspace_role_members (role_id, user_id)
values ('a7e50000-0000-4000-8000-0000000000c1', 'a7e50000-0000-4000-8000-000000000004');

insert into public.workspace_meetings (id, ws_id, creator_id, name) values
  ('a7e50000-0000-4000-8000-0000000000b1', 'a7e50000-0000-4000-8000-0000000000a1', 'a7e50000-0000-4000-8000-000000000002', 'Biology review'),
  ('a7e50000-0000-4000-8000-0000000000b2', 'a7e50000-0000-4000-8000-0000000000a1', 'a7e50000-0000-4000-8000-000000000002', 'Capacity call'),
  ('a7e50000-0000-4000-8000-0000000000b3', 'a7e50000-0000-4000-8000-0000000000a2', 'a7e50000-0000-4000-8000-000000000006', 'Foreign call');

insert into private.meet_activity_instances (id, ws_id, series_key, activity_kind, title) values
  ('a7e50000-0000-4000-8000-0000000000d1', 'a7e50000-0000-4000-8000-0000000000a1', 'meeting:mar', 'live-assessment', 'Check-in'),
  ('a7e50000-0000-4000-8000-0000000000d2', 'a7e50000-0000-4000-8000-0000000000a2', 'meeting:far', 'live-assessment', 'Foreign');

-- One result row as the worker sends it.
create function pg_temp.mar_row(
  p_item text, p_participant text, p_account uuid, p_seq bigint,
  p_revision integer default 0, p_score numeric default null, p_feedback text default null
) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'itemId', ('a7e50000-0000-4000-8000-0000000001' || p_item)::uuid,
    'position', ('x' || p_item)::bit(8)::integer - 1,
    'itemKind', 'short',
    'prompt', 'Question ' || p_item,
    'participantId', ('a7e50000-0000-4000-8000-0000000002' || p_participant)::uuid,
    'accountId', p_account,
    'name', 'Learner ' || p_participant,
    'answer', 'Answer ' || p_item || p_participant || ' r' || p_revision,
    'revision', p_revision,
    'score', p_score,
    'feedback', p_feedback,
    'gradedBy', case when p_score is not null then 'a7e50000-0000-4000-8000-000000000002' end,
    'seq', p_seq
  ));
$$;

-- Catalog and ACL contract.
select ok(bool_and(c.relrowsecurity), 'every results table keeps row level security enabled')
from pg_class c
where c.oid in ('private.meet_activity_attempts'::regclass, 'private.meet_activity_results'::regclass,
  'private.meet_activity_result_ai_feedback'::regclass);
select ok(bool_and(
    not has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate, references, trigger')
    and not has_table_privilege('authenticated', c.oid, 'select, insert, update, delete, truncate, references, trigger')
    and not has_table_privilege('service_role', c.oid, 'select, insert, update, delete, truncate, references, trigger')
    and not exists (select 1 from aclexplode(c.relacl) acl where acl.grantee = 0)),
  'no client role, service_role included, holds a direct table privilege')
from pg_class c
where c.oid in ('private.meet_activity_attempts'::regclass, 'private.meet_activity_results'::regclass,
  'private.meet_activity_result_ai_feedback'::regclass);
select is(
  (select count(*)::integer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private'
     and p.proname in ('record_meet_activity_results', 'list_meet_activity_results',
       'release_meet_activity_attempt', 'grade_meet_activity_result',
       'save_meet_activity_result_ai_feedback')
     and p.prosecdef
     and has_function_privilege('service_role', p.oid, 'execute')
     and not has_function_privilege('authenticated', p.oid, 'execute')
     and not has_function_privilege('anon', p.oid, 'execute')
     and p.proconfig = array['search_path=pg_catalog, pg_temp']),
  5, 'the five RPCs are definer, pinned and service-only');
select ok(
  not has_function_privilege('service_role', 'private.guard_meet_activity_attempt_scope()', 'execute')
  and not has_function_privilege('service_role', 'private.guard_meet_activity_result_scope()', 'execute')
  and not has_function_privilege('service_role', 'private.guard_meet_activity_attempt_meeting_move()', 'execute')
  and not has_function_privilege('service_role', 'private.erase_meet_activity_results_account()', 'execute'),
  'trigger functions are not callable');
select is(
  (select count(*)::integer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like '%meet_activity_result%'),
  0, 'no public functions are added, so the anon definer inventory is unchanged');

-- service_role writes only through the RPCs.
set local role service_role;
select throws_ok($$ insert into private.meet_activity_attempts (ws_id, meeting_id, activity_kind, attempt_id, title)
    values ('a7e50000-0000-4000-8000-0000000000a1', 'a7e50000-0000-4000-8000-0000000000b1', 'quiz',
      gen_random_uuid(), 'Direct') $$,
  '42501', null, 'service_role cannot insert attempts directly');
select throws_ok($$ update private.meet_activity_results set score = 100 $$,
  '42501', null, 'service_role cannot update results directly');
select throws_ok($$ delete from private.meet_activity_result_ai_feedback $$,
  '42501', null, 'service_role cannot delete AI drafts directly');
reset role;
-- Test-only and rolled back with the test: lets later assertions look up ids
-- while acting as the service role. Writes stay denied.
grant select on private.meet_activity_attempts, private.meet_activity_results
  to service_role;

-- Worker writes.
set local role service_role;

select is(
  private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e1',
    'a7e50000-0000-4000-8000-0000000000d1', 'Check-in', 2, false, false,
    jsonb_build_array(
      pg_temp.mar_row('01', '01', 'a7e50000-0000-4000-8000-000000000005', 100),
      pg_temp.mar_row('02', '01', 'a7e50000-0000-4000-8000-000000000005', 100),
      pg_temp.mar_row('01', '02', null, 100),
      pg_temp.mar_row('01', '03', null, 100, 0, null, 'dropped without a score'),
      pg_temp.mar_row('01', '04', 'a7e50000-0000-4000-8000-0000000000ff', 100)
    )),
  '{"applied": 4, "finalized": false}'::jsonb,
  'first write records every row except one naming a missing account');
select is(
  private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e1',
    null, 'Check-in', 2, false, false,
    jsonb_build_array(pg_temp.mar_row('01', '01', 'a7e50000-0000-4000-8000-000000000005', 100))),
  '{"applied": 0, "finalized": false}'::jsonb, 'replaying the same write is a no-op');

reset role;
select is((select count(*)::integer from private.meet_activity_results
  where participant_alias = 'a7e50000-0000-4000-8000-000000000204'), 0,
  'a row naming an account without an Auth user is skipped');
select is((select account_id from private.meet_activity_results
  where participant_alias = 'a7e50000-0000-4000-8000-000000000202'), null,
  'a guest row has no account');
select is((select feedback from private.meet_activity_results
  where participant_alias = 'a7e50000-0000-4000-8000-000000000203'), null,
  'feedback without a score is not stored');
select is((select activity_instance_id::text from private.meet_activity_attempts
  where attempt_id = 'a7e50000-0000-4000-8000-0000000000e1'),
  'a7e50000-0000-4000-8000-0000000000d1', 'a write without an instance keeps the stored one');
select ok((select ws_id = 'a7e50000-0000-4000-8000-0000000000a1' and meeting_id = 'a7e50000-0000-4000-8000-0000000000b1'
  from private.meet_activity_results limit 1), 'results take their scope from the attempt');
set local role service_role;

select private.record_meet_activity_results(
  'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e1',
  null, 'Check-in', 2, false, false,
  jsonb_build_array(pg_temp.mar_row('01', '01', 'a7e50000-0000-4000-8000-000000000005', 300, 0, 80, 'Good')));
select is(
  private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e1',
    null, 'Check-in', 2, false, false,
    jsonb_build_array(pg_temp.mar_row('01', '01', 'a7e50000-0000-4000-8000-000000000005', 200, 0, 10, 'Late'))),
  '{"applied": 0, "finalized": false}'::jsonb, 'an older delivery does not overwrite a newer grade');

reset role;
select ok((select score = 80 and feedback = 'Good' and graded_by = 'a7e50000-0000-4000-8000-000000000002'
    and graded_at is not null
  from private.meet_activity_results
  where participant_alias = 'a7e50000-0000-4000-8000-000000000201'
    and item_id = 'a7e50000-0000-4000-8000-000000000101'), 'the newest grade is kept');
set local role service_role;

select throws_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e1',
    null, 'Check-in', 2, false, false,
    jsonb_build_array(pg_temp.mar_row('01', '01', null, 400), pg_temp.mar_row('01', '01', null, 401))) $$,
  '22023', null, 'a write that repeats a row is refused');
select throws_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e9',
    null, 'Too big', 1, false, false,
    (select jsonb_agg(pg_temp.mar_row('01', lpad(to_hex(g % 256), 2, '0'), null, g)) from generate_series(1, 2561) g)) $$,
  '54000', null, 'a write over 2560 rows is refused');
select throws_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e1',
    null, 'Check-in', 2, false, false,
    jsonb_build_array(pg_temp.mar_row('01', '01', null, 400) || '{"position": 99999999999}')) $$,
  '22023', null, 'an out-of-range row is a permanent 22023');
select throws_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e1',
    null, 'Check-in', 2, false, false,
    jsonb_build_array(pg_temp.mar_row('01', '01', null, 400) || '{"itemId": "not-a-uuid"}')) $$,
  '22023', null, 'a malformed id is a permanent 22023');
select throws_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e1',
    null, 'Check-in', 2, false, false,
    jsonb_build_array(pg_temp.mar_row('01', '01', null, 400) - 'seq')) $$,
  '22023', null, 'a row without a sequence is a permanent 22023');
select throws_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'quiz', 'a7e50000-0000-4000-8000-0000000000e1',
    null, 'Check-in', 2, false, false, '[]'::jsonb) $$,
  '22023', null, 'an attempt cannot change kind');
select throws_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000ff', 'quiz', 'a7e50000-0000-4000-8000-0000000000e1',
    null, 'Missing', 0, false, false, '[]'::jsonb) $$,
  'P0002', null, 'a missing meeting is refused');
select throws_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e8',
    'a7e50000-0000-4000-8000-0000000000d2', 'Foreign instance', 0, false, false, '[]'::jsonb) $$,
  '23514', null, 'an instance from another workspace is refused');

-- Learners see nothing before release; managers see the class.
select is(private.list_meet_activity_results('a7e50000-0000-4000-8000-000000000005',
  'a7e50000-0000-4000-8000-0000000000b1') -> 'results', '[]'::jsonb, 'nothing is visible to a learner before release');
select is(jsonb_array_length(private.list_meet_activity_results('a7e50000-0000-4000-8000-000000000002',
  'a7e50000-0000-4000-8000-0000000000b1') -> 'results'), 4, 'the host reads every result');
select is(private.list_meet_activity_results('a7e50000-0000-4000-8000-000000000004',
  'a7e50000-0000-4000-8000-0000000000b1') ->> 'role', 'manager', 'a workspace admin reads as a manager');
select is(private.list_meet_activity_results('a7e50000-0000-4000-8000-000000000003',
  'a7e50000-0000-4000-8000-0000000000b1') ->> 'role', 'participant', 'a plain member reads as a participant');

-- Manager actions wait for the seal.
select throws_ok($$ select private.release_meet_activity_attempt('a7e50000-0000-4000-8000-000000000002',
    'a7e50000-0000-4000-8000-0000000000b1',
    (select id from private.meet_activity_attempts where attempt_id = 'a7e50000-0000-4000-8000-0000000000e1'), true) $$,
  '55000', null, 'a live attempt is released from the room, not the app');
select throws_ok($$ select private.grade_meet_activity_result('a7e50000-0000-4000-8000-000000000002',
    (select id from private.meet_activity_results where participant_alias = 'a7e50000-0000-4000-8000-000000000202'),
    0, 50, null) $$,
  '55000', null, 'a live attempt is marked from the room, not the app');
select throws_ok($$ select private.save_meet_activity_result_ai_feedback('a7e50000-0000-4000-8000-000000000002',
    (select id from private.meet_activity_results where participant_alias = 'a7e50000-0000-4000-8000-000000000202'),
    0, 'Too early') $$,
  '55000', null, 'AI feedback waits for the seal');

-- The final snapshot seals the attempt; later worker writes stop.
select is(
  private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e1',
    null, 'Check-in', 2, false, true,
    jsonb_build_array(pg_temp.mar_row('02', '01', 'a7e50000-0000-4000-8000-000000000005', 500, 1))),
  '{"applied": 1, "finalized": true}'::jsonb, 'the final snapshot applies and seals');
select is(
  private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e1',
    null, 'Check-in', 2, true, false,
    jsonb_build_array(pg_temp.mar_row('02', '01', 'a7e50000-0000-4000-8000-000000000005', 900, 2))),
  '{"applied": 0, "finalized": true}'::jsonb, 'a write after the seal returns without writing');

reset role;
select ok((select revision = 1 and released_at is null from private.meet_activity_results
  where participant_alias = 'a7e50000-0000-4000-8000-000000000201'
    and item_id = 'a7e50000-0000-4000-8000-000000000102'), 'the sealed row is unchanged');
select is((select count(*)::integer from private.meet_activity_results r
  join private.meet_activity_attempts a on a.id = r.attempt_ref
  where a.attempt_id = 'a7e50000-0000-4000-8000-0000000000e1'), 4, 'the sealed attempt holds four rows');
select throws_ok($$ insert into private.meet_activity_results (attempt_ref, item_id, item_position, item_kind,
    item_prompt, participant_alias, source_seq)
    select id, gen_random_uuid(), 0, 'short', 'Late', gen_random_uuid(), 1
    from private.meet_activity_attempts where attempt_id = 'a7e50000-0000-4000-8000-0000000000e1' $$,
  '55000', null, 'no writer can add a row to a sealed attempt');
select throws_ok($$ update private.meet_activity_attempts set finalized_at = null
    where attempt_id = 'a7e50000-0000-4000-8000-0000000000e1' $$,
  '55000', null, 'a sealed attempt cannot reopen');
select throws_ok($$ update private.meet_activity_results set participant_alias = gen_random_uuid()
    where participant_alias = 'a7e50000-0000-4000-8000-000000000201' $$,
  '55000', null, 'a result identity is immutable');
select throws_ok($$ update public.workspace_meetings set ws_id = 'a7e50000-0000-4000-8000-0000000000a2'
    where id = 'a7e50000-0000-4000-8000-0000000000b1' $$,
  '23514', null, 'a meeting with results cannot change workspace');
set local role service_role;

-- Marking a sealed attempt.
create temp table mar_target as
select id from private.meet_activity_results
where participant_alias = 'a7e50000-0000-4000-8000-000000000201'
  and item_id = 'a7e50000-0000-4000-8000-000000000102';

select throws_ok($$ select private.grade_meet_activity_result('a7e50000-0000-4000-8000-000000000003',
    (select id from mar_target), 1, 70, null) $$,
  '42501', null, 'a plain member cannot mark');
select throws_ok($$ select private.grade_meet_activity_result('a7e50000-0000-4000-8000-000000000002',
    gen_random_uuid(), 1, 70, null) $$,
  '42501', null, 'a missing result reads as denied');
select throws_ok($$ select private.grade_meet_activity_result('a7e50000-0000-4000-8000-000000000002',
    (select id from mar_target), 0, 70, null) $$,
  '40001', null, 'a mark for a replaced answer is refused');
select throws_ok($$ select private.grade_meet_activity_result('a7e50000-0000-4000-8000-000000000002',
    (select id from mar_target), 1, null, 'feedback alone') $$,
  '22023', null, 'feedback without a score is refused');
select ok((select score = 70 and feedback = 'Name the membrane'
    and graded_by = 'a7e50000-0000-4000-8000-000000000002'
  from private.grade_meet_activity_result('a7e50000-0000-4000-8000-000000000002',
    (select id from mar_target), 1, 70, '  Name the membrane ')), 'the host marks a sealed answer');

-- AI drafts stay with managers.
select throws_ok($$ select private.save_meet_activity_result_ai_feedback('a7e50000-0000-4000-8000-000000000005',
    (select id from mar_target), 1, 'Draft') $$,
  '42501', null, 'a learner cannot save AI feedback');
select throws_ok($$ select private.save_meet_activity_result_ai_feedback('a7e50000-0000-4000-8000-000000000002',
    (select id from mar_target), 0, 'Draft') $$,
  '40001', null, 'an AI draft for a replaced answer is refused');
select is((private.save_meet_activity_result_ai_feedback('a7e50000-0000-4000-8000-000000000004',
    (select id from mar_target), 1, 'Mention osmotic pressure')).feedback,
  'Mention osmotic pressure', 'a workspace admin saves an AI draft');

-- Release.
select throws_ok($$ select private.release_meet_activity_attempt('a7e50000-0000-4000-8000-000000000003',
    'a7e50000-0000-4000-8000-0000000000b1',
    (select id from private.meet_activity_attempts where attempt_id = 'a7e50000-0000-4000-8000-0000000000e1'), true) $$,
  '42501', null, 'a plain member cannot release');
select ok((private.release_meet_activity_attempt('a7e50000-0000-4000-8000-000000000002',
    'a7e50000-0000-4000-8000-0000000000b1',
    (select id from private.meet_activity_attempts where attempt_id = 'a7e50000-0000-4000-8000-0000000000e1'),
    true)).released_by = 'a7e50000-0000-4000-8000-000000000002', 'the host releases a sealed attempt');

create temp table mar_learner as
select private.list_meet_activity_results('a7e50000-0000-4000-8000-000000000005',
  'a7e50000-0000-4000-8000-0000000000b1') as v;
select is((select jsonb_array_length(v -> 'results') from mar_learner), 2,
  'the learner reads only their own two released rows');
select ok((select not (v::text like '%ai_feedback%') and not (v::text like '%osmotic%')
    and not (v::text like '%participant_alias%') and not (v::text like '%account_id%')
    and not (v::text like '%graded_by%') and not (v::text like '%participant_name%')
    and not (v::text like '%Answer 0102%') and not (v::text like '%Learner 02%') from mar_learner),
  'the learner read carries no AI draft, identities or other learners'' answers');
select is((select v -> 'results' -> 1 ->> 'feedback' from mar_learner), 'Name the membrane',
  'the learner reads the released teacher feedback');
select is(private.list_meet_activity_results('a7e50000-0000-4000-8000-000000000006',
  'a7e50000-0000-4000-8000-0000000000b1') -> 'results', '[]'::jsonb, 'an outsider reads nothing');
select is(private.list_meet_activity_results('a7e50000-0000-4000-8000-000000000002',
  'a7e50000-0000-4000-8000-0000000000ff'),
  '{"role": "participant", "attempts": [], "results": []}'::jsonb,
  'a missing meeting reads like an empty one');
select throws_ok($$ select private.release_meet_activity_attempt('a7e50000-0000-4000-8000-000000000006',
    'a7e50000-0000-4000-8000-0000000000b1',
    (select id from private.meet_activity_attempts where attempt_id = 'a7e50000-0000-4000-8000-0000000000e1'), true) $$,
  '42501', null, 'the host of another workspace cannot release here');
select throws_ok($$ select private.grade_meet_activity_result('a7e50000-0000-4000-8000-000000000006',
    (select id from mar_target), 1, 10, null) $$,
  '42501', null, 'the host of another workspace cannot mark here');
select throws_ok($$ select private.release_meet_activity_attempt('a7e50000-0000-4000-8000-000000000002',
    'a7e50000-0000-4000-8000-0000000000b2',
    (select id from private.meet_activity_attempts where attempt_id = 'a7e50000-0000-4000-8000-0000000000e1'), true) $$,
  'P0002', null, 'an attempt cannot be released through another meeting');
select is((select r ->> 'ai_feedback'
  from jsonb_array_elements(private.list_meet_activity_results('a7e50000-0000-4000-8000-000000000002',
    'a7e50000-0000-4000-8000-0000000000b1') -> 'results') r
  where r ->> 'id' = (select id::text from mar_target)), 'Mention osmotic pressure',
  'the host reads the AI draft');

-- RLS as defense in depth (grants exist only inside this rolled-back test).
reset role;
grant usage on schema private to authenticated;
grant select on private.meet_activity_attempts, private.meet_activity_results,
  private.meet_activity_result_ai_feedback to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a7e50000-0000-4000-8000-000000000005', true);
select is((select count(*)::integer from private.meet_activity_results), 2, 'RLS shows a learner their released rows');
select is((select count(*)::integer from private.meet_activity_result_ai_feedback), 0, 'RLS hides AI drafts from a learner');
select is((select count(*)::integer from private.meet_activity_attempts), 0, 'RLS hides attempts from a learner');
select set_config('request.jwt.claim.sub', 'a7e50000-0000-4000-8000-000000000003', true);
select is((select count(*)::integer from private.meet_activity_results), 0, 'RLS hides results from a plain member');
select set_config('request.jwt.claim.sub', 'a7e50000-0000-4000-8000-000000000002', true);
select is((select count(*)::integer from private.meet_activity_results), 4, 'RLS shows the host every result');
select is((select count(*)::integer from private.meet_activity_result_ai_feedback), 1, 'RLS shows the host AI drafts');
reset role;

set local role service_role;
select ok((private.release_meet_activity_attempt('a7e50000-0000-4000-8000-000000000002',
    'a7e50000-0000-4000-8000-0000000000b1',
    (select id from private.meet_activity_attempts where attempt_id = 'a7e50000-0000-4000-8000-0000000000e1'),
    false)).released_at is null, 'the host withdraws a release');
select is(private.list_meet_activity_results('a7e50000-0000-4000-8000-000000000005',
  'a7e50000-0000-4000-8000-0000000000b1') -> 'results', '[]'::jsonb, 'a withdrawn release hides the rows again');

-- Per meeting row cap.
reset role;
insert into private.meet_activity_attempts (ws_id, meeting_id, activity_kind, attempt_id, title)
values ('a7e50000-0000-4000-8000-0000000000a1', 'a7e50000-0000-4000-8000-0000000000b2', 'quiz',
  'a7e50000-0000-4000-8000-0000000000e2', 'Capacity');
insert into private.meet_activity_results (attempt_ref, item_id, item_position, item_kind, item_prompt,
  participant_alias, source_seq)
select a.id, gen_random_uuid(), 0, 'round', 'Round', gen_random_uuid(), 1
from private.meet_activity_attempts a, generate_series(1, 9999)
where a.attempt_id = 'a7e50000-0000-4000-8000-0000000000e2';
set local role service_role;
select lives_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b2', 'quiz', 'a7e50000-0000-4000-8000-0000000000e3',
    null, 'Last row', 1, false, false, jsonb_build_array(pg_temp.mar_row('01', '01', null, 1))) $$,
  'a meeting may reach 10000 rows');
select throws_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b2', 'quiz', 'a7e50000-0000-4000-8000-0000000000e3',
    null, 'Over', 1, false, false, jsonb_build_array(pg_temp.mar_row('01', '02', null, 2))) $$,
  '54000', null, 'a meeting cannot pass 10000 rows');
select is(private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b2', 'quiz', 'a7e50000-0000-4000-8000-0000000000e3',
    null, 'Regrade', 1, false, false, jsonb_build_array(pg_temp.mar_row('01', '01', null, 2, 0, 90))),
  '{"applied": 1, "finalized": false}'::jsonb, 'updating an existing row at the cap still applies');
select is(private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b2', 'quiz', 'a7e50000-0000-4000-8000-0000000000e3',
    null, 'Regrade', 1, false, false, jsonb_build_array(
      pg_temp.mar_row('01', '01', null, 3, 0, 95),
      pg_temp.mar_row('01', '09', 'a7e50000-0000-4000-8000-0000000000ff', 3))),
  '{"applied": 1, "finalized": false}'::jsonb,
  'a skipped row of a missing account does not count against the cap');


-- Per meeting attempt cap.
reset role;
insert into private.meet_activity_attempts (ws_id, meeting_id, activity_kind, attempt_id, title)
select 'a7e50000-0000-4000-8000-0000000000a1', 'a7e50000-0000-4000-8000-0000000000b2', 'quiz',
  gen_random_uuid(), 'Filler'
from generate_series(1, 198);
set local role service_role;
select throws_ok($$ select private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b2', 'quiz', gen_random_uuid(),
    null, 'One too many', 0, false, false, '[]'::jsonb) $$,
  '54000', null, 'a meeting cannot pass 200 attempts');

-- Deletion.
reset role;
delete from auth.users where id = 'a7e50000-0000-4000-8000-000000000004';
select is((select count(*)::integer from private.meet_activity_result_ai_feedback
  where generated_by is null and feedback = 'Mention osmotic pressure'), 1,
  'deleting a manager account keeps their AI draft without the actor id');
-- public.users and the membership row outlive the Auth user, so only the Auth
-- fence stops the deleted manager from writing attributions after erasure.
set local role service_role;
select throws_ok($$ select private.grade_meet_activity_result('a7e50000-0000-4000-8000-000000000004',
    (select id from private.meet_activity_results where participant_alias = 'a7e50000-0000-4000-8000-000000000202'),
    0, 50) $$,
  '42501', null, 'a deleted manager cannot mark');
select throws_ok($$ select private.release_meet_activity_attempt('a7e50000-0000-4000-8000-000000000004',
    'a7e50000-0000-4000-8000-0000000000b1',
    (select id from private.meet_activity_attempts where attempt_id = 'a7e50000-0000-4000-8000-0000000000e1'), true) $$,
  '42501', null, 'a deleted manager cannot release');
select throws_ok($$ select private.save_meet_activity_result_ai_feedback('a7e50000-0000-4000-8000-000000000004',
    (select id from private.meet_activity_results where participant_alias = 'a7e50000-0000-4000-8000-000000000202'),
    0, 'Late draft') $$,
  '42501', null, 'a deleted manager cannot save an AI draft');
reset role;
-- A row of the same room participant that carries no account id.
insert into private.meet_activity_attempts (ws_id, meeting_id, activity_kind, attempt_id, title)
values ('a7e50000-0000-4000-8000-0000000000a1', 'a7e50000-0000-4000-8000-0000000000b2', 'quiz',
  'a7e50000-0000-4000-8000-0000000000e9', 'Erasure');
insert into private.meet_activity_results (attempt_ref, item_id, item_position, item_kind,
  item_prompt, participant_alias, account_id, source_seq)
select a.id, v.item, v.pos, 'short', 'Prompt', 'a7e50000-0000-4000-8000-000000000209', v.account, 1
from private.meet_activity_attempts a,
  (values ('a7e50000-0000-4000-8000-0000000000f1'::uuid, 0, 'a7e50000-0000-4000-8000-000000000005'::uuid),
          ('a7e50000-0000-4000-8000-0000000000f2'::uuid, 1, null::uuid),
          -- Another account under the same participant id.
          ('a7e50000-0000-4000-8000-0000000000f3'::uuid, 2, 'a7e50000-0000-4000-8000-000000000006'::uuid)
  ) v(item, pos, account)
where a.attempt_id = 'a7e50000-0000-4000-8000-0000000000e9';
insert into private.meet_activity_result_ai_feedback (result_id, feedback, result_revision)
select r.id, 'Other account draft', 0 from private.meet_activity_results r
where r.item_id = 'a7e50000-0000-4000-8000-0000000000f3';
-- Track result identities as well as the account id so a set-null would
-- still fail the erasure assertion.
create temporary table mar_learner_result_ids on commit drop as
select id from private.meet_activity_results
where account_id = 'a7e50000-0000-4000-8000-000000000005';
select is((select count(*)::integer from pg_temp.mar_learner_result_ids), 3,
  'the learner owns three results before account deletion');
delete from auth.users where id = 'a7e50000-0000-4000-8000-000000000005';
select is((select count(*)::integer from private.meet_activity_results
  where participant_alias = 'a7e50000-0000-4000-8000-000000000209'
    and account_id = 'a7e50000-0000-4000-8000-000000000005'), 0,
  'deleting an account deletes the rows that name it');
select is((select count(*)::integer from private.meet_activity_results
  where item_id = 'a7e50000-0000-4000-8000-0000000000f2' and account_id is null), 1,
  'a guest row under the same participant id stays');
select ok((select account_id = 'a7e50000-0000-4000-8000-000000000006'
  from private.meet_activity_results
  where item_id = 'a7e50000-0000-4000-8000-0000000000f3'),
  'a row of another account under the same participant id survives');
select is((select count(*)::integer from private.meet_activity_result_ai_feedback
  where feedback = 'Other account draft'), 1, 'and so does its AI draft');
select is((select count(*)::integer from private.meet_activity_results
  where account_id = 'a7e50000-0000-4000-8000-000000000005'
    or id in (select id from pg_temp.mar_learner_result_ids)), 0,
  'deleting an account deletes its results');
-- The capacity fixture reuses the alias in a different attempt. That row
-- belongs to a guest and must survive the learner's deletion.
select is((select r.score
  from private.meet_activity_results r
  join private.meet_activity_attempts a on a.id = r.attempt_ref
  where a.attempt_id = 'a7e50000-0000-4000-8000-0000000000e3'
    and r.participant_alias = 'a7e50000-0000-4000-8000-000000000201'
    and r.account_id is null), 95::numeric,
  'an unrelated guest result sharing the alias survives account deletion');
select is((select count(*)::integer from private.meet_activity_result_ai_feedback
  where feedback = 'Mention osmotic pressure'), 0, 'and the AI drafts on them');

-- A write delayed past the deletion stores nothing for the deleted account.
set local role service_role;
select is(private.record_meet_activity_results(
    'a7e50000-0000-4000-8000-0000000000b1', 'live-assessment', 'a7e50000-0000-4000-8000-0000000000e8',
    null, 'Late', 1, false, false,
    jsonb_build_array(
      pg_temp.mar_row('01', '01', 'a7e50000-0000-4000-8000-000000000005', 900),
      -- Graded by the manager account deleted above.
      pg_temp.mar_row('01', '06', null, 900, 0, 50)
        || '{"gradedBy": "a7e50000-0000-4000-8000-000000000004"}'::jsonb)),
  '{"applied": 1, "finalized": false}'::jsonb,
  'a delayed write applies only the rows of accounts that still exist');
reset role;
select is((select count(*)::integer
  from private.meet_activity_results r
  join private.meet_activity_attempts a on a.id = r.attempt_ref
  where r.account_id = 'a7e50000-0000-4000-8000-000000000005'
    or (a.attempt_id = 'a7e50000-0000-4000-8000-0000000000e8'
      and r.item_id = 'a7e50000-0000-4000-8000-000000000101'
      and r.participant_alias = 'a7e50000-0000-4000-8000-000000000201')), 0,
  'the delayed write did not bring the deleted account back');
select ok((select r.score = 50 and r.graded_by is null and r.graded_at is not null
  from private.meet_activity_results r
  join private.meet_activity_attempts a on a.id = r.attempt_ref
  where a.attempt_id = 'a7e50000-0000-4000-8000-0000000000e8'),
  'a mark from a deleted grader keeps the score without the grader');

-- A foreign-key set-null detach locks only the attempt row. Moving the
-- meeting to another workspace makes every update that reads the meeting fail,
-- so a detach that succeeds here did not take the meeting path.
insert into private.meet_activity_instances (id, ws_id, series_key, activity_kind, title) values
  ('a7e50000-0000-4000-8000-0000000000d3', 'a7e50000-0000-4000-8000-0000000000a1', 'meeting:detach', 'live-assessment', 'Detach');
insert into private.meet_activity_attempts (id, ws_id, meeting_id, activity_instance_id, activity_kind,
  attempt_id, title, finalized_at, released_at, released_by)
values ('a7e50000-0000-4000-8000-0000000003a1', 'a7e50000-0000-4000-8000-0000000000a1',
  'a7e50000-0000-4000-8000-0000000000b1', 'a7e50000-0000-4000-8000-0000000000d3', 'live-assessment',
  'a7e50000-0000-4000-8000-0000000003a2', 'Detach check', now(), now(), 'a7e50000-0000-4000-8000-000000000002');
alter table public.workspace_meetings disable trigger guard_meet_activity_attempt_meeting_move;
update public.workspace_meetings set ws_id = 'a7e50000-0000-4000-8000-0000000000a2'
where id = 'a7e50000-0000-4000-8000-0000000000b1';
alter table public.workspace_meetings enable trigger guard_meet_activity_attempt_meeting_move;
select throws_ok($$update private.meet_activity_attempts set title = 'Changed'
  where id = 'a7e50000-0000-4000-8000-0000000003a1'$$, '23514', null,
  'an ordinary attempt update reads the meeting');
select throws_ok($$update private.meet_activity_attempts set activity_instance_id = null, title = 'Changed'
  where id = 'a7e50000-0000-4000-8000-0000000003a1'$$, '23514', null,
  'a detach that changes another column takes the full meeting path');
select lives_ok($$delete from private.meet_activity_instances where id = 'a7e50000-0000-4000-8000-0000000000d3'$$,
  'deleting an activity instance detaches its attempt without the meeting path');
select ok((select activity_instance_id is null and title = 'Detach check' and finalized_at is not null
    and released_at is not null and released_by = 'a7e50000-0000-4000-8000-000000000002'
  from private.meet_activity_attempts where id = 'a7e50000-0000-4000-8000-0000000003a1'),
  'the instance detach keeps the seal and release state');
select lives_ok($$update private.meet_activity_attempts set released_by = null
  where id = 'a7e50000-0000-4000-8000-0000000003a1'$$,
  'clearing the releasing user is a detach without the meeting path');
select ok((select released_by is null and released_at is not null
  from private.meet_activity_attempts where id = 'a7e50000-0000-4000-8000-0000000003a1'),
  'the releasing-user detach keeps the attempt released');
alter table public.workspace_meetings disable trigger guard_meet_activity_attempt_meeting_move;
update public.workspace_meetings set ws_id = 'a7e50000-0000-4000-8000-0000000000a1'
where id = 'a7e50000-0000-4000-8000-0000000000b1';
alter table public.workspace_meetings enable trigger guard_meet_activity_attempt_meeting_move;

delete from public.workspace_meetings where id = 'a7e50000-0000-4000-8000-0000000000b1';
select is((select count(*)::integer from private.meet_activity_attempts
  where meeting_id = 'a7e50000-0000-4000-8000-0000000000b1'), 0,
  'deleting a meeting deletes its attempts and results');

select * from finish();
rollback;
