begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(55);

-- Every close of a direct-token Live session (token_issued_at set) bills
-- greatest(reported cost, server floor), capped at the reservation. The floor
-- is max(30, seconds from token issue to close or expiry) x
-- audio_input_tokens_per_second x input_audio_per_million / 1e6 USD at the
-- credit rate and plan markup. A session without the mark is relayed by the
-- server and bills the usage reported to it, with no floor.

-- Price table contract: per-model rate, no default, positive.
select ok(
  (select count(*) from private.ai_live_model_prices
    where model_id like 'gemini%') > 0
  and not exists (
    select 1 from private.ai_live_model_prices
    where model_id like 'gemini%' and audio_input_tokens_per_second <> 32),
  'schema: every Gemini price row is backfilled at 32 audio tokens per second'
);
select ok(
  not exists (
    select 1 from private.ai_live_model_prices
    where model_id not like 'gemini%' and audio_input_tokens_per_second <> 100),
  'schema: any non-Gemini price row is backfilled at the conservative 100'
);
select is(
  (select is_nullable from information_schema.columns
    where table_schema = 'private' and table_name = 'ai_live_model_prices'
      and column_name = 'audio_input_tokens_per_second'),
  'NO',
  'schema: the per-second audio rate is NOT NULL'
);
select ok(
  (select column_default is null from information_schema.columns
    where table_schema = 'private' and table_name = 'ai_live_model_prices'
      and column_name = 'audio_input_tokens_per_second'),
  'schema: the per-second audio rate has no default'
);
select throws_ok(
  $$insert into private.ai_live_model_prices (
      model_id, input_text_per_million, input_audio_per_million,
      input_image_video_per_million, output_text_per_million,
      output_audio_per_million, search_per_query, source_url, effective_at)
    values ('never-settled-no-rate', 1, 1, 1, 1, 1, 0,
      'https://example.invalid/never-settled', now())$$,
  '23502',
  null,
  'schema: a price row without the per-second audio rate is refused'
);
select throws_ok(
  $$insert into private.ai_live_model_prices (
      model_id, input_text_per_million, input_audio_per_million,
      input_image_video_per_million, output_text_per_million,
      output_audio_per_million, search_per_query, source_url, effective_at,
      audio_input_tokens_per_second)
    values ('never-settled-zero-rate', 1, 1, 1, 1, 1, 0,
      'https://example.invalid/never-settled', now(), 0)$$,
  '23514',
  null,
  'schema: a zero per-second audio rate is refused'
);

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

-- 1. A session that never reports usage and expires bills the elapsed
-- audio-input time, not zero.
select pg_temp.fixture('01', 5000);
create temporary table s1 as
select pg_temp.start_session('01', interval '120 seconds', interval '-60 seconds') as id;
select private.expire_ai_live_sessions(pg_temp.balance_id('01'));
select ok(
  (select status = 'expired' and closed_at is not null
    from pg_temp.session_row((select id from s1))),
  'silent expiry: the session is closed as expired'
);
select ok(
  pg_temp.near(
    (select billed_credits from pg_temp.session_row((select id from s1))),
    pg_temp.floor_credits(60)),
  'silent expiry: bills 60 s (mint to expiry) of audio input, not zero'
);
select ok(
  (select status = 'committed' and pg_temp.near(amount, pg_temp.floor_credits(60))
    from pg_temp.reservation_of((select id from s1))),
  'silent expiry: the reservation is committed at the floor, not released'
);
select ok(
  pg_temp.near(pg_temp.used('01'), pg_temp.floor_credits(60)),
  'silent expiry: only the unused part of the hold is refunded'
);
select ok(
  pg_temp.txn_count((select id from s1)) = 1
  and (select (metadata ->> 'floor_applied')::boolean
        and (metadata ->> 'floor_seconds')::numeric = 60
      from public.ai_credit_transactions
      where metadata ->> 'live_session_id' = (select id::text from s1)),
  'silent expiry: one ledger entry records the floor and its seconds'
);
select private.expire_ai_live_sessions(pg_temp.balance_id('01'));
select ok(
  pg_temp.txn_count((select id from s1)) = 1
  and pg_temp.near(pg_temp.used('01'), pg_temp.floor_credits(60)),
  'silent expiry: a second sweep changes nothing'
);

-- 2. A close with zero usage bills the elapsed time.
select pg_temp.fixture('02', 5000);
create temporary table s2 as select pg_temp.start_session('02', interval '100 seconds') as id;
create temporary table s2_close as
select * from private.settle_ai_live_session(
  (select id from s2), pg_temp.user_id('02'), 0, pg_temp.usage(), true);
select ok(
  (select success and closed from s2_close),
  'zero close: the close is accepted'
);
select ok(
  (select pg_temp.near(billed_credits, pg_temp.floor_credits(100)) from s2_close),
  'zero close: bills the elapsed 100 s of audio input'
);
select ok(
  (select status = 'committed' and pg_temp.near(amount, pg_temp.floor_credits(100))
    from pg_temp.reservation_of((select id from s2)))
  and pg_temp.near(pg_temp.used('02'), pg_temp.floor_credits(100)),
  'zero close: the reservation commits the floor and refunds the rest'
);

-- 2b. The floor never drops below 30 seconds.
select pg_temp.fixture('03', 5000);
create temporary table s3 as select pg_temp.start_session('03', interval '5 seconds') as id;
create temporary table s3_close as
select * from private.settle_ai_live_session(
  (select id from s3), pg_temp.user_id('03'), 0, pg_temp.usage(), true);
select ok(
  (select pg_temp.near(billed_credits, pg_temp.floor_credits(30)) from s3_close),
  'minimum: a 5 s session still bills 30 s of audio input'
);

-- 3. An under-report is raised to the floor.
select pg_temp.fixture('04', 5000);
create temporary table s4 as select pg_temp.start_session('04', interval '200 seconds') as id;
create temporary table s4_close as
select * from private.settle_ai_live_session(
  (select id from s4), pg_temp.user_id('04'), 0, pg_temp.usage(100), true);
select ok(
  (select pg_temp.near(billed_credits, pg_temp.floor_credits(200)) from s4_close),
  'under-report: 100 reported audio tokens over 200 s bill the 200 s floor'
);
select ok(
  (select (metadata ->> 'floor_applied')::boolean
      and pg_temp.near((metadata ->> 'reported_cost_usd')::numeric, 0.0003)
    from public.ai_credit_transactions
    where metadata ->> 'live_session_id' = (select id::text from s4)),
  'under-report: the ledger keeps the reported cost beside the floor'
);

-- 4. Honest usage above the floor is billed unchanged.
select pg_temp.fixture('05', 5000);
create temporary table s5 as select pg_temp.start_session('05', interval '60 seconds') as id;
create temporary table s5_close as
select * from private.settle_ai_live_session(
  (select id from s5), pg_temp.user_id('05'), 0, pg_temp.usage(0, 4000), true);
select ok(
  (select pg_temp.near(billed_credits, pg_temp.credits_for_output_audio(4000)) from s5_close)
  and pg_temp.credits_for_output_audio(4000) > pg_temp.floor_credits(60),
  'honest close: usage above the floor is billed as reported'
);
select ok(
  (select not (metadata ->> 'floor_applied')::boolean
    from public.ai_credit_transactions
    where metadata ->> 'live_session_id' = (select id::text from s5)),
  'honest close: the ledger records that no floor applied'
);

-- 5. A crash after a partial report bills the reported usage when it exceeds
-- the floor, and the floor when it does not.
select pg_temp.fixture('06', 5000);
create temporary table s6 as
select pg_temp.start_session('06', interval '150 seconds', interval '-60 seconds') as id;
select private.settle_ai_live_session(
  (select id from s6), pg_temp.user_id('06'), 0, pg_temp.usage(0, 4000), false);
select private.expire_ai_live_sessions(pg_temp.balance_id('06'));
select ok(
  pg_temp.near(
    (select billed_credits from pg_temp.session_row((select id from s6))),
    pg_temp.credits_for_output_audio(4000))
  and pg_temp.credits_for_output_audio(4000) > pg_temp.floor_credits(90),
  'crash after a large report: bills the reported usage, no extra elapsed charge'
);
select pg_temp.fixture('07', 5000);
create temporary table s7 as
select pg_temp.start_session('07', interval '150 seconds', interval '-60 seconds') as id;
select private.settle_ai_live_session(
  (select id from s7), pg_temp.user_id('07'), 0, pg_temp.usage(100), false);
select private.expire_ai_live_sessions(pg_temp.balance_id('07'));
select ok(
  pg_temp.near(
    (select billed_credits from pg_temp.session_row((select id from s7))),
    pg_temp.floor_credits(90)),
  'crash after a small report: bills the 90 s floor to expiry'
);

-- 6. The reservation-TTL release settles a live hold through the floor.
select pg_temp.fixture('08', 5000);
create temporary table s8 as
select pg_temp.start_session('08', interval '200 seconds', interval '10 minutes') as id;
update private.ai_credit_reservations
set expires_at = now() - interval '1 minute'
where id = (pg_temp.reservation_of((select id from s8))).id;
select public._release_expired_ai_credit_reservations(pg_temp.balance_id('08'));
select ok(
  (select status = 'committed' and pg_temp.near(amount, pg_temp.floor_credits(200))
    from pg_temp.reservation_of((select id from s8))),
  'TTL release: the live reservation commits the floor instead of expiring'
);
select ok(
  pg_temp.near(
    (select billed_credits from pg_temp.session_row((select id from s8))),
    pg_temp.floor_credits(200))
  and (select status = 'closed' from pg_temp.session_row((select id from s8))),
  'TTL release: the session closes billed for the elapsed 200 s'
);
select ok(
  pg_temp.near(pg_temp.used('08'), pg_temp.floor_credits(200))
  and pg_temp.txn_count((select id from s8)) = 1,
  'TTL release: only the unused part of the hold is refunded'
);
select public._release_expired_ai_credit_reservations(pg_temp.balance_id('08'));
select ok(
  pg_temp.txn_count((select id from s8)) = 1
  and pg_temp.near(pg_temp.used('08'), pg_temp.floor_credits(200)),
  'TTL release: a second release changes nothing'
);

-- 7. The charge never exceeds the reservation.
select pg_temp.fixture('09', 600);
create temporary table s9 as select pg_temp.start_session('09', interval '1 hour', interval '1 hour') as id;
create temporary table s9_close as
select * from private.settle_ai_live_session(
  (select id from s9), pg_temp.user_id('09'), 0, pg_temp.usage(), true);
select ok(
  (select billed_credits = 600 and closed from s9_close)
  and pg_temp.floor_credits(3600) > 600,
  'cap: a close is capped at the 600 credit reservation'
);
select ok(
  (select status = 'committed' and amount = 600
    from pg_temp.reservation_of((select id from s9)))
  and pg_temp.used('09') = 600,
  'cap: the whole reservation is charged and nothing is over-drawn'
);
select pg_temp.fixture('10', 600);
create temporary table s10 as
select pg_temp.start_session('10', interval '1 hour', interval '-1 minute') as id;
select private.expire_ai_live_sessions(pg_temp.balance_id('10'));
select ok(
  (select billed_credits = 600 and status = 'expired'
    from pg_temp.session_row((select id from s10)))
  and pg_temp.used('10') = 600,
  'cap: an expiry is capped at the reservation too'
);
select pg_temp.fixture('11', 600);
create temporary table s11 as
select pg_temp.start_session('11', interval '1 hour', interval '10 minutes') as id;
update private.ai_credit_reservations
set expires_at = now() - interval '1 minute'
where id = (pg_temp.reservation_of((select id from s11))).id;
select public._release_expired_ai_credit_reservations(pg_temp.balance_id('11'));
select ok(
  (select status = 'committed' and amount = 600
    from pg_temp.reservation_of((select id from s11)))
  and pg_temp.used('11') = 600,
  'cap: a TTL release is capped at the reservation too'
);

-- 8. A double settle is a no-op.
create temporary table s2_again as
select * from private.settle_ai_live_session(
  (select id from s2), pg_temp.user_id('02'), 1, pg_temp.usage(0, 9000), true);
select ok(
  (select not success and not closed and error_code = 'RESERVATION_NOT_ACTIVE'
    from s2_again),
  'double close: refused as RESERVATION_NOT_ACTIVE'
);
select ok(
  pg_temp.txn_count((select id from s2)) = 1
  and pg_temp.near(pg_temp.used('02'), pg_temp.floor_credits(100))
  and pg_temp.near(
    (select billed_credits from pg_temp.session_row((select id from s2))),
    pg_temp.floor_credits(100)),
  'double close: no extra charge, ledger entry or refund'
);

-- 9. A report after a close accepts no usage and tells the caller to stop; a
-- second close stays refused.
create temporary table s2_late as
select * from private.settle_ai_live_session(
  (select id from s2), pg_temp.user_id('02'), 7, pg_temp.usage(0, 9000), false);
select ok(
  (select success and closed and error_code is null
      and pg_temp.near(billed_credits, pg_temp.floor_credits(100))
    from s2_late),
  'late usage: a report on a closed session answers closed with no error'
);
select ok(
  (select output_audio_tokens = 0 and last_sequence = 0
    from pg_temp.session_row((select id from s2)))
  and pg_temp.txn_count((select id from s2)) = 1
  and pg_temp.near(pg_temp.used('02'), pg_temp.floor_credits(100)),
  'late usage: the late report adds no usage, charge or ledger entry'
);
create temporary table s1_late as
select * from private.settle_ai_live_session(
  (select id from s1), pg_temp.user_id('01'), 9, pg_temp.usage(0, 9000), false);
select ok(
  (select success and closed and error_code is null from s1_late)
  and (select output_audio_tokens = 0
    from pg_temp.session_row((select id from s1)))
  and pg_temp.near(
    (select billed_credits from pg_temp.session_row((select id from s1))),
    pg_temp.floor_credits(60)),
  'late usage: a report on an expired session answers closed, charge unchanged'
);
create temporary table s1_late_close as
select * from private.settle_ai_live_session(
  (select id from s1), pg_temp.user_id('01'), 10, pg_temp.usage(0, 9000), true);
select ok(
  (select not success and not closed and error_code = 'RESERVATION_NOT_ACTIVE'
    from s1_late_close)
  and pg_temp.txn_count((select id from s1)) = 1
  and pg_temp.near(pg_temp.used('01'), pg_temp.floor_credits(60)),
  'late close: refused on an expired session, no extra charge'
);

-- 10. A normal, non-close settle is unchanged: it bills reported usage only.
select pg_temp.fixture('12', 5000);
create temporary table s12 as select pg_temp.start_session('12', interval '1 second') as id;
create temporary table s12_usage as
select * from private.settle_ai_live_session(
  (select id from s12), pg_temp.user_id('12'), 0, pg_temp.usage(0, 0, 1000), false);
select ok(
  (select success and not closed and provider_cost_usd = 0.00075
      and pg_temp.near(billed_credits, greatest(1, 7.5 * (
        select coalesce(markup_multiplier, 1) from public.ai_credit_plan_allocations
        where tier = 'PRO' and is_active limit 1)))
    from s12_usage)
  and pg_temp.floor_credits(30) > (select billed_credits from s12_usage),
  'normal settle: a non-close report bills reported usage with no floor'
);
select ok(
  (select replay.success and not replay.closed
      and replay.billed_credits = (select billed_credits from s12_usage)
    from private.settle_ai_live_session(
      (select id from s12), pg_temp.user_id('12'), 0,
      pg_temp.usage(0, 0, 1000), false) as replay),
  'normal settle: replaying an accepted sequence stays idempotent'
);
select ok(
  (select regression.error_code = 'USAGE_REGRESSION'
    from private.settle_ai_live_session(
      (select id from s12), pg_temp.user_id('12'), 1,
      pg_temp.usage(0, 0, 999), false) as regression),
  'normal settle: regressing cumulative usage is still rejected'
);
select ok(
  (select status = 'reserved' from pg_temp.reservation_of((select id from s12)))
  and pg_temp.txn_count((select id from s12)) = 0,
  'normal settle: a non-close report writes no ledger entry'
);

-- 11. The floor uses the per-model rate.
select pg_temp.fixture('13', 5000);
insert into private.ai_live_model_prices (
  id, model_id, input_text_per_million, input_audio_per_million,
  input_image_video_per_million, output_text_per_million,
  output_audio_per_million, search_per_query, source_url, effective_at,
  audio_input_tokens_per_second
) values
  ('4e000000-0000-4000-8000-0000000000a1', 'never-settled-32', 0.75, 3.00, 1, 4.5, 12, 0,
    'https://example.invalid/never-settled', now() - interval '1 day', 32),
  ('4e000000-0000-4000-8000-0000000000a2', 'never-settled-64', 0.75, 3.00, 1, 4.5, 12, 0,
    'https://example.invalid/never-settled', now() - interval '1 day', 64);
create function pg_temp.model_session(p_model text, p_pricing uuid)
returns uuid language plpgsql as $$
declare
  v_res record;
  v_session uuid;
begin
  select * into v_res from private.reserve_live_ai_credits(
    pg_temp.ws_id('13'), pg_temp.user_id('13'), 2000, 500,
    'google/' || p_model, 'voice_live', '{}'::jsonb, 600);
  insert into private.ai_live_sessions (
    user_id, access_ws_id, billing_ws_id, model_id, pricing_id,
    reservation_id, reserved_credits, created_at, token_issued_at, expires_at
  ) values (
    pg_temp.user_id('13'), pg_temp.ws_id('13'), pg_temp.ws_id('13'), p_model,
    p_pricing, v_res.reservation_id, v_res.reserved_credits,
    now() - interval '100 seconds', now() - interval '100 seconds',
    now() + interval '5 minutes'
  ) returning id into v_session;
  return v_session;
end;
$$;
create temporary table s13a as
select pg_temp.model_session('never-settled-32', '4e000000-0000-4000-8000-0000000000a1') as id;
create temporary table s13b as
select pg_temp.model_session('never-settled-64', '4e000000-0000-4000-8000-0000000000a2') as id;
create temporary table s13a_close as
select * from private.settle_ai_live_session(
  (select id from s13a), pg_temp.user_id('13'), 0, pg_temp.usage(), true);
create temporary table s13b_close as
select * from private.settle_ai_live_session(
  (select id from s13b), pg_temp.user_id('13'), 0, pg_temp.usage(), true);
select ok(
  (select pg_temp.near(billed_credits, pg_temp.floor_credits(100, 32)) from s13a_close),
  'per-model: a 32 tokens per second model bills 100 s at 32'
);
select ok(
  (select pg_temp.near(billed_credits, pg_temp.floor_credits(100, 64)) from s13b_close),
  'per-model: a 64 tokens per second model bills 100 s at 64'
);
select ok(
  (select pg_temp.near(b.billed_credits, 2 * a.billed_credits)
    from s13a_close as a cross join s13b_close as b),
  'per-model: doubling the model rate doubles the floor'
);

-- 12. A session without the token mark is relayed by the server and bills the
-- usage reported to it with no floor; a marked session is floored.
select pg_temp.fixture('14', 5000);
create temporary table s14 as
select pg_temp.start_session('14', interval '200 seconds', interval '5 minutes', false) as id;
create temporary table s14_close as
select * from private.settle_ai_live_session(
  (select id from s14), pg_temp.user_id('14'), 0, pg_temp.usage(0, 100), true);
select ok(
  (select success and closed
      and pg_temp.near(billed_credits, pg_temp.credits_for_output_audio(100))
    from s14_close)
  and pg_temp.floor_credits(200) > pg_temp.credits_for_output_audio(100),
  'relay: small observed usage bills exactly that usage, not the 200 s floor'
);
select ok(
  (select not (metadata ->> 'floor_applied')::boolean
      and (metadata ->> 'floor_seconds') is null
    from public.ai_credit_transactions
    where metadata ->> 'live_session_id' = (select id::text from s14))
  and pg_temp.near(pg_temp.used('14'), pg_temp.credits_for_output_audio(100)),
  'relay: no floor is recorded and only the unused part of the hold is refunded'
);
select pg_temp.fixture('15', 5000);
create temporary table s15 as
select pg_temp.start_session('15', interval '200 seconds', interval '5 minutes', false) as id;
create temporary table s15_close as
select * from private.settle_ai_live_session(
  (select id from s15), pg_temp.user_id('15'), 0, pg_temp.usage(), true);
select ok(
  (select success and closed and billed_credits = 0 from s15_close)
  and (select status = 'released' from pg_temp.reservation_of((select id from s15)))
  and pg_temp.used('15') = 0
  and pg_temp.txn_count((select id from s15)) = 0,
  'relay: a close with no observed usage bills nothing and releases the hold'
);
select pg_temp.fixture('16', 5000);
create temporary table s16 as
select pg_temp.start_session('16', interval '200 seconds', interval '-60 seconds', false) as id;
select private.settle_ai_live_session(
  (select id from s16), pg_temp.user_id('16'), 0, pg_temp.usage(0, 100), false);
select private.expire_ai_live_sessions(pg_temp.balance_id('16'));
select ok(
  pg_temp.near(
    (select billed_credits from pg_temp.session_row((select id from s16))),
    pg_temp.credits_for_output_audio(100))
  and (select status = 'expired' from pg_temp.session_row((select id from s16))),
  'relay: an expiry sweep bills the observed usage with no floor'
);
select pg_temp.fixture('17', 5000);
create temporary table s17 as
select pg_temp.start_session('17', interval '200 seconds', interval '10 minutes', false) as id;
select private.settle_ai_live_session(
  (select id from s17), pg_temp.user_id('17'), 0, pg_temp.usage(0, 100), false);
update private.ai_credit_reservations
set expires_at = now() - interval '1 minute'
where id = (pg_temp.reservation_of((select id from s17))).id;
select public._release_expired_ai_credit_reservations(pg_temp.balance_id('17'));
select ok(
  (select status = 'committed'
      and pg_temp.near(amount, pg_temp.credits_for_output_audio(100))
    from pg_temp.reservation_of((select id from s17)))
  and pg_temp.near(pg_temp.used('17'), pg_temp.credits_for_output_audio(100)),
  'relay: a TTL release bills the observed usage with no floor'
);
-- The same close on a direct-token session pays the floor.
select pg_temp.fixture('18', 5000);
create temporary table s18 as
select pg_temp.start_session('18', interval '200 seconds') as id;
create temporary table s18_close as
select * from private.settle_ai_live_session(
  (select id from s18), pg_temp.user_id('18'), 0, pg_temp.usage(0, 100), true);
select ok(
  (select pg_temp.near(billed_credits, pg_temp.floor_credits(200)) from s18_close)
  and (select (metadata ->> 'floor_applied')::boolean
    from public.ai_credit_transactions
    where metadata ->> 'live_session_id' = (select id::text from s18)),
  'direct token: the same small close pays the 200 s floor'
);

-- 13. The floor window starts when the token was issued.
select pg_temp.fixture('19', 5000);
create temporary table s19 as
select pg_temp.start_session('19', interval '300 seconds', interval '10 minutes') as id;
update private.ai_live_sessions
set token_issued_at = now() - interval '50 seconds'
where id = (select id from s19);
create temporary table s19_close as
select * from private.settle_ai_live_session(
  (select id from s19), pg_temp.user_id('19'), 0, pg_temp.usage(), true);
select ok(
  (select pg_temp.near(billed_credits, pg_temp.floor_credits(50)) from s19_close)
  and pg_temp.floor_credits(300) > pg_temp.floor_credits(50),
  'floor window: a session begun 300 s ago with a token issued 50 s ago bills 50 s'
);

-- 14. The one-time cleanup function does not outlive the migration.
select ok(
  to_regprocedure('private.close_stale_ai_live_sessions(integer)') is null,
  'cleanup: the one-time function is dropped after its single run'
);

-- 15. Function properties: signatures, security mode, search paths, grants.
select ok(
  (select prosecdef and proconfig = array['search_path=pg_catalog, pg_temp']
    from pg_proc where oid = to_regprocedure(
      'private.settle_ai_live_session(uuid,uuid,integer,jsonb,boolean)')),
  'settle: SECURITY DEFINER with the pinned pg_catalog, pg_temp search path'
);
select ok(
  (select prosecdef and proconfig = array['search_path=pg_catalog, private, public, pg_temp']
    from pg_proc where oid = to_regprocedure('private.expire_ai_live_sessions(uuid)')),
  'expire: SECURITY DEFINER with the pinned pg_catalog, private, public, pg_temp search path'
);
select ok(
  (select prosecdef and proconfig = array['search_path=pg_catalog, pg_temp']
    from pg_proc where oid = to_regprocedure(
      'public._release_expired_ai_credit_reservations(uuid)')),
  'release: SECURITY DEFINER with its existing search path'
);
select ok(
  has_function_privilege('service_role',
    'private.settle_ai_live_session(uuid,uuid,integer,jsonb,boolean)', 'execute')
  and not has_function_privilege('authenticated',
    'private.settle_ai_live_session(uuid,uuid,integer,jsonb,boolean)', 'execute')
  and not has_function_privilege('anon',
    'private.settle_ai_live_session(uuid,uuid,integer,jsonb,boolean)', 'execute')
  and has_function_privilege('service_role',
    'private.expire_ai_live_sessions(uuid)', 'execute')
  and not has_function_privilege('authenticated',
    'private.expire_ai_live_sessions(uuid)', 'execute')
  and not has_function_privilege('anon',
    'private.expire_ai_live_sessions(uuid)', 'execute'),
  'grants: only service_role executes settle and expire'
);

select * from finish();
rollback;
