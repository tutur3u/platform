begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(11);

-- The migration runs a one-time cleanup of stale active Live sessions and then
-- drops the function. This suite runs the same function text from pg_temp
-- (the copy below is byte-identical to the migration's definition apart from
-- the schema name) against fixtures: a stale session whose hold is still
-- reserved settles, a direct-token one through the floor and a relayed one at
-- its reported usage; a stale session whose hold is gone closes with no
-- charge; a live session is untouched; the limit holds and a rerun is a no-op.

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
create function pg_temp.balance_id(p_suffix text) returns uuid language sql as $$
  select id from public.workspace_ai_credit_balances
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
create function pg_temp.credits_for_output_audio(p_tokens numeric)
returns numeric language sql as $$
  select greatest(1, (p_tokens * 12.00 / 1000000 / 0.0001)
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
-- Starts a Live session for a fixture workspace and ages it. A marked session
-- is a direct-token session: the server recorded the token issue at its start.
create function pg_temp.start_session(
  p_suffix text,
  p_age interval,
  p_expires_in interval default interval '5 minutes',
  p_marked boolean default true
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
  set created_at = now() - p_age, expires_at = now() + p_expires_in,
      token_issued_at = case when p_marked then now() - p_age end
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

create function pg_temp.close_stale_ai_live_sessions(p_limit INTEGER DEFAULT 1000)
RETURNS TABLE (
  settled INTEGER,
  closed_without_charge INTEGER
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_session RECORD;
  v_settled INTEGER := 0;
  v_closed INTEGER := 0;
  v_result RECORD;
BEGIN
  FOR v_session IN
    SELECT
      session.id,
      session.user_id,
      session.last_sequence,
      session.input_text_tokens,
      session.input_audio_tokens,
      session.input_image_tokens,
      session.input_video_tokens,
      session.output_text_tokens,
      session.output_audio_tokens,
      session.thinking_tokens,
      session.search_queries,
      reservation.status AS reservation_status
    FROM private.ai_live_sessions AS session
    JOIN private.ai_credit_reservations AS reservation
      ON reservation.id = session.reservation_id
    WHERE session.status = 'active'
      AND session.expires_at < now()
    ORDER BY session.expires_at, session.id
    LIMIT greatest(coalesce(p_limit, 0), 0)
  LOOP
    IF v_session.reservation_status = 'reserved' THEN
      SELECT * INTO v_result FROM private.settle_ai_live_session(
        v_session.id,
        v_session.user_id,
        v_session.last_sequence + 1,
        jsonb_build_object(
          'inputTextTokens', v_session.input_text_tokens,
          'inputAudioTokens', v_session.input_audio_tokens,
          'inputImageTokens', v_session.input_image_tokens,
          'inputVideoTokens', v_session.input_video_tokens,
          'outputTextTokens', v_session.output_text_tokens,
          'outputAudioTokens', v_session.output_audio_tokens,
          'thinkingTokens', v_session.thinking_tokens,
          'searchQueries', v_session.search_queries
        ),
        true
      );
      IF coalesce(v_result.success, false) THEN
        v_settled := v_settled + 1;
      END IF;
    ELSE
      UPDATE private.ai_live_sessions
      SET status = 'expired', closed_at = now(), updated_at = now()
      WHERE id = v_session.id AND status = 'active';
      IF FOUND THEN
        v_closed := v_closed + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN QUERY SELECT v_settled, v_closed;
END;
$$;

-- 1. Stale sessions: direct-token (marked), relayed (unmarked, with and
-- without reported usage), and one whose hold is already gone.
select pg_temp.fixture('01', 5000);
create temporary table s1 as
select pg_temp.start_session('01', interval '10 years 100 seconds', interval '-10 years') as id;
select pg_temp.fixture('02', 5000);
create temporary table s2 as
select pg_temp.start_session('02', interval '10 years 100 seconds', interval '-10 years', false) as id;
select private.settle_ai_live_session(
  (select id from s2), pg_temp.user_id('02'), 0, pg_temp.usage(0, 4000), false);
select pg_temp.fixture('03', 5000);
create temporary table s3 as
select pg_temp.start_session('03', interval '10 years 100 seconds', interval '-10 years', false) as id;
select pg_temp.fixture('04', 5000);
create temporary table s4 as
select pg_temp.start_session('04', interval '10 years 100 seconds', interval '-10 years') as id;
update private.ai_credit_reservations
set status = 'expired', released_at = now()
where id = (pg_temp.reservation_of((select id from s4))).id;
select pg_temp.fixture('05', 5000);
create temporary table s5 as select pg_temp.start_session('05', interval '10 seconds') as id;
create temporary table cleanup_first as
select * from pg_temp.close_stale_ai_live_sessions(1000);
select ok(
  (select settled >= 3 and closed_without_charge >= 1 from cleanup_first),
  'cleanup: the first run settles and closes stale sessions'
);
select ok(
  (select status = 'expired' and closed_at is not null
      and pg_temp.near(billed_credits, pg_temp.floor_credits(100))
    from pg_temp.session_row((select id from s1)))
  and (select status = 'committed' and pg_temp.near(amount, pg_temp.floor_credits(100))
    from pg_temp.reservation_of((select id from s1)))
  and pg_temp.near(pg_temp.used('01'), pg_temp.floor_credits(100))
  and pg_temp.txn_count((select id from s1)) = 1,
  'cleanup: a stale direct-token session settles at the 100 s floor and closes'
);
select ok(
  (select status = 'expired' and closed_at is not null
      and pg_temp.near(billed_credits, pg_temp.credits_for_output_audio(4000))
    from pg_temp.session_row((select id from s2)))
  and pg_temp.near(pg_temp.used('02'), pg_temp.credits_for_output_audio(4000))
  and pg_temp.floor_credits(100) <> pg_temp.credits_for_output_audio(4000)
  and (select not (metadata ->> 'floor_applied')::boolean
    from public.ai_credit_transactions
    where metadata ->> 'live_session_id' = (select id::text from s2)),
  'cleanup: a stale relayed session settles at its reported usage, no floor'
);
select ok(
  (select status = 'expired' and billed_credits = 0
    from pg_temp.session_row((select id from s3)))
  and (select status = 'released' from pg_temp.reservation_of((select id from s3)))
  and pg_temp.used('03') = 0
  and pg_temp.txn_count((select id from s3)) = 0,
  'cleanup: a stale relayed session with no reported usage releases its hold'
);
select ok(
  (select status = 'expired' and closed_at is not null and billed_credits = 0
    from pg_temp.session_row((select id from s4)))
  and (select status = 'expired' from pg_temp.reservation_of((select id from s4)))
  and pg_temp.txn_count((select id from s4)) = 0,
  'cleanup: a stale session without a hold closes with no new charge'
);
select ok(
  (select status = 'active' from pg_temp.session_row((select id from s5)))
  and (select status = 'reserved' from pg_temp.reservation_of((select id from s5))),
  'cleanup: a session that has not expired is untouched'
);
create temporary table cleanup_second as
select * from pg_temp.close_stale_ai_live_sessions(1000);
select ok(
  (select settled = 0 and closed_without_charge = 0 from cleanup_second)
  and pg_temp.txn_count((select id from s1)) = 1
  and pg_temp.near(pg_temp.used('01'), pg_temp.floor_credits(100))
  and pg_temp.near(pg_temp.used('02'), pg_temp.credits_for_output_audio(4000)),
  'cleanup: a second run changes nothing'
);

-- 2. The limit.
select pg_temp.fixture('06', 5000);
create temporary table s6 as
select pg_temp.start_session('06', interval '11 years 100 seconds', interval '-11 years') as id;
select pg_temp.fixture('07', 5000);
create temporary table s7 as
select pg_temp.start_session('07', interval '11 years 100 seconds', interval '-11 years') as id;
select pg_temp.fixture('08', 5000);
create temporary table s8 as
select pg_temp.start_session('08', interval '11 years 100 seconds', interval '-11 years') as id;
create temporary table cleanup_none as
select * from pg_temp.close_stale_ai_live_sessions(0);
select ok(
  (select settled = 0 and closed_without_charge = 0 from cleanup_none)
  and (select count(*) = 3 from private.ai_live_sessions
    where id in (select id from s6 union all select id from s7 union all select id from s8)
      and status = 'active'),
  'cleanup: a zero limit handles nothing'
);
create temporary table cleanup_limited as
select * from pg_temp.close_stale_ai_live_sessions(2);
select ok(
  (select settled + closed_without_charge = 2 from cleanup_limited)
  and (select count(*) = 2 from private.ai_live_sessions
    where id in (select id from s6 union all select id from s7 union all select id from s8)
      and status = 'expired'),
  'cleanup: a limit of 2 handles exactly two stale sessions'
);
create temporary table cleanup_rest as
select * from pg_temp.close_stale_ai_live_sessions(2);
select ok(
  (select count(*) = 3 from private.ai_live_sessions
    where id in (select id from s6 union all select id from s7 union all select id from s8)
      and status = 'expired'
      and pg_temp.near(billed_credits, pg_temp.floor_credits(100))),
  'cleanup: the next run finishes the rest, each billed its 100 s floor'
);

-- 3. The migration leaves no stale active session behind.
select ok(
  not exists (
    select 1 from private.ai_live_sessions
    where status = 'active' and expires_at < now()
      and id not in (select id from s6 union all select id from s7 union all select id from s8
        union all select id from s1 union all select id from s2 union all select id from s3
        union all select id from s4)),
  'cleanup: no other stale active session exists'
);

select * from finish();
rollback;
