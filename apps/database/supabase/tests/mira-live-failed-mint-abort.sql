begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(14);

insert into private.workspace_subscription_products (id, tier, pricing_model, name)
values ('4e000000-0000-4000-8000-000000009998', 'PRO', 'seat_based',
  'Never settled test plan');

create function pg_temp.fixture(p_suffix text, p_included numeric)
returns void language plpgsql as $$
declare
  v_user uuid := ('4e000000-0000-4000-8000-00000000' || p_suffix || '01')::uuid;
  v_ws uuid := ('4e000000-0000-4000-8000-00000000' || p_suffix || '10')::uuid;
begin
  insert into public.users (id, display_name)
  values (v_user, 'Never settled ' || p_suffix) on conflict (id) do nothing;
  insert into public.workspaces (id, name, creator_id, personal)
  values (v_ws, 'Never settled ' || p_suffix, v_user, false)
  on conflict (id) do nothing;
  insert into public.workspace_subscriptions (
    ws_id, polar_subscription_id, product_id, seat_count, status
  ) values (
    v_ws, 'never-settled-plan-' || p_suffix,
    '4e000000-0000-4000-8000-000000009998', 1, 'active'
  );
  insert into public.workspace_ai_credit_balances (
    ws_id, user_id, period_start, period_end, total_allocated, total_used,
    bonus_credits
  ) values (
    v_ws, null, date_trunc('month', now()),
    date_trunc('month', now()) + interval '1 month', p_included, 0, 0
  );
end;
$$;
create function pg_temp.user_id(p_suffix text) returns uuid language sql as $$
  select ('4e000000-0000-4000-8000-00000000' || p_suffix || '01')::uuid;
$$;
create function pg_temp.ws_id(p_suffix text) returns uuid language sql as $$
  select ('4e000000-0000-4000-8000-00000000' || p_suffix || '10')::uuid;
$$;
create function pg_temp.used(p_suffix text) returns numeric language sql as $$
  select total_used from public.workspace_ai_credit_balances
  where ws_id = pg_temp.ws_id(p_suffix) and user_id is null;
$$;
-- Credits the floor charges for p_seconds of audio at 32 tokens per second.
create function pg_temp.floor_credits(p_seconds numeric, p_tokens_per_second numeric default 32)
returns numeric language sql as $$
  select greatest(1, (p_seconds * p_tokens_per_second * 3.00 / 1000000 / 0.0001)
    * (select coalesce(markup_multiplier, 1)
       from public.ai_credit_plan_allocations
       where tier = 'PRO' and is_active limit 1));
$$;
create function pg_temp.usage(
  p_input_audio bigint default 0,
  p_output_audio bigint default 0,
  p_input_text bigint default 0
) returns jsonb language sql as $$
  select jsonb_build_object(
    'inputTextTokens', p_input_text, 'inputAudioTokens', p_input_audio,
    'inputImageTokens', 0, 'inputVideoTokens', 0, 'outputTextTokens', 0,
    'outputAudioTokens', p_output_audio, 'thinkingTokens', 0, 'searchQueries', 0
  );
$$;
-- Starts a Live session for a fixture workspace and ages it.
create function pg_temp.start_session(
  p_suffix text,
  p_age interval,
  p_expires_in interval default interval '5 minutes'
) returns uuid language plpgsql as $$
declare
  v_started record;
begin
  select * into v_started from private.begin_ai_live_session(
    pg_temp.user_id(p_suffix), pg_temp.ws_id(p_suffix), pg_temp.ws_id(p_suffix),
    'gemini-3.1-flash-live-preview', now() + p_expires_in);
  if not v_started.success then
    raise exception 'begin failed: %', v_started.error_code;
  end if;
  update private.ai_live_sessions
  set created_at = now() - p_age, expires_at = now() + p_expires_in
  where id = v_started.live_session_id;
  return v_started.live_session_id;
end;
$$;
create function pg_temp.session_row(p_session uuid)
returns private.ai_live_sessions language sql as $$
  select * from private.ai_live_sessions where id = p_session;
$$;
create function pg_temp.reservation_of(p_session uuid)
returns private.ai_credit_reservations language sql as $$
  select reservation.* from private.ai_credit_reservations as reservation
  join private.ai_live_sessions as session on session.reservation_id = reservation.id
  where session.id = p_session;
$$;
create function pg_temp.txn_count(p_session uuid) returns bigint language sql as $$
  select count(*) from public.ai_credit_transactions
  where metadata ->> 'live_session_id' = p_session::text;
$$;
create function pg_temp.near(p_a numeric, p_b numeric) returns boolean language sql as $$
  select abs(p_a - p_b) < 0.001;
$$;

-- The server abort after a failed mint releases the hold only while the
-- server has no record of a token for the session. A client close never
-- takes this path.
select pg_temp.fixture('27', 5000);
create temporary table s27 as select pg_temp.start_session('27', interval '20 seconds') as id;
create temporary table s27_abort as
select * from private.abort_ai_live_session((select id from s27), pg_temp.user_id('27'));
select ok(
  (select success and closed and billed_credits = 0 and error_code is null from s27_abort),
  'abort without a token: succeeds and closes at zero credits'
);
select ok(
  (select status = 'released' from pg_temp.reservation_of((select id from s27)))
  and pg_temp.used('27') = 0
  and pg_temp.txn_count((select id from s27)) = 0,
  'abort without a token: the whole hold is refunded and no charge is written'
);
select ok(
  (select status = 'closed' and closed_at is not null and billed_credits = 0
    from pg_temp.session_row((select id from s27))),
  'abort without a token: the session is closed'
);
create temporary table s27_again as
select * from private.abort_ai_live_session((select id from s27), pg_temp.user_id('27'));
select ok(
  (select not success and error_code = 'RESERVATION_NOT_ACTIVE' from s27_again)
  and pg_temp.used('27') = 0,
  'abort without a token: a second abort is refused and changes nothing'
);

select pg_temp.fixture('28', 5000);
create temporary table s28 as select pg_temp.start_session('28', interval '40 seconds') as id;
create temporary table s28_wrong_user_mark as
select private.mark_ai_live_token_issued((select id from s28), pg_temp.user_id('27')) as marked;
select ok(
  not (select marked from s28_wrong_user_mark)
  and (select token_issued_at is null from pg_temp.session_row((select id from s28))),
  'token record: another user cannot mark the session'
);
create temporary table s28_mark as
select private.mark_ai_live_token_issued((select id from s28), pg_temp.user_id('28')) as marked;
select ok(
  (select marked from s28_mark)
  and (select token_issued_at is not null from pg_temp.session_row((select id from s28))),
  'token record: the server records that a token was issued'
);
create temporary table s28_abort as
select * from private.abort_ai_live_session((select id from s28), pg_temp.user_id('28'));
select ok(
  (select not success and not closed and error_code = 'TOKEN_ISSUED' from s28_abort),
  'abort after a token was issued: refused as TOKEN_ISSUED'
);
select ok(
  (select status = 'active' from pg_temp.session_row((select id from s28)))
  and (select status = 'reserved' from pg_temp.reservation_of((select id from s28)))
  and pg_temp.used('28') = 2000,
  'abort after a token was issued: the session stays active and the hold stays held'
);
update private.ai_live_sessions
set token_issued_at = now() - interval '40 seconds'
where id = (select id from s28);
create temporary table s28_close as
select * from private.settle_ai_live_session(
  (select id from s28), pg_temp.user_id('28'), 0, pg_temp.usage(), true);
select ok(
  (select pg_temp.near(billed_credits, pg_temp.floor_credits(40)) from s28_close),
  'abort after a token was issued: the later zero close pays the 40 s floor'
);
create temporary table s28_mark_closed as
select private.mark_ai_live_token_issued((select id from s28), pg_temp.user_id('28')) as marked;
select ok(
  not (select marked from s28_mark_closed),
  'token record: a closed session cannot be marked'
);

select pg_temp.fixture('29', 5000);
create temporary table s29 as select pg_temp.start_session('29', interval '50 seconds') as id;
create temporary table s29_wrong_abort as
select * from private.abort_ai_live_session((select id from s29), pg_temp.user_id('27'));
select ok(
  (select not success and error_code = 'LIVE_SESSION_NOT_FOUND' from s29_wrong_abort)
  and (select status = 'active' from pg_temp.session_row((select id from s29))),
  'abort: another user cannot abort the session'
);
create temporary table s29_close as
select * from private.settle_ai_live_session(
  (select id from s29), pg_temp.user_id('29'), 0, pg_temp.usage(), true);
select ok(
  (select success and closed and billed_credits = 0 from s29_close)
  and (select status = 'released' from pg_temp.reservation_of((select id from s29)))
  and pg_temp.used('29') = 0,
  'client close: a zero-usage close on a session with no token mark bills its reported usage, no floor'
);

select ok(
  has_function_privilege('service_role',
    'private.abort_ai_live_session(uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated',
    'private.abort_ai_live_session(uuid,uuid)', 'execute')
  and not has_function_privilege('anon',
    'private.abort_ai_live_session(uuid,uuid)', 'execute')
  and has_function_privilege('service_role',
    'private.mark_ai_live_token_issued(uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated',
    'private.mark_ai_live_token_issued(uuid,uuid)', 'execute')
  and not has_function_privilege('anon',
    'private.mark_ai_live_token_issued(uuid,uuid)', 'execute'),
  'abort and mark: only service_role can execute them'
);
select ok(
  (select count(*) = 2 and bool_and(prosecdef)
      and bool_and(proconfig = array['search_path=pg_catalog, pg_temp'])
    from pg_proc
    where oid in (
      to_regprocedure('private.abort_ai_live_session(uuid,uuid)'),
      to_regprocedure('private.mark_ai_live_token_issued(uuid,uuid)'))),
  'abort and mark: SECURITY DEFINER with the pg_catalog, pg_temp search path'
);

select * from finish();
rollback;
