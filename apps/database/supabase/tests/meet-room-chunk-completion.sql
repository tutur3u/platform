begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);

insert into public.users(id) values ('00000000-0000-4000-8000-0000004cc001');
insert into public.workspaces(id, name, personal, creator_id) values
  ('00000000-0000-4000-8000-0000004cc002', 'Room completion', false,
   '00000000-0000-4000-8000-0000004cc001');
insert into public.workspace_members(ws_id, user_id, type) values
  ('00000000-0000-4000-8000-0000004cc002', '00000000-0000-4000-8000-0000004cc001',
   'MEMBER') on conflict do nothing;
insert into public.workspace_meetings(id, ws_id, creator_id, name, time) values
  ('00000000-0000-4000-8000-0000004cc003', '00000000-0000-4000-8000-0000004cc002',
   '00000000-0000-4000-8000-0000004cc001', 'Room completion', now());
-- A minute-old session admits the ten chunk sequences reserved below.
insert into public.meet_ai_sessions(id, meeting_id, user_id, created_at) values
  ('00000000-0000-4000-8000-0000004cc004', '00000000-0000-4000-8000-0000004cc003',
   '00000000-0000-4000-8000-0000004cc001', now() - interval '1 minute');

-- The final schema never installs the reservation-expiry or lock-nowait guard
-- on the deployed writer's direct update.
select ok((
  select p.prosrc !~* 'nowait|interval|meet_ai_sessions'
    from pg_proc p
    where p.oid = 'private.guard_meet_ai_room_chunk_completion()'::regprocedure
), 'the direct-update guard has no expiry, session read or NOWAIT lock');

create function pg_temp.attempt(p_id uuid) returns uuid language sql as $$
  select attempt_id from public.meet_ai_chunks where id = p_id
$$;
create function pg_temp.complete_by(p_id uuid, p_text text, p_revision bigint,
  p_commit_by timestamptz)
returns public.meet_ai_chunks language sql as $$
  select public.complete_meet_ai_legacy_chunk(
    p_id, pg_temp.attempt(p_id), p_text, null, null, p_revision, p_commit_by)
$$;
-- A completion that has just read the room commits inside its deadline.
create function pg_temp.complete(p_id uuid, p_text text, p_revision bigint)
returns public.meet_ai_chunks language sql as $$
  select pg_temp.complete_by(p_id, p_text, p_revision,
    clock_timestamp() + interval '10 seconds')
$$;
set local role service_role;
do $$
begin
  for i in 0..9 loop
    perform public.reserve_meet_ai_chunk(
      ('00000000-0000-4000-8000-0000004cc01' || i)::uuid,
      '00000000-0000-4000-8000-0000004cc004', i, i * 8, 8);
  end loop;
end $$;

-- An older writer's direct update cannot complete a legacy chunk or write
-- its text; only the fenced completion can.
select throws_ok($$
  update public.meet_ai_chunks set status = 'completed', transcript = 'fixture'
    where id = '00000000-0000-4000-8000-0000004cc010'
$$, '55000', 'Room chunk completion requires the fenced completion',
  'a direct update cannot complete a legacy chunk');
select throws_ok($$
  update public.meet_ai_chunks set transcript = 'partial'
    where id = '00000000-0000-4000-8000-0000004cc010'
$$, '55000', 'Room chunk completion requires the fenced completion',
  'a direct update cannot write legacy chunk text');
select is((select status || ':' || coalesce(transcript, '<null>')
    from public.meet_ai_chunks where id = '00000000-0000-4000-8000-0000004cc010'),
  'processing:<null>', 'the refused direct writes store no text');
update public.meet_ai_chunks set attempt_started_at = now() - interval '91 seconds'
  where id = '00000000-0000-4000-8000-0000004cc011';
select lives_ok($$
  update public.meet_ai_chunks set status = 'failed'
    where id = '00000000-0000-4000-8000-0000004cc011'
$$, 'a direct update can still fail a legacy chunk');

-- A session with no recorded revision never matches a null argument.
select throws_ok($$
  select pg_temp.complete('00000000-0000-4000-8000-0000004cc017', 'unrecorded', null)
$$, '55000', 'Room consent revision is required',
  'a null revision does not match an unrecorded session revision');

select lives_ok($$
  select public.note_meet_ai_room_consent_revision(
    '00000000-0000-4000-8000-0000004cc004', 4)
$$, 'the worker records the room revision');
select is((pg_temp.complete('00000000-0000-4000-8000-0000004cc010', 'fixture', 4)).transcript,
  'fixture', 'the fenced completion completes a legacy chunk');
select is(coalesce(current_setting('meet_ai.fenced_room_completion', true), ''), '',
  'the fenced completion clears its setting before it returns');
select throws_ok($$
  update public.meet_ai_chunks set status = 'completed', transcript = 'after rpc'
    where id = '00000000-0000-4000-8000-0000004cc013'
$$, '55000', 'Room chunk completion requires the fenced completion',
  'a direct update after a fenced completion in the same transaction is refused');

-- Completed legacy text is immutable.
select throws_ok($$
  update public.meet_ai_chunks set transcript = 'replaced'
    where id = '00000000-0000-4000-8000-0000004cc010'
$$, '55000', 'Completed room chunk text is immutable',
  'a replay cannot replace completed text');
select lives_ok($$
  update public.meet_ai_chunks set status = 'completed', transcript = 'fixture'
    where id = '00000000-0000-4000-8000-0000004cc010'
$$, 'an identical direct replay is not a new error');
select throws_ok($$
  update public.meet_ai_chunks set status = 'failed'
    where id = '00000000-0000-4000-8000-0000004cc010'
$$, '55000', 'Completed room chunk text is immutable',
  'a completed chunk cannot be failed');
select throws_ok($$
  update public.meet_ai_chunks set status = 'processing', transcript = null,
      attempt_id = gen_random_uuid(), attempt_started_at = now()
    where id = '00000000-0000-4000-8000-0000004cc010'
$$, '55000', 'Completed room chunk text is immutable',
  'a completed chunk cannot be put back into processing');
select is(public.reserve_meet_ai_chunk('00000000-0000-4000-8000-0000004cc010',
    '00000000-0000-4000-8000-0000004cc004', 0, 0, 8), null,
  'a completed chunk cannot be re-reserved');
select is((select status || ':' || transcript from public.meet_ai_chunks
    where id = '00000000-0000-4000-8000-0000004cc010'),
  'completed:fixture', 'the completed chunk keeps its status and text');

-- Recorded room revision.
select lives_ok($$
  select public.note_meet_ai_room_consent_revision(
    '00000000-0000-4000-8000-0000004cc004', 2)
$$, 'an older revision is accepted without error');
select is((select room_consent_revision from public.meet_ai_sessions
    where id = '00000000-0000-4000-8000-0000004cc004'), 4::bigint,
  'an older revision never lowers the recorded one');
select throws_ok($$
  select public.note_meet_ai_room_consent_revision(
    '00000000-0000-4000-8000-0000004cc004', null)
$$, '55000', 'Room consent revision is required', 'a missing revision is refused');
select throws_ok($$
  select public.note_meet_ai_room_consent_revision(
    '00000000-0000-4000-8000-0000004cc004', -1)
$$, '55000', 'Room consent revision is required', 'a negative revision is refused');

-- Fenced completion.
select is((pg_temp.complete('00000000-0000-4000-8000-0000004cc012', 'rpc', 4)).transcript,
  'rpc', 'the fenced completion stores text for the recorded revision');
select is((select cost_usd from public.meet_ai_chunks
    where id = '00000000-0000-4000-8000-0000004cc012'), null::numeric,
  'the fenced completion accepts and stores a null cost for an unpriced attempt');
select is((pg_temp.complete('00000000-0000-4000-8000-0000004cc012', 'rpc', 4)).status,
  'completed', 'an identical fenced replay returns the completed chunk');
select throws_ok($$
  select pg_temp.complete('00000000-0000-4000-8000-0000004cc012', 'other', 4)
$$, '55000', 'Completed room chunk text is immutable',
  'a fenced replay cannot replace completed text');
select throws_ok($$
  select pg_temp.complete('00000000-0000-4000-8000-0000004cc013', 'ahead', 5)
$$, '55000', 'Room chunk completion requires the current consent revision',
  'a revision the worker has not recorded is refused');

select lives_ok($$
  select public.note_meet_ai_room_consent_revision(
    '00000000-0000-4000-8000-0000004cc004', 8)
$$, 'a newer revision replaces the recorded one');
select throws_ok($$
  select pg_temp.complete('00000000-0000-4000-8000-0000004cc013', 'after withdrawal', 4)
$$, '55000', 'Room chunk completion requires the current consent revision',
  'a completion after a withdrawal stores no new text');
select is((select status || ':' || coalesce(transcript, '<null>')
    from public.meet_ai_chunks where id = '00000000-0000-4000-8000-0000004cc013'),
  'processing:<null>', 'the withdrawn completion leaves the chunk untouched');

select throws_ok($$
  select public.complete_meet_ai_legacy_chunk(
    '00000000-0000-4000-8000-0000004cc013', gen_random_uuid(), 'other attempt',
    null, null, 8, clock_timestamp() + interval '10 seconds')
$$, '55000', 'Room chunk completion requires a current reservation',
  'another attempt cannot complete the chunk');
update public.meet_ai_chunks set attempt_started_at = now() - interval '91 seconds'
  where id = '00000000-0000-4000-8000-0000004cc014';
select throws_ok($$
  select pg_temp.complete('00000000-0000-4000-8000-0000004cc014', 'expired', 8)
$$, '55000', 'Room chunk completion requires a current reservation',
  'an expired reservation cannot complete through the fence');

select throws_ok($$
  select pg_temp.complete('00000000-0000-4000-8000-0000004cc013', 'no revision', null)
$$, '55000', 'Room consent revision is required',
  'a completion without a revision is refused');

-- A withdrawal fence refuses a completion even at the recorded revision.
select is(public.fence_meet_ai_room_withdrawal('00000000-0000-4000-8000-0000004cc003'),
  array['00000000-0000-4000-8000-0000004cc004']::uuid[],
  'a withdrawal fences the open legacy session and returns it');
select is(public.fence_meet_ai_room_withdrawal(gen_random_uuid()), '{}'::uuid[],
  'a meeting without an open legacy session fences nothing');
select throws_ok($$
  select pg_temp.complete('00000000-0000-4000-8000-0000004cc016', 'fenced', 8)
$$, '55000', 'Room chunk completion requires the current consent revision',
  'a completion inside the withdrawal fence is refused');
select is((select status || ':' || coalesce(transcript, '<null>')
    from public.meet_ai_chunks where id = '00000000-0000-4000-8000-0000004cc016'),
  'processing:<null>', 'the fenced completion stores no text');
update public.meet_ai_sessions
  set room_withdrawal_fenced_until = clock_timestamp() - interval '1 second'
  where id = '00000000-0000-4000-8000-0000004cc004';
select is((pg_temp.complete('00000000-0000-4000-8000-0000004cc016', 'after fence', 8)).transcript,
  'after fence', 'a completion after the fence lapses stores text');

select throws_ok($$
  select pg_temp.complete_by('00000000-0000-4000-8000-0000004cc018', 'no deadline', 8,
    null)
$$, '55000', 'Room chunk completion requires a commit deadline',
  'a completion without a commit deadline is refused');

-- A Decline or Mira Off whose fence could not be written records the room
-- revision after the withdrawal. A completion that read the room earlier
-- carries the older revision and is refused under the session lock.
select lives_ok($$
  select public.note_meet_ai_room_consent_revision(
    '00000000-0000-4000-8000-0000004cc004', 12)
$$, 'a withdrawal without a fence records the room revision after it');
select throws_ok($$
  select pg_temp.complete('00000000-0000-4000-8000-0000004cc019', 'stale read', 8)
$$, '55000', 'Room chunk completion requires the current consent revision',
  'a completion that read consent before the unfenced withdrawal is refused');

-- When neither the fence nor the revision could be written, the withdrawal
-- waits out the commit window. A completion that read the room before it, at
-- the then-current revision, is refused once its deadline has passed.
select throws_ok($$
  select pg_temp.complete_by('00000000-0000-4000-8000-0000004cc018', 'waited out', 12,
    clock_timestamp() - interval '1 second')
$$, '55000', 'Room chunk completion requires the current consent revision',
  'a completion past its commit deadline is refused at the current revision');
-- A deadline beyond the window plus the clock margin came from a fast clock.
select throws_ok($$
  select pg_temp.complete_by('00000000-0000-4000-8000-0000004cc018', 'fast clock', 12,
    clock_timestamp() + interval '13 seconds')
$$, '55000', 'Room chunk completion requires the current consent revision',
  'a deadline too far ahead of the database clock is refused');
select is((select string_agg(status || ':' || coalesce(transcript, '<null>'), ','
      order by id)
    from public.meet_ai_chunks where id in ('00000000-0000-4000-8000-0000004cc018',
      '00000000-0000-4000-8000-0000004cc019')),
  'processing:<null>,processing:<null>',
  'the refused late completions store no text');

update public.meet_ai_sessions set ended_at = now()
  where id = '00000000-0000-4000-8000-0000004cc004';
select throws_ok($$
  select pg_temp.complete('00000000-0000-4000-8000-0000004cc015', 'ended', 8)
$$, '55000', 'Room chunk completion requires the current consent revision',
  'an ended session cannot complete through the fence');
reset role;

select ok(not has_function_privilege('service_role',
    'private.guard_meet_ai_room_chunk_completion()', 'execute'),
  'the trigger function is not executable by service_role');
-- API roles cannot write chunks, so the completion setting gives them no
-- path around the guard, and only the fenced completion sets it.
select ok(not has_table_privilege('anon', 'public.meet_ai_chunks', 'update')
  and not has_table_privilege('authenticated', 'public.meet_ai_chunks', 'update')
  and not has_table_privilege('anon', 'public.meet_ai_chunks', 'insert')
  and not has_table_privilege('authenticated', 'public.meet_ai_chunks', 'insert'),
  'API roles cannot write room chunks');
select ok(not has_table_privilege('anon', 'public.meet_ai_sessions', 'update')
  and not has_table_privilege('authenticated', 'public.meet_ai_sessions', 'update')
  and not has_table_privilege('anon', 'public.meet_ai_sessions', 'insert')
  and not has_table_privilege('authenticated', 'public.meet_ai_sessions', 'insert'),
  'API roles cannot write the session revision or fence');
select is((select array_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text)
    from pg_proc p where p.prosrc like '%fenced_room_completion%'),
  array['complete_meet_ai_legacy_chunk(uuid,uuid,text,jsonb,numeric,bigint,timestamp with time zone)',
    'private.guard_meet_ai_room_chunk_completion()'],
  'only the fenced completion and its guard use the completion setting');
select ok(not has_function_privilege('authenticated',
    'public.fence_meet_ai_room_withdrawal(uuid)', 'execute')
  and has_function_privilege('service_role',
    'public.fence_meet_ai_room_withdrawal(uuid)', 'execute'),
  'only service_role can fence a withdrawal');

select * from finish();
rollback;
