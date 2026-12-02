begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.oid_for(n integer) returns uuid language sql immutable as $$
  select ('a9000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
insert into auth.users(id) values (pg_temp.oid_for(1)), (pg_temp.oid_for(2));
insert into public.users(id) values (pg_temp.oid_for(1)), (pg_temp.oid_for(2))
  on conflict do nothing;
insert into public.workspaces(id, name, personal, creator_id)
  values (pg_temp.oid_for(3), 'Reservation ownership', false, pg_temp.oid_for(1));
insert into public.workspace_meetings(id, ws_id, creator_id, name)
  values (pg_temp.oid_for(4), pg_temp.oid_for(3), pg_temp.oid_for(1), 'Reservation ownership');

select ok((select bool_and(p.prosecdef and has_function_privilege('service_role', p.oid, 'execute')
    and not has_function_privilege('anon', p.oid, 'execute')
    and not has_function_privilege('authenticated', p.oid, 'execute')
    and p.proconfig is not null
    and coalesce('search_path=pg_catalog, pg_temp' = any(p.proconfig), false))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname in (
    'meet_ai_self_v1_reserve_owned_chunk', 'meet_ai_self_v1_mark_owned_dispatch',
    'meet_ai_self_v1_settle_owned_chunk', 'meet_ai_self_v1_mark_dispatch',
    'meet_ai_self_v1_settle_chunk', 'meet_ai_self_v1_reconcile_dispatch',
    'meet_ai_self_v1_close_drained')
  having count(*) = 7), 'reservation ownership functions are pinned service-role definers');

select ok(not has_function_privilege('service_role',
    'private.meet_ai_self_v1_mark_dispatch_unchecked(uuid,uuid,integer)', 'execute')
  and not has_function_privilege('service_role',
    'private.meet_ai_self_v1_settle_chunk_unchecked(uuid,text,text,jsonb,numeric)', 'execute')
  and not has_function_privilege('service_role',
    'private.meet_ai_self_v1_release_undispatched(uuid)', 'execute')
  and not has_table_privilege('service_role',
    'private.meet_ai_self_v1_chunk_attempts', 'select'),
  'service role can neither bypass the RPC fences nor read token custody');

set local role service_role;
select set_config('test.ownedsession', (private.meet_ai_self_v1_start_session(
  pg_temp.oid_for(4), pg_temp.oid_for(1), pg_temp.oid_for(3))).id::text, true);
select private.record_meet_ai_self_v1_admission(current_setting('test.ownedsession')::uuid,
  pg_temp.oid_for(2), 1);
select private.meet_ai_self_v1_record_decision(current_setting('test.ownedsession')::uuid,
  pg_temp.oid_for(2), 'allow', 'v1', 1, 'en', encode(sha256('notice'::bytea), 'hex'));
select set_config('test.ownedstream', o.stream_id::text, true)
  from private.meet_ai_self_v1_open_stream(current_setting('test.ownedsession')::uuid,
    pg_temp.oid_for(2), 1, 1) o;
reset role;

create function pg_temp.reserve_owned(chunk integer, seq integer, owner_id integer)
returns boolean language sql as $$
  select r.created from private.meet_ai_self_v1_reserve_owned_chunk(pg_temp.oid_for(chunk),
    current_setting('test.ownedsession')::uuid, current_setting('test.ownedstream')::uuid,
    pg_temp.oid_for(2), seq, seq * 160000::bigint, seq * 10000::bigint,
    seq * 10000::bigint + 5000, sha256(chunk::text::bytea), 1, 5, 1,
    pg_temp.oid_for(owner_id)) r;
$$;

set local role service_role;
select ok(pg_temp.reserve_owned(5, 0, 6), 'the initial upload owns the reservation');
select ok(not pg_temp.reserve_owned(5, 0, 7), 'the duplicate shares the reservation');
select throws_ok($$select private.meet_ai_self_v1_settle_chunk(pg_temp.oid_for(5),
  'released', null, null, null)$$, '55000', null,
  'the old worker cannot release a token-owned chunk');
select throws_ok($$select private.meet_ai_self_v1_mark_dispatch(pg_temp.oid_for(5),
  pg_temp.oid_for(2), 1)$$, '55000', null, 'the old worker cannot dispatch a token-owned chunk');
select throws_ok($$select private.meet_ai_self_v1_settle_owned_chunk(pg_temp.oid_for(5),
  pg_temp.oid_for(7), 'released', null, null, null)$$, '55000', null,
  'the duplicate cannot release the reservation');
select is((select cost_reserved_usd from public.meet_ai_sessions
  where id = current_setting('test.ownedsession')::uuid), 1::numeric,
  'the blocked request leaves the original reservation available for retry');
select set_config('test.attempts_before_dispatch', attempts::text, true)
  from public.meet_ai_chunks where id = pg_temp.oid_for(5);
select lives_ok($$select private.meet_ai_self_v1_mark_owned_dispatch(pg_temp.oid_for(5),
  pg_temp.oid_for(2), 1, pg_temp.oid_for(10))$$, 'an exact retry claims dispatch');
select is((select attempts - current_setting('test.attempts_before_dispatch')::integer
  from public.meet_ai_chunks where id = pg_temp.oid_for(5)),
  1, 'the initial dispatch adds one attempt');
select set_config('test.attempts_before_ack_replay', attempts::text, true)
  from public.meet_ai_chunks where id = pg_temp.oid_for(5);
select lives_ok($$select private.meet_ai_self_v1_mark_owned_dispatch(pg_temp.oid_for(5),
  pg_temp.oid_for(2), 1, pg_temp.oid_for(10))$$,
  'the same settlement token recovers a lost dispatch acknowledgement');
select is((select attempts - current_setting('test.attempts_before_ack_replay')::integer
  from public.meet_ai_chunks where id = pg_temp.oid_for(5)),
  0, 'replaying a dispatch acknowledgement does not claim a second dispatch');
select throws_ok($$select private.meet_ai_self_v1_mark_owned_dispatch(pg_temp.oid_for(5),
  pg_temp.oid_for(2), 1, pg_temp.oid_for(11))$$, '55000', null,
  'a second request cannot take the dispatch claim');
select throws_ok($$select private.meet_ai_self_v1_settle_chunk(pg_temp.oid_for(5),
  'discarded', null, null, 0)$$, '55000', null, 'the old worker cannot settle fenced dispatch');
select throws_ok($$select private.meet_ai_self_v1_settle_owned_chunk(pg_temp.oid_for(5),
  pg_temp.oid_for(6), 'discarded', null, null, 0)$$, '55000', null,
  'the reservation owner cannot settle after another request claims dispatch');
select lives_ok($$select private.meet_ai_self_v1_settle_owned_chunk(pg_temp.oid_for(5),
  pg_temp.oid_for(10), 'completed', 'fixture transcript', '{}'::jsonb, 0.5)$$,
  'the dispatch owner settles once');
select lives_ok($$select private.meet_ai_self_v1_settle_owned_chunk(pg_temp.oid_for(5),
  pg_temp.oid_for(10), 'completed', 'fixture transcript', '{}'::jsonb, 0.5)$$,
  'repeating owned settlement does not charge again');
select is((select cost_settled_usd from public.meet_ai_sessions
  where id = current_setting('test.ownedsession')::uuid), 0.5::numeric,
  'one charge survives the settlement retry');

select ok(pg_temp.reserve_owned(8, 1, 9), 'a separate chunk gets its own owner');
select lives_ok($$select private.meet_ai_self_v1_settle_owned_chunk(pg_temp.oid_for(8),
  pg_temp.oid_for(9), 'released', null, null, null)$$,
  'the creating request releases its own undispatched failure');

select throws_ok($$select private.meet_ai_self_v1_reserve_owned_chunk(pg_temp.oid_for(8),
  current_setting('test.ownedsession')::uuid, current_setting('test.ownedstream')::uuid,
  pg_temp.oid_for(2), 1, 160000, 10000, 15000, sha256('different'::bytea),
  1, 5, 1, pg_temp.oid_for(15))$$, '23505', null,
  'a different payload cannot take over a released upload');
select set_config('meet_ai.self_v1_rearm', pg_temp.oid_for(8)::text, true);
select throws_ok($$update public.meet_ai_chunks set status = 'processing', reservation_state = 'reserved'
  where id = pg_temp.oid_for(8)$$, '55000', null,
  'the service role cannot rearm through a direct chunk write');
select set_config('meet_ai.self_v1_rearm', '', true);
select ok(pg_temp.reserve_owned(8, 1, 15), 'the exact released upload obtains a fresh release token');
select ok(not pg_temp.reserve_owned(8, 1, 16), 'a duplicate rearm adds no second reservation');
select throws_ok($$select private.meet_ai_self_v1_settle_owned_chunk(pg_temp.oid_for(8),
  pg_temp.oid_for(9), 'released', null, null, null)$$, '55000', null,
  'the previous owner token cannot release the rearmed reservation');
select is((select cost_reserved_usd from public.meet_ai_sessions
  where id = current_setting('test.ownedsession')::uuid), 1::numeric,
  'rearming restored the original reservation once');
reset role;
select is((select chunk_count from private.meet_ai_session_participants
  where session_id = current_setting('test.ownedsession')::uuid and account_id = pg_temp.oid_for(2)),
  2, 'rearming did not charge the uploader another chunk');
set local role service_role;
select lives_ok($$select private.meet_ai_self_v1_mark_owned_dispatch(pg_temp.oid_for(8),
  pg_temp.oid_for(2), 1, pg_temp.oid_for(17))$$, 'the rearmed chunk dispatches');
select is((private.meet_ai_self_v1_reconcile_dispatch(pg_temp.oid_for(8), pg_temp.oid_for(2))).status,
  'processing', 'the reconciliation authority leaves a live dispatch alone');
reset role;
update private.meet_ai_self_v1_chunk_attempts set dispatch_expires_at = clock_timestamp() - interval '1 second'
  where chunk_id = pg_temp.oid_for(8);
set local role service_role;
select throws_ok($$select private.meet_ai_self_v1_settle_owned_chunk(
  pg_temp.oid_for(8), pg_temp.oid_for(17), 'completed', 'late fixture',
  '{}'::jsonb, 0.5)$$, '55M01', null,
  'the expired token cannot settle measured cost before reconciliation');
select throws_ok($$select private.meet_ai_self_v1_settle_owned_chunk(
  pg_temp.oid_for(8), pg_temp.oid_for(17), 'unknown', null, null, null)$$, '55M01', null,
  'the expired token cannot claim unknown cost before reconciliation');
select is((select reservation_state from public.meet_ai_chunks where id = pg_temp.oid_for(8)),
  'reserved', 'the refusal leaves cost reclamation to the expiry authority');
select throws_ok($$select private.meet_ai_self_v1_reconcile_dispatch(pg_temp.oid_for(8),
  pg_temp.oid_for(1))$$, 'P0002', null, 'reconciliation requires the recording account');
select is((private.meet_ai_self_v1_reconcile_dispatch(pg_temp.oid_for(8), pg_temp.oid_for(2))).reservation_state,
  'unknown', 'an expired dispatch is reclaimed as uncertain cost');
select is((private.meet_ai_self_v1_reconcile_dispatch(pg_temp.oid_for(8), pg_temp.oid_for(2))).reservation_state,
  'unknown', 'reconciliation can replay without settling twice');
select throws_ok($$select private.meet_ai_self_v1_mark_owned_dispatch(pg_temp.oid_for(8),
  pg_temp.oid_for(2), 1, pg_temp.oid_for(17))$$, '55000', null,
  'the dispatch token cannot re-open an expired provider claim');
select is((select cost_unknown_usd from public.meet_ai_sessions
  where id = current_setting('test.ownedsession')::uuid), 1::numeric,
  'one expired claim moves its cost into the unknown bucket once');
select is((select cost_reserved_usd from public.meet_ai_sessions
  where id = current_setting('test.ownedsession')::uuid), 0::numeric,
  'no dispatch reservation is stranded after reconciliation');

select private.meet_ai_self_v1_reserve_chunk(pg_temp.oid_for(12),
  current_setting('test.ownedsession')::uuid, current_setting('test.ownedstream')::uuid,
  pg_temp.oid_for(2), 2, 320000, 20000, 25000, sha256('legacy'::bytea), 1, 5, 1);
select lives_ok($$select private.meet_ai_self_v1_mark_dispatch(pg_temp.oid_for(12),
  pg_temp.oid_for(2), 1)$$, 'the old worker still dispatches its own chunk');
select lives_ok($$select private.meet_ai_self_v1_settle_chunk(pg_temp.oid_for(12),
  'discarded', null, null, 0)$$, 'the old worker still settles its own chunk');
select ok(pg_temp.reserve_owned(13, 3, 14), 'a fenced chunk awaits dispatch at stop');
select private.meet_ai_self_v1_stop_session(current_setting('test.ownedsession')::uuid,
  pg_temp.oid_for(1), true);
select is((select reservation_state from public.meet_ai_chunks where id = pg_temp.oid_for(13)),
  'released', 'a host hard stop still frees a fenced undispatched reservation');
reset role;

select * from finish();
rollback;
