\ir helpers/local-dblink.inc
begin;
set local search_path = public, extensions;
select plan(9);

-- Commit the fixture so that both independent service-role connections see it.
do $setup$
begin
  perform dblink_connect('meet_first', pg_temp.fixture_dblink_connstr());
  perform dblink_connect('meet_second', pg_temp.fixture_dblink_connstr());
  perform dblink_exec('meet_first', $remote$
    begin;
    insert into auth.users(id) values ('ab090000-0000-4000-8000-000000000001'),
      ('ab090000-0000-4000-8000-000000000002');
    insert into public.users(id) values ('ab090000-0000-4000-8000-000000000001'),
      ('ab090000-0000-4000-8000-000000000002') on conflict do nothing;
    insert into public.workspaces(id, name, creator_id, personal) values
      ('ab090000-0000-4000-8000-000000000003', 'Meet reservation race',
        'ab090000-0000-4000-8000-000000000001', false);
    insert into public.workspace_meetings(id, ws_id, creator_id, name) values
      ('ab090000-0000-4000-8000-000000000004', 'ab090000-0000-4000-8000-000000000003',
        'ab090000-0000-4000-8000-000000000001', 'Meet reservation race');
    do $fixture$
    declare
      session_id uuid;
    begin
      session_id := (private.meet_ai_self_v1_start_session(
        'ab090000-0000-4000-8000-000000000004', 'ab090000-0000-4000-8000-000000000001',
        'ab090000-0000-4000-8000-000000000003')).id;
      perform private.record_meet_ai_self_v1_admission(session_id,
        'ab090000-0000-4000-8000-000000000002', 1);
      perform private.meet_ai_self_v1_record_decision(session_id,
        'ab090000-0000-4000-8000-000000000002', 'allow', 'v1', 1,
        'en', encode(sha256('race notice'::bytea), 'hex'));
      perform private.meet_ai_self_v1_open_stream(session_id,
        'ab090000-0000-4000-8000-000000000002', 1, 1);
    end $fixture$;
    commit;
  $remote$);
  perform dblink_exec('meet_first',
    'begin; set local role service_role; set local statement_timeout = ''10s''');
  perform dblink_exec('meet_second',
    'set role service_role; set statement_timeout = ''10s''; set lock_timeout = ''5s''');
end $setup$;

create function pg_temp.reserve_race(owner_id uuid) returns text language sql as $$
  select format($query$
    select o.created from private.meet_ai_self_v1_reserve_owned_chunk(
      'ab090000-0000-4000-8000-000000000005', %L, %L,
      'ab090000-0000-4000-8000-000000000002', 0, 0, 0, 5000,
      sha256('race audio'::bytea), 1, 5, 1, %L) o
  $query$, s.id, c.id, owner_id)
  from public.meet_ai_sessions s join private.meet_ai_capture_streams c on c.session_id = s.id
  where s.meeting_id = 'ab090000-0000-4000-8000-000000000004';
$$;

select ok((select created from dblink('meet_first',
  pg_temp.reserve_race('ab090000-0000-4000-8000-000000000006')) as r(created boolean)),
  'the first connection holds the reservation and session lock');
select is(dblink_send_query('meet_second',
  pg_temp.reserve_race('ab090000-0000-4000-8000-000000000007')), 1,
  'the second request starts while the first transaction is open');
do $wait$
declare deadline timestamptz := clock_timestamp() + interval '3 seconds';
begin
  loop
    perform pg_stat_clear_snapshot();
    exit when exists (
      select 1 from pg_stat_activity where wait_event_type = 'Lock'
        and pid <> pg_backend_pid() and query like '%meet_ai_self_v1_reserve_owned_chunk%'
        and query like '%ab090000-0000-4000-8000-000000000007%'
    );
    if clock_timestamp() > deadline then
      raise exception 'Duplicate upload did not wait on the reservation lock';
    end if;
    perform pg_sleep(0.01);
  end loop;
end
$wait$;

select is(dblink_is_busy('meet_second'), 1, 'the duplicate waits on the database lock');
select dblink_exec('meet_first', 'commit; set role service_role');
select ok((select not created from dblink_get_result('meet_second') as r(created boolean)),
  'the second connection sees the committed reservation and creates none');
select * from dblink_get_result('meet_second') as r(created boolean);
select is((select cost_reserved_usd from public.meet_ai_sessions
  where meeting_id = 'ab090000-0000-4000-8000-000000000004'), 1::numeric,
  'both requests leave exactly one session reservation');

select throws_ok($$select * from dblink('meet_second', $remote$
  select private.meet_ai_self_v1_settle_owned_chunk(
    'ab090000-0000-4000-8000-000000000005', 'ab090000-0000-4000-8000-000000000007',
    'released', null, null, null)
  $remote$) as r(result public.meet_ai_chunks)$$, '55000', null,
  'the duplicate cannot cancel the winner while admission is pending');
select lives_ok($$select * from dblink('meet_first', $remote$
  select private.meet_ai_self_v1_mark_owned_dispatch(
    'ab090000-0000-4000-8000-000000000005', 'ab090000-0000-4000-8000-000000000002',
    1, 'ab090000-0000-4000-8000-000000000008')
  $remote$) as r(result public.meet_ai_chunks)$$, 'the winning connection still dispatches');
select throws_ok($$select * from dblink('meet_second', $remote$
  select private.meet_ai_self_v1_mark_owned_dispatch(
    'ab090000-0000-4000-8000-000000000005', 'ab090000-0000-4000-8000-000000000002',
    1, 'ab090000-0000-4000-8000-000000000009')
  $remote$) as r(result public.meet_ai_chunks)$$, '55000', null,
  'the second connection cannot dispatch the claimed chunk');
select lives_ok($$select * from dblink('meet_first', $remote$
  select private.meet_ai_self_v1_settle_owned_chunk(
    'ab090000-0000-4000-8000-000000000005', 'ab090000-0000-4000-8000-000000000008',
    'discarded', null, null, 0)
  $remote$) as r(result public.meet_ai_chunks)$$, 'the dispatch winner settles its reservation');

select dblink_disconnect('meet_first');
select dblink_disconnect('meet_second');
select * from finish();
rollback;
