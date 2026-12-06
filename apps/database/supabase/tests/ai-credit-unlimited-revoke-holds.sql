-- Revoked unlimited AI credit allowances: holds in flight at revocation never
-- reopen spendable credit when they settle below the hold, release or expire
-- (credit, Live pack and embedding holds); settlement at or above the hold,
-- bonus credits, re-granted allowances and active unlimited allowances keep
-- their behavior; provisioning and revocation serialize on the allowance row
-- across independent sessions; privileges stay closed.
\ir helpers/local-dblink.inc
begin;
set local search_path = public, extensions;

select plan(68);

-- Provisioning and revocation race across two committed sessions.
do $setup$
begin
  perform dblink_connect('aic04_revoker', pg_temp.fixture_dblink_connstr());
  perform dblink_connect('aic04_provisioner', pg_temp.fixture_dblink_connstr());
  perform dblink_exec('aic04_revoker', $remote$
    begin;
    insert into public.users (id, display_name) values
      ('55000000-0000-4000-8000-000000000001', 'Revoke race owner')
    on conflict (id) do nothing;
    insert into public.workspaces (id, name, creator_id, personal) values
      ('55000000-0000-4000-8000-0000000000b1', 'Revoke waits for provision',
        '55000000-0000-4000-8000-000000000001', false),
      ('55000000-0000-4000-8000-0000000000b2', 'Provision waits for revoke',
        '55000000-0000-4000-8000-000000000001', false);
    insert into private.ai_credit_workspace_allowances (ws_id, unlimited, reason) values
      ('55000000-0000-4000-8000-0000000000b1', true, 'Revoke race fixture'),
      ('55000000-0000-4000-8000-0000000000b2', true, 'Revoke race fixture');
    select count(*) from public.get_or_create_credit_balance('55000000-0000-4000-8000-0000000000b1', null);
    select count(*) from public.get_or_create_credit_balance('55000000-0000-4000-8000-0000000000b2', null);
    -- Below half the headroom, so the next provisioning call tops up.
    update public.workspace_ai_credit_balances set total_used = total_allocated - 1000
     where ws_id in ('55000000-0000-4000-8000-0000000000b1', '55000000-0000-4000-8000-0000000000b2')
       and user_id is null;
    commit;
  $remote$);
  perform dblink_exec('aic04_revoker', 'set statement_timeout = ''10s''; set lock_timeout = ''5s''');
  perform dblink_exec('aic04_provisioner', 'set statement_timeout = ''10s''; set lock_timeout = ''5s''');
end
$setup$;

create function pg_temp.wait_for_lock(p_pattern text) returns void
language plpgsql as $$
declare deadline timestamptz := clock_timestamp() + interval '3 seconds';
begin
  loop
    perform pg_stat_clear_snapshot();
    exit when exists (
      select 1 from pg_stat_activity where wait_event_type = 'Lock'
        and pid <> pg_backend_pid() and query like p_pattern);
    if clock_timestamp() > deadline then
      raise exception 'Session did not wait on a lock: %', p_pattern;
    end if;
    perform pg_sleep(0.01);
  end loop;
end;
$$;
create function pg_temp.race_balance(p_ws uuid) returns public.workspace_ai_credit_balances
language sql as $$
  select * from public.workspace_ai_credit_balances
  where ws_id = p_ws and user_id is null and period_start = date_trunc('month', now())
$$;

-- Provisioning first: revocation waits on the allowance row, then closes.
select dblink_exec('aic04_provisioner', 'begin');
select ok((select remaining >= private.ai_credit_unlimited_headroom() / 2 from dblink('aic04_provisioner',
  $remote$select total_allocated + bonus_credits - total_used
    from public.get_or_create_credit_balance('55000000-0000-4000-8000-0000000000b1', null)$remote$)
  as r(remaining numeric)), 'the open provisioning transaction tops up the balance');
create temporary table revoker_pid as
select pid from dblink('aic04_revoker', 'select pg_backend_pid()') as r(pid integer);
select is(dblink_send_query('aic04_revoker', $remote$select private.revoke_unlimited_ai_credit_allowance(
  '55000000-0000-4000-8000-0000000000b1', '55000000-0000-4000-8000-000000000001')::text$remote$), 1,
  'revocation starts while provisioning is open');
select pg_temp.wait_for_lock('%revoke_unlimited_ai_credit_allowance%0000000000b1%');
select ok(exists (select 1 from pg_locks
  where pid = (select pid from revoker_pid) and locktype = 'tuple'
    and relation = 'private.ai_credit_workspace_allowances'::regclass),
  'revocation waits on the allowance row before it touches the balance');
select dblink_exec('aic04_provisioner', 'commit');
select * from dblink_get_result('aic04_revoker') as r(result text);
select * from dblink_get_result('aic04_revoker') as r(result text);
select ok((select total_allocated + bonus_credits - total_used <= 0
  from pg_temp.race_balance('55000000-0000-4000-8000-0000000000b1')),
  'revocation closes the balance the provisioner topped up');

-- Revocation first: provisioning waits on the allowance row, then grants nothing.
select dblink_exec('aic04_revoker', 'begin');
select * from dblink('aic04_revoker', $remote$select private.revoke_unlimited_ai_credit_allowance(
  '55000000-0000-4000-8000-0000000000b2', '55000000-0000-4000-8000-000000000001')::text$remote$)
  as r(result text);
select is(dblink_send_query('aic04_provisioner', $remote$select total_allocated + bonus_credits - total_used
  from public.get_or_create_credit_balance('55000000-0000-4000-8000-0000000000b2', null)$remote$), 1,
  'provisioning starts while revocation is open');
select pg_temp.wait_for_lock('%get_or_create_credit_balance%0000000000b2%');
select is(dblink_is_busy('aic04_provisioner'), 1, 'provisioning waits for the revocation');
select dblink_exec('aic04_revoker', 'commit');
create temporary table provision_after_revoke as
select remaining from dblink_get_result('aic04_provisioner') as r(remaining numeric);
select * from dblink_get_result('aic04_provisioner') as r(remaining numeric);
select ok((select remaining <= 0 from provision_after_revoke),
  'provisioning after a committed revocation returns the closed balance');
select ok((select total_allocated + bonus_credits - total_used <= 0
  from pg_temp.race_balance('55000000-0000-4000-8000-0000000000b2')),
  'provisioning after a committed revocation grants no headroom');
select is((select count(*)::integer from public.ai_credit_transactions
  where ws_id = '55000000-0000-4000-8000-0000000000b2'
    and metadata->>'reason' = 'unlimited_top_up'), 0,
  'no top-up is written for a revoked workspace');
select dblink_disconnect('aic04_revoker');
select dblink_disconnect('aic04_provisioner');

-- Fixtures for the hold outcomes.
insert into public.users (id, display_name) values
  ('54000000-0000-4000-8000-000000000001', 'Revoke holds owner')
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id, personal)
select w.id, 'Revoke holds ' || right(w.id::text, 2), '54000000-0000-4000-8000-000000000001', false
from unnest(array[
  '54000000-0000-4000-8000-0000000000a1', '54000000-0000-4000-8000-0000000000a2',
  '54000000-0000-4000-8000-0000000000a3', '54000000-0000-4000-8000-0000000000a4',
  '54000000-0000-4000-8000-0000000000a5', '54000000-0000-4000-8000-0000000000a6',
  '54000000-0000-4000-8000-0000000000a7', '54000000-0000-4000-8000-0000000000a8',
  '54000000-0000-4000-8000-0000000000a9', '54000000-0000-4000-8000-0000000000c1',
  '54000000-0000-4000-8000-0000000000c2'
]::uuid[]) w(id)
on conflict (id) do nothing;
insert into private.ai_credit_workspace_allowances (ws_id, unlimited, reason)
select id, true, 'Revoke holds fixture'
from public.workspaces where id::text like '54000000-0000-4000-8000-0000000000__'
on conflict (ws_id) do update set unlimited = true, revoked_at = null, revoked_by = null;

-- One credit per 0.0001 USD at markup 1: one input token costs 10 credits.
update public.ai_credit_plan_allocations
   set allowed_models = '{}', daily_limit = null, max_requests_per_day = null,
       markup_multiplier = 1
 where tier in ('FREE', 'PRO') and is_active;
update public.ai_credit_feature_access set enabled = true, max_requests_per_day = null
 where tier in ('FREE', 'PRO') and feature = 'chat';
insert into private.ai_gateway_models
  (id, name, provider, input_price_per_token, output_price_per_token, is_enabled)
values ('aic04/fixed-price', 'Fixed price', 'aic04', 0.001, 0, true)
on conflict (id) do update set input_price_per_token = 0.001,
  output_price_per_token = 0, input_tiers = null, output_tiers = null, is_enabled = true;

create function pg_temp.balance(p_ws uuid) returns public.workspace_ai_credit_balances
language sql as $$
  select * from public.workspace_ai_credit_balances
  where ws_id = p_ws and user_id is null and period_start = date_trunc('month', now())
$$;
create function pg_temp.remaining(p_ws uuid) returns numeric
language sql as $$
  select total_allocated + bonus_credits - total_used from pg_temp.balance(p_ws)
$$;
create function pg_temp.hold(p_ws uuid, p_amount numeric) returns uuid
language sql as $$
  select reservation_id from public.reserve_fixed_ai_credits(
    p_ws, null, p_amount, 'aic04/fixed-price', 'chat') where success
$$;
-- A hold of 2000 on top of 100 settled credits, then revocation.
create function pg_temp.revoked_with_hold(p_ws uuid, p_bonus numeric default 0) returns uuid
language plpgsql as $$
declare v_hold uuid;
begin
  v_hold := pg_temp.hold(p_ws, 2000);
  update public.workspace_ai_credit_balances
     set total_used = total_used + 100, bonus_credits = p_bonus
   where id = (select id from pg_temp.balance(p_ws));
  perform private.revoke_unlimited_ai_credit_allowance(p_ws, '54000000-0000-4000-8000-000000000001');
  return v_hold;
end;
$$;
create function pg_temp.settle(p_hold uuid, p_tokens integer)
returns table (success boolean, credits_deducted numeric, error_code text)
language sql as $$
  select s.success, s.credits_deducted, s.error_code
  from public.settle_metered_ai_credit_reservation(p_hold, p_tokens, 0, 0, '{}'::jsonb) s
$$;
create function pg_temp.cuts(p_ws uuid) returns numeric[]
language sql as $$
  select coalesce(array_agg(amount order by created_at), '{}') from public.ai_credit_transactions
  where ws_id = p_ws and transaction_type = 'adjustment'
    and metadata->>'reason' = 'unlimited_revoked_hold_returned'
$$;

-- Settled below the hold: 100 settled, hold 2000, settled at 10.
create temporary table below_hold as
select pg_temp.revoked_with_hold('54000000-0000-4000-8000-0000000000a1') as id;
select is((select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000a1')),
  2100::numeric, 'revocation closes at metered usage including the hold');
select is((select included_amount from private.ai_credit_revoked_unlimited_holds
  where reservation_id = (select id from below_hold)), 2000::numeric,
  'revocation records the in-flight hold');
create temporary table below_settle as
select * from pg_temp.settle((select id from below_hold), 1);
select is((select credits_deducted from below_settle), 10::numeric,
  'the settlement charges its actual usage');
select is((select total_used from pg_temp.balance('54000000-0000-4000-8000-0000000000a1')),
  110::numeric, 'usage keeps the settled and actual credits');
select is((select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000a1')),
  110::numeric, 'the returned hold credit leaves the allocation');
select is(pg_temp.remaining('54000000-0000-4000-8000-0000000000a1'), 0::numeric,
  'a hold settled below its amount leaves no remaining credit');
select is(pg_temp.cuts('54000000-0000-4000-8000-0000000000a1'),
  array[-1990::numeric], 'the cut writes one adjustment row with its exact delta');
select is((select count(*)::integer from private.ai_credit_revoked_unlimited_holds
  where reservation_id = (select id from below_hold)), 0,
  'a resolved hold leaves the record');
create temporary table below_retry as
select * from public.reserve_fixed_ai_credits(
  '54000000-0000-4000-8000-0000000000a1', null, 1, 'aic04/fixed-price', 'chat');
select is((select error_code from below_retry), 'INSUFFICIENT_CREDITS',
  'the workspace cannot reserve after the settlement');
select is((select error_code from public.check_ai_credit_allowance(
  '54000000-0000-4000-8000-0000000000a1', 'aic04/fixed-price', 'chat', null, null)),
  'CREDITS_EXHAUSTED', 'the allowance check reports no credit');

-- Released.
create temporary table released_hold as
select pg_temp.revoked_with_hold('54000000-0000-4000-8000-0000000000a2') as id;
create temporary table released_result as
select * from public.release_fixed_ai_credit_reservation((select id from released_hold));
select is((select success from released_result), true, 'the release succeeds');
select is((select total_used from pg_temp.balance('54000000-0000-4000-8000-0000000000a2')),
  100::numeric, 'the release returns the hold to usage');
select is(pg_temp.remaining('54000000-0000-4000-8000-0000000000a2'), 0::numeric,
  'a released hold leaves no remaining credit');
select is(pg_temp.cuts('54000000-0000-4000-8000-0000000000a2'),
  array[-2000::numeric], 'the release cut equals the hold');

-- Expired and swept by the next reservation.
create temporary table expired_hold as
select pg_temp.revoked_with_hold('54000000-0000-4000-8000-0000000000a3') as id;
update private.ai_credit_reservations set expires_at = now() - interval '1 minute'
 where id = (select id from expired_hold);
create temporary table expired_retry as
select * from public.reserve_fixed_ai_credits(
  '54000000-0000-4000-8000-0000000000a3', null, 1, 'aic04/fixed-price', 'chat');
select is((select status from private.ai_credit_reservations where id = (select id from expired_hold)),
  'expired', 'the sweep expires the hold');
select is((select error_code from expired_retry), 'INSUFFICIENT_CREDITS',
  'the swept hold never funds the reservation that swept it');
select is((select total_used from pg_temp.balance('54000000-0000-4000-8000-0000000000a3')),
  100::numeric, 'the sweep returns the hold to usage');
select is(pg_temp.remaining('54000000-0000-4000-8000-0000000000a3'), 0::numeric,
  'an expired hold leaves no remaining credit');
select is(pg_temp.cuts('54000000-0000-4000-8000-0000000000a3'),
  array[-2000::numeric], 'the expiry cut equals the hold');

-- Settled at the hold.
create temporary table at_hold as
select pg_temp.revoked_with_hold('54000000-0000-4000-8000-0000000000a4') as id;
create temporary table at_settle as select * from pg_temp.settle((select id from at_hold), 200);
select is((select credits_deducted from at_settle), 2000::numeric, 'the settlement charges the full hold');
select is((select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000a4')),
  2100::numeric, 'a settlement at the hold keeps the closed allocation');
select is(pg_temp.remaining('54000000-0000-4000-8000-0000000000a4'), 0::numeric,
  'a settlement at the hold leaves no remaining credit');
select is(pg_temp.cuts('54000000-0000-4000-8000-0000000000a4'), '{}'::numeric[],
  'a settlement at the hold writes no cut');

-- Settled above the hold with bonus credits added after revocation.
create temporary table above_hold as
select pg_temp.revoked_with_hold('54000000-0000-4000-8000-0000000000a5') as id;
update public.workspace_ai_credit_balances set bonus_credits = 1000
 where id = (select id from pg_temp.balance('54000000-0000-4000-8000-0000000000a5'));
create temporary table above_settle as select * from pg_temp.settle((select id from above_hold), 250);
select is((select credits_deducted from above_settle), 2500::numeric, 'the settlement charges above the hold');
select is((select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000a5')),
  2100::numeric, 'a settlement above the hold keeps the closed allocation');
select is(pg_temp.remaining('54000000-0000-4000-8000-0000000000a5'), 500::numeric,
  'bonus credits added after revocation pay the overage and stay spendable');

-- An active unlimited allowance is unchanged.
create temporary table unlimited_hold as
select pg_temp.hold('54000000-0000-4000-8000-0000000000a6', 2000) as id;
create temporary table unlimited_before as
select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000a6');
create temporary table unlimited_settle as select * from pg_temp.settle((select id from unlimited_hold), 1);
select is((select success from unlimited_settle), true, 'an unlimited settlement succeeds');
select is((select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000a6')),
  (select total_allocated from unlimited_before), 'an unlimited allocation is not cut');
select is((select count(*)::integer from private.ai_credit_revoked_unlimited_holds
  where ws_id = '54000000-0000-4000-8000-0000000000a6'), 0, 'an unlimited hold is not recorded');

-- Re-granted before the recorded hold resolves: no cut.
create temporary table regrant_hold as
select pg_temp.revoked_with_hold('54000000-0000-4000-8000-0000000000a8') as id;
update private.ai_credit_workspace_allowances set revoked_at = null, revoked_by = null
 where ws_id = '54000000-0000-4000-8000-0000000000a8';
create temporary table regrant_before as
select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000a8');
select is((select success from public.release_fixed_ai_credit_reservation((select id from regrant_hold))),
  true, 'a re-granted workspace releases its recorded hold');
select is((select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000a8')),
  (select total_allocated from regrant_before), 'a re-granted workspace is not cut');
select is(pg_temp.cuts('54000000-0000-4000-8000-0000000000a8'), '{}'::numeric[],
  'a re-granted workspace writes no cut');
select is((select count(*)::integer from private.ai_credit_revoked_unlimited_holds
  where reservation_id = (select id from regrant_hold)), 0,
  'the re-granted hold leaves the record');

-- Bonus covered all usage at revocation: the allocation is already zero.
create temporary table bonus_hold as
select pg_temp.revoked_with_hold('54000000-0000-4000-8000-0000000000a9', 5000) as id;
select is((select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000a9')),
  0::numeric, 'revocation closes a bonus-covered balance at zero allocation');
select is((select success from public.release_fixed_ai_credit_reservation((select id from bonus_hold))),
  true, 'the bonus-covered hold releases');
select is((select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000a9')),
  0::numeric, 'the cut never takes the allocation below zero');
select is(pg_temp.remaining('54000000-0000-4000-8000-0000000000a9'), 4900::numeric,
  'the returned credit is bonus credit and stays spendable');
select is(pg_temp.cuts('54000000-0000-4000-8000-0000000000a9'), '{}'::numeric[],
  'a zero allocation writes no cut');

-- Embedding hold released.
create temporary table embedding_balance as
select id from public.get_or_create_credit_balance('54000000-0000-4000-8000-0000000000a7', null);
insert into private.ai_embedding_credit_reservations
  (id, ws_id, balance_id, amount, included_amount, model_id, status)
values ('54000000-0000-4000-8000-0000000000e7', '54000000-0000-4000-8000-0000000000a7',
  (select id from embedding_balance), 500, 500, 'aic04/fixed-price', 'reserved');
update public.workspace_ai_credit_balances set total_used = total_used + 600
 where id = (select id from embedding_balance);
select private.revoke_unlimited_ai_credit_allowance(
  '54000000-0000-4000-8000-0000000000a7', '54000000-0000-4000-8000-000000000001');
create temporary table embedding_release as
select * from public.release_metered_embedding_credits('54000000-0000-4000-8000-0000000000e7');
select is((select success from embedding_release), true, 'the embedding release succeeds');
select is(pg_temp.remaining('54000000-0000-4000-8000-0000000000a7'), 0::numeric,
  'a released embedding hold leaves no remaining credit');

-- Live holds that drew 1500 included and 500 pack credits, recorded at
-- revocation, closed through settle_ai_live_session (one credit per token).
insert into private.workspace_subscription_products (id, tier, pricing_model, name)
values ('54000000-0000-4000-8000-0000000000f0', 'PRO', 'seat_based', 'Revoke holds Live plan');
insert into public.workspace_subscriptions (ws_id, polar_subscription_id, product_id, seat_count, status)
select ws, 'aic04-live-' || right(ws::text, 2), '54000000-0000-4000-8000-0000000000f0', 1, 'active'
from unnest(array['54000000-0000-4000-8000-0000000000c1',
  '54000000-0000-4000-8000-0000000000c2']::uuid[]) ws;
insert into private.workspace_credit_packs (id, name, description, price, currency, tokens, expiry_days)
values ('54000000-0000-4000-8000-0000000000f1', 'Revoke holds pack', 'Revoke holds pack', 100, 'usd', 500, 30);
insert into private.ai_live_model_prices (id, model_id, input_text_per_million,
  input_audio_per_million, input_image_video_per_million, output_text_per_million,
  output_audio_per_million, search_per_query, source_url, effective_at,
  audio_input_tokens_per_second)
values ('54000000-0000-4000-8000-0000000000f2', 'aic04-live', 100, 0, 0, 0, 0, 0,
  'https://example.invalid/aic04', now(), 100);
create function pg_temp.live_hold(p_ws uuid) returns uuid
language plpgsql as $$
declare v_reservation uuid;
begin
  -- Reserve on the normal track so the hold draws 1500 included and 500 pack
  -- credits, then restore the allowance and revoke it.
  update private.ai_credit_workspace_allowances set revoked_at = now() where ws_id = p_ws;
  insert into public.workspace_ai_credit_balances
    (ws_id, user_id, period_start, period_end, total_allocated, total_used, bonus_credits)
  values (p_ws, null, date_trunc('month', now()), date_trunc('month', now()) + interval '1 month',
    1600, 100, 0);
  insert into public.workspace_credit_pack_purchases (ws_id, credit_pack_id,
    polar_subscription_id, tokens_granted, tokens_remaining, expires_at, status)
  values (p_ws, '54000000-0000-4000-8000-0000000000f1', 'aic04-pack-' || right(p_ws::text, 2),
    500, 500, now() + interval '10 days', 'active');
  select r.reservation_id into v_reservation from private.reserve_live_ai_credits(
    p_ws, '54000000-0000-4000-8000-000000000001', 2000, 500, 'aic04-live', 'voice_live',
    '{}'::jsonb, 600) r where r.success;
  insert into private.ai_live_sessions (user_id, access_ws_id, billing_ws_id, model_id,
    pricing_id, reservation_id, reserved_credits, expires_at)
  values ('54000000-0000-4000-8000-000000000001', p_ws, p_ws, 'aic04-live',
    '54000000-0000-4000-8000-0000000000f2', v_reservation, 2000, now() + interval '5 minutes');
  update private.ai_credit_workspace_allowances set revoked_at = null where ws_id = p_ws;
  perform private.revoke_unlimited_ai_credit_allowance(p_ws, '54000000-0000-4000-8000-000000000001');
  return v_reservation;
end;
$$;
create function pg_temp.live_close(p_reservation uuid, p_tokens integer)
returns table (success boolean, billed_credits numeric)
language sql as $$
  select s.success, s.billed_credits from private.settle_ai_live_session(
    (select id from private.ai_live_sessions where reservation_id = p_reservation),
    '54000000-0000-4000-8000-000000000001', 0,
    jsonb_build_object('inputTextTokens', p_tokens, 'inputAudioTokens', 0,
      'inputImageTokens', 0, 'inputVideoTokens', 0, 'outputTextTokens', 0,
      'outputAudioTokens', 0, 'thinkingTokens', 0, 'searchQueries', 0),
    true) s
$$;

-- Live, charged 1000 < included 1500, with 1000 bonus added after revocation.
create temporary table live_below as select pg_temp.live_hold('54000000-0000-4000-8000-0000000000c1') as id;
select is((select array[amount, pack_amount] from private.ai_credit_reservations
  where id = (select id from live_below)), array[2000, 500]::numeric[],
  'the Live hold draws 1500 included and 500 pack credits');
select is((select included_amount from private.ai_credit_revoked_unlimited_holds
  where reservation_id = (select id from live_below)), 1500::numeric,
  'revocation records the included share of the Live hold');
update public.workspace_ai_credit_balances set bonus_credits = 1000
 where id = (select id from pg_temp.balance('54000000-0000-4000-8000-0000000000c1'));
create temporary table live_below_close as select * from pg_temp.live_close((select id from live_below), 1000);
select is((select billed_credits from live_below_close), 1000::numeric, 'the Live settlement bills 1000');
select is(pg_temp.cuts('54000000-0000-4000-8000-0000000000c1'), array[-500::numeric],
  'the Live cut is the unused included credit, not the refunded pack credit');
select is(pg_temp.remaining('54000000-0000-4000-8000-0000000000c1'), 1000::numeric,
  'bonus credits added after revocation survive the Live settlement');
create temporary table cascade_hold as select pg_temp.hold('54000000-0000-4000-8000-0000000000c1', 500) as id;
select lives_ok($$create temporary table cascade_settle as
  select * from pg_temp.settle((select id from cascade_hold), 70)$$,
  'a later metered settlement above its hold still charges');
select is((select credits_deducted from cascade_settle), 700::numeric,
  'the later settlement charges 700 from the bonus credits');
select is(pg_temp.remaining('54000000-0000-4000-8000-0000000000c1'), 300::numeric,
  'the bonus credits pay the later settlement');

-- Live, charged 1600 > included 1500.
create temporary table live_above as select pg_temp.live_hold('54000000-0000-4000-8000-0000000000c2') as id;
create temporary table live_above_close as select * from pg_temp.live_close((select id from live_above), 1600);
select is((select billed_credits from live_above_close), 1600::numeric, 'the Live settlement bills 1600');
select is(pg_temp.cuts('54000000-0000-4000-8000-0000000000c2'), '{}'::numeric[],
  'a Live charge above its included share writes no cut');
select is((select total_allocated from pg_temp.balance('54000000-0000-4000-8000-0000000000c2')),
  1600::numeric, 'a Live charge above its included share keeps the closed allocation');

-- The trigger delete uses the primary key.
set local enable_seqscan = off;
-- Same parameter types as the trigger: a text variable assigned from a name.
create function pg_temp.delete_plan() returns text
language plpgsql as $$
declare
  v_table text := 'ai_credit_reservations'::name;
  v_line text;
  v_plan text := '';
begin
  for v_line in execute 'explain delete from private.ai_credit_revoked_unlimited_holds
    where hold_table = $1 and reservation_id = $2'
    using v_table, '54000000-0000-4000-8000-0000000000ff'::uuid loop
    v_plan := v_plan || v_line || E'\n';
  end loop;
  return v_plan;
end;
$$;
select diag(pg_temp.delete_plan());
select ok(pg_temp.delete_plan() ~ 'Index Cond: \(\(hold_table = .*reservation_id = ',
  'the hold record delete matches both primary key columns in the index');
reset enable_seqscan;
select ok(exists (select 1 from pg_indexes where schemaname = 'private'
  and indexname = 'ai_credit_revoked_unlimited_holds_balance_idx'),
  'the hold records are indexed by balance');

-- Privileges.
select ok(
  bool_and(not has_function_privilege(r.role, f.sig, 'execute')),
  'no client or service role can call the revocation or cut functions'
)
from (values ('anon'), ('authenticated'), ('service_role')) r(role)
cross join (values
  ('private.revoke_unlimited_ai_credit_allowance(uuid,uuid)'),
  ('private.close_revoked_unlimited_ai_credit_hold()')
) f(sig);
select ok(
  bool_and(not has_table_privilege(r.role, 'private.ai_credit_revoked_unlimited_holds', p.privilege)),
  'no client or service role can read or write the revoked hold records'
)
from (values ('anon'), ('authenticated'), ('service_role')) r(role)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(privilege);
select ok(
  bool_and(p.prosecdef and p.proconfig @> array['search_path=pg_catalog, pg_temp']),
  'the redefined functions are security definers with a pinned search path'
)
from pg_proc p
where p.oid in ('private.revoke_unlimited_ai_credit_allowance(uuid,uuid)'::regprocedure,
                'private.close_revoked_unlimited_ai_credit_hold()'::regprocedure,
                'private.provision_unlimited_ai_credit_balance(uuid)'::regprocedure);
select is(
  (select count(*)::integer from pg_trigger
    where tgname = 'close_revoked_unlimited_ai_credit_hold' and not tgisinternal),
  2, 'both hold tables carry the cut trigger');
select ok(
  bool_and(not has_function_privilege(r.role, f.sig, 'execute'))
    and bool_and(has_function_privilege('service_role', f.sig, 'execute')),
  'provisioning, balance and allowance RPCs are service_role only'
)
from (values ('anon'), ('authenticated')) r(role)
cross join (values
  ('private.provision_unlimited_ai_credit_balance(uuid)'),
  ('public.get_or_create_credit_balance(uuid,uuid)'),
  ('public.check_ai_credit_allowance(uuid,text,text,integer,uuid)')
) f(sig);
select ok(
  not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid in ('private.revoke_unlimited_ai_credit_allowance(uuid,uuid)'::regprocedure,
                    'private.provision_unlimited_ai_credit_balance(uuid)'::regprocedure,
                    'public.get_or_create_credit_balance(uuid,uuid)'::regprocedure,
                    'public.check_ai_credit_allowance(uuid,text,text,integer,uuid)'::regprocedure)
      and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'PUBLIC cannot call the revocation, provisioning, balance or allowance routines');
select diag(string_agg(p.oid::regprocedure::text || ' ' || coalesce(p.proacl::text, 'default'), E'\n'))
from pg_proc p
where p.oid in ('public.get_or_create_credit_balance(uuid,uuid)'::regprocedure,
                'public.check_ai_credit_allowance(uuid,text,text,integer,uuid)'::regprocedure);

select * from finish();
rollback;
