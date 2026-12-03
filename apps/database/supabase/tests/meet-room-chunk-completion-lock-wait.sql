\ir helpers/local-dblink.inc
begin;
set local search_path = public, extensions;
select plan(15);

-- Commit the fixture so that both independent connections see it.
do $setup$
begin
  perform dblink_connect('room_writer', pg_temp.fixture_dblink_connstr());
  perform dblink_connect('room_completion', pg_temp.fixture_dblink_connstr());
  perform dblink_exec('room_writer', $remote$
    begin;
    -- A rerun on the same database starts from a clean session.
    delete from public.meet_ai_chunks
      where session_id = 'ab0c0000-0000-4000-8000-000000000004';
    delete from public.meet_ai_sessions
      where id = 'ab0c0000-0000-4000-8000-000000000004';
    delete from public.workspace_meetings
      where id = 'ab0c0000-0000-4000-8000-000000000003';
    insert into auth.users(id) values ('ab0c0000-0000-4000-8000-000000000001')
      on conflict do nothing;
    insert into public.users(id) values ('ab0c0000-0000-4000-8000-000000000001')
      on conflict do nothing;
    insert into public.workspaces(id, name, creator_id, personal) values
      ('ab0c0000-0000-4000-8000-000000000002', 'Room completion lock wait',
        'ab0c0000-0000-4000-8000-000000000001', false) on conflict do nothing;
    insert into public.workspace_meetings(id, ws_id, creator_id, name) values
      ('ab0c0000-0000-4000-8000-000000000003', 'ab0c0000-0000-4000-8000-000000000002',
        'ab0c0000-0000-4000-8000-000000000001', 'Room completion lock wait');
    insert into public.meet_ai_sessions(id, meeting_id, user_id) values
      ('ab0c0000-0000-4000-8000-000000000004', 'ab0c0000-0000-4000-8000-000000000003',
        'ab0c0000-0000-4000-8000-000000000001');
    do $fixture$
    begin
      perform public.reserve_meet_ai_chunk('ab0c0000-0000-4000-8000-000000000005',
        'ab0c0000-0000-4000-8000-000000000004', 0, 0, 8);
      perform public.reserve_meet_ai_chunk('ab0c0000-0000-4000-8000-000000000006',
        'ab0c0000-0000-4000-8000-000000000004', 1, 8, 8);
      perform public.reserve_meet_ai_chunk('ab0c0000-0000-4000-8000-000000000007',
        'ab0c0000-0000-4000-8000-000000000004', 2, 16, 8);
      perform public.note_meet_ai_room_consent_revision(
        'ab0c0000-0000-4000-8000-000000000004', 4);
    end $fixture$;
    commit;
  $remote$);
  perform dblink_exec('room_completion',
    'set role service_role; set statement_timeout = ''10s''; set lock_timeout = ''5s''');
end $setup$;

create function pg_temp.complete_query(p_id uuid, p_revision bigint)
returns text language sql as $$
  select format($query$
    select (public.complete_meet_ai_legacy_chunk(%L, %L, 'late text', null,
      null, %s, clock_timestamp() + interval '10 seconds')).status
  $query$, c.id, c.attempt_id, p_revision)
  from public.meet_ai_chunks c where c.id = p_id;
$$;
create function pg_temp.await_lock_wait(p_id uuid) returns boolean
language plpgsql as $$
declare deadline timestamptz := clock_timestamp() + interval '3 seconds';
begin
  loop
    perform pg_stat_clear_snapshot();
    exit when exists (
      select 1 from pg_stat_activity where wait_event_type = 'Lock'
        and pid <> pg_backend_pid()
        and query like '%complete_meet_ai_legacy_chunk%'
        and query like '%' || p_id || '%'
    );
    if clock_timestamp() > deadline then
      raise exception 'The completion did not wait on the session lock';
    end if;
    perform pg_sleep(0.01);
  end loop;
  return true;
end
$$;

-- A withdrawal records a newer revision while a completion for the older
-- revision is in flight. The completion waits for the session lock, then
-- reads the committed revision and refuses.
select lives_ok($$select dblink_exec('room_writer', $remote$
  begin;
  set local role service_role;
  do $withdraw$ begin
    perform public.note_meet_ai_room_consent_revision(
      'ab0c0000-0000-4000-8000-000000000004', 8);
  end $withdraw$;
$remote$)$$, 'the withdrawal holds the session while recording revision 8');
select is(dblink_send_query('room_completion',
  pg_temp.complete_query('ab0c0000-0000-4000-8000-000000000005', 4)), 1,
  'a completion for revision 4 starts while the withdrawal is open');
select ok(pg_temp.await_lock_wait('ab0c0000-0000-4000-8000-000000000005'),
  'the completion waits on the session lock');
select dblink_exec('room_writer', 'commit');
select throws_ok($$
  select * from dblink_get_result('room_completion') as r(status text)
$$, '55000', 'Room chunk completion requires the current consent revision',
  'the completion reads the committed revision after the wait and stores nothing');
select * from dblink_get_result('room_completion') as r(status text);
select is((select status || ':' || coalesce(transcript, '<null>')
    from public.meet_ai_chunks where id = 'ab0c0000-0000-4000-8000-000000000005'),
  'processing:<null>', 'the withdrawn chunk keeps no provider text');

-- The reservation deadline is checked with the clock after the locks. A
-- reservation that was current when the completion started but expired while
-- it waited is refused.
select lives_ok($$select dblink_exec('room_writer', $remote$
  begin;
  do $hold$ begin
    perform 1 from public.meet_ai_sessions
      where id = 'ab0c0000-0000-4000-8000-000000000004' for update;
  end $hold$;
  update public.meet_ai_chunks
    set attempt_started_at = clock_timestamp() - interval '89 seconds'
    where id = 'ab0c0000-0000-4000-8000-000000000006';
$remote$)$$, 'another transaction holds the session with a reservation near expiry');
select is(dblink_send_query('room_completion',
  pg_temp.complete_query('ab0c0000-0000-4000-8000-000000000006', 8)), 1,
  'a completion for the current revision starts inside the deadline');
select ok(pg_temp.await_lock_wait('ab0c0000-0000-4000-8000-000000000006'),
  'the completion waits on the session lock');
select pg_sleep(2);
select dblink_exec('room_writer', 'commit');
select throws_ok($$
  select * from dblink_get_result('room_completion') as r(status text)
$$, '55000', 'Room chunk completion requires a current reservation',
  'a reservation that expired during the wait is refused');
select * from dblink_get_result('room_completion') as r(status text);
select is((select status || ':' || coalesce(transcript, '<null>')
    from public.meet_ai_chunks where id = 'ab0c0000-0000-4000-8000-000000000006'),
  'processing:<null>', 'the expired reservation keeps no provider text');

-- A withdrawal fences the session before the room changes. A completion at
-- the current revision that reaches the session lock while the fence is open
-- waits, then refuses once the fence commits.
select lives_ok($$select dblink_exec('room_writer', $remote$
  begin;
  set local role service_role;
  do $fence$ begin
    perform public.fence_meet_ai_room_withdrawal(
      'ab0c0000-0000-4000-8000-000000000003');
  end $fence$;
$remote$)$$, 'the withdrawal holds the session while writing its fence');
select is(dblink_send_query('room_completion',
  pg_temp.complete_query('ab0c0000-0000-4000-8000-000000000007', 8)), 1,
  'a completion at the current revision starts while the fence is open');
select ok(pg_temp.await_lock_wait('ab0c0000-0000-4000-8000-000000000007'),
  'the completion waits on the session lock');
select dblink_exec('room_writer', 'commit');
select throws_ok($$
  select * from dblink_get_result('room_completion') as r(status text)
$$, '55000', 'Room chunk completion requires the current consent revision',
  'the completion is refused once the withdrawal fence commits');
select * from dblink_get_result('room_completion') as r(status text);
select is((select status || ':' || coalesce(transcript, '<null>')
    from public.meet_ai_chunks where id = 'ab0c0000-0000-4000-8000-000000000007'),
  'processing:<null>', 'the fenced chunk keeps no provider text');

select dblink_exec('room_writer', $remote$
  begin;
  delete from public.meet_ai_chunks
    where session_id = 'ab0c0000-0000-4000-8000-000000000004';
  delete from public.meet_ai_sessions
    where id = 'ab0c0000-0000-4000-8000-000000000004';
  delete from public.workspace_meetings
    where id = 'ab0c0000-0000-4000-8000-000000000003';
  commit;
$remote$);
select dblink_disconnect('room_writer');
select dblink_disconnect('room_completion');
select * from finish();
rollback;
