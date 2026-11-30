begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(35);

insert into public.users (id, display_name)
values (
  '30000000-0000-4000-8000-000000003001',
  'AI expiry cleanup owner'
)
on conflict (id) do nothing;

insert into public.workspaces (id, name, creator_id, personal)
values (
  '30000000-0000-4000-8000-000000003010',
  'AI expiry cleanup workspace',
  '30000000-0000-4000-8000-000000003001',
  false
)
on conflict (id) do nothing;

insert into public.workspace_ai_credit_balances (
  id,
  ws_id,
  user_id,
  period_start,
  period_end,
  total_allocated,
  total_used
)
values (
  '30000000-0000-4000-8000-000000003020',
  '30000000-0000-4000-8000-000000003010',
  null,
  '2026-07-01T00:00:00Z',
  '2026-08-01T00:00:00Z',
  100,
  4
);

insert into private.ai_studio_api_keys (
  id,
  ws_id,
  name,
  prefix,
  secret_hash,
  credits_reserved
)
values (
  '30000000-0000-4000-8000-000000003030',
  '30000000-0000-4000-8000-000000003010',
  'Expiry cleanup key',
  'ttr_ai_expiry_cleanup',
  'expiry-cleanup-secret-hash',
  6
);

insert into private.ai_credit_reservations (
  id,
  ws_id,
  user_id,
  balance_id,
  amount,
  model_id,
  feature,
  status,
  expires_at
)
values
  (
    '30000000-0000-4000-8000-000000003040',
    '30000000-0000-4000-8000-000000003010',
    '30000000-0000-4000-8000-000000003001',
    '30000000-0000-4000-8000-000000003020',
    4,
    'google/gemini-3.5-flash-lite',
    'responses',
    'reserved',
    now() - interval '1 minute'
  ),
  (
    '30000000-0000-4000-8000-000000003041',
    '30000000-0000-4000-8000-000000003010',
    '30000000-0000-4000-8000-000000003001',
    '30000000-0000-4000-8000-000000003020',
    2,
    'google/gemini-3.5-flash-lite',
    'responses',
    'expired',
    now() - interval '2 minutes'
  );

insert into private.ai_studio_runs (
  id,
  request_id,
  ws_id,
  api_key_id,
  actor_id,
  model_id,
  feature,
  reservation_id,
  reserved_credits,
  status
)
values
  (
    '30000000-0000-4000-8000-000000003050',
    'ai-expiry-cleanup-reserved',
    '30000000-0000-4000-8000-000000003010',
    '30000000-0000-4000-8000-000000003030',
    '30000000-0000-4000-8000-000000003001',
    'google/gemini-3.5-flash-lite',
    'responses',
    '30000000-0000-4000-8000-000000003040',
    4,
    'reserved'
  ),
  (
    '30000000-0000-4000-8000-000000003051',
    'ai-expiry-cleanup-stranded',
    '30000000-0000-4000-8000-000000003010',
    '30000000-0000-4000-8000-000000003030',
    '30000000-0000-4000-8000-000000003001',
    'google/gemini-3.5-flash-lite',
    'responses',
    '30000000-0000-4000-8000-000000003041',
    2,
    'running'
  );

select public._release_expired_ai_credit_reservations(
  '30000000-0000-4000-8000-000000003020'
);

select is(
  (
    select total_used
    from public.workspace_ai_credit_balances
    where id = '30000000-0000-4000-8000-000000003020'
  ),
  0::numeric,
  'only the newly expired reservation is refunded'
);

select is(
  (
    select count(*)
    from private.ai_credit_reservations
    where id in (
      '30000000-0000-4000-8000-000000003040',
      '30000000-0000-4000-8000-000000003041'
    )
      and status = 'expired'
  ),
  2::bigint,
  'new and previously expired reservations retain expired status'
);

select is(
  (
    select count(*)
    from private.ai_studio_runs
    where id in (
      '30000000-0000-4000-8000-000000003050',
      '30000000-0000-4000-8000-000000003051'
    )
      and status = 'aborted'
  ),
  2::bigint,
  'linked reserved and running Studio runs are aborted'
);

select is(
  (
    select count(*)
    from private.ai_studio_runs
    where id in (
      '30000000-0000-4000-8000-000000003050',
      '30000000-0000-4000-8000-000000003051'
    )
      and completed_at is not null
      and error_class = 'reservation_expired'
  ),
  2::bigint,
  'expired runs receive completion and safe error metadata'
);

select is(
  (
    select credits_reserved
    from private.ai_studio_api_keys
    where id = '30000000-0000-4000-8000-000000003030'
  ),
  0::numeric,
  'API key reserved-credit counters release every aborted run'
);

select is(
  (
    select released_at is not null
    from private.ai_credit_reservations
    where id = '30000000-0000-4000-8000-000000003040'
  ),
  true,
  'newly expired reservation records its release timestamp'
);

select lives_ok(
  $$
    select public._release_expired_ai_credit_reservations(
      '30000000-0000-4000-8000-000000003020'
    )
  $$,
  'expiry reconciliation is idempotent'
);


-- Simulate one receipt staged before the settlement trigger was installed and
-- one staged by a live request after migration. Both share a balance.
update public.workspace_ai_credit_balances
set total_used = 20
where id = '30000000-0000-4000-8000-000000003020';

insert into private.ai_credit_reservations (
  id, ws_id, user_id, balance_id, amount, model_id, feature, status, expires_at
)
select
  fixture.reservation_id::uuid,
  '30000000-0000-4000-8000-000000003010',
  '30000000-0000-4000-8000-000000003001',
  '30000000-0000-4000-8000-000000003020',
  10, 'google/gemini-3.5-flash-lite', 'chat', 'reserved', fixture.expires_at
from (values
  ('30000000-0000-4000-8000-000000003042', now() - interval '1 minute'),
  ('30000000-0000-4000-8000-000000003043', now() + interval '1 minute')
) as fixture(reservation_id, expires_at);

insert into private.ai_studio_runs (
  id, request_id, ws_id, actor_id, model_id, feature, reservation_id,
  reserved_credits, status, metadata
)
values
  (
    '30000000-0000-4000-8000-000000003052', 'meet-attendee:expiry:actor:question',
    '30000000-0000-4000-8000-000000003010', '30000000-0000-4000-8000-000000003001',
    'google/gemini-3.5-flash-lite', 'chat', '30000000-0000-4000-8000-000000003042',
    10, 'running',
    '{"meet_room_settlement":{"runId":"30000000-0000-4000-8000-000000003052","status":"failed","actualCredits":3,"usageSource":"observed_partial"}}'
  ),
  (
    '30000000-0000-4000-8000-000000003053', 'meet-attendee:stage:actor:question',
    '30000000-0000-4000-8000-000000003010', '30000000-0000-4000-8000-000000003001',
    'google/gemini-3.5-flash-lite', 'chat', '30000000-0000-4000-8000-000000003043',
    10, 'reserved', '{}'::jsonb
  );

set local role service_role;
update private.ai_studio_runs
set metadata = '{"meet_room_settlement":{"runId":"30000000-0000-4000-8000-000000003053","status":"succeeded","actualCredits":4,"inputTokens":12,"usageSource":"provider"}}'
where id = '30000000-0000-4000-8000-000000003053';

select public._release_expired_ai_credit_reservations(
  '30000000-0000-4000-8000-000000003020'
);
select public._release_expired_ai_credit_reservations(
  '30000000-0000-4000-8000-000000003020'
);
reset role;

select results_eq(
  $$select status, billed_credits, metadata ->> 'usage_source'
    from private.ai_studio_runs where id = '30000000-0000-4000-8000-000000003052'$$,
  $$values ('failed'::text, 3::numeric, 'observed_partial'::text)$$,
  'expiry bills incurred usage on a staged failed turn'
);
select results_eq(
  $$select status, billed_credits, input_tokens
    from private.ai_studio_runs where id = '30000000-0000-4000-8000-000000003053'$$,
  $$values ('succeeded'::text, 4::numeric, 12::integer)$$,
  'staging settles a live turn before the originating request can terminate'
);
select is(
  (select total_used from public.workspace_ai_credit_balances
    where id = '30000000-0000-4000-8000-000000003020'),
  7::numeric,
  'the two holds refund only unused credits'
);
select is(
  (select count(*) from private.ai_credit_reservations
    where id in ('30000000-0000-4000-8000-000000003042', '30000000-0000-4000-8000-000000003043')
      and status = 'committed'),
  2::bigint,
  'the staged expired hold is committed, not refunded as abandoned'
);
select is(
  (select count(*) from public.ai_credit_transactions
    where metadata ->> 'run_id' = '30000000-0000-4000-8000-000000003052'),
  1::bigint,
  'repeated sweeps cannot charge the expired run twice'
);
select ok(
  not has_function_privilege('authenticated', 'private.settle_meet_attendee_receipt(uuid,boolean)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.settle_meet_attendee_receipt(uuid,boolean)', 'EXECUTE'),
  'clients cannot trigger settlement for an arbitrary run'
);


-- A partial response may be lost with the Worker. Bill the hold only when
-- dispatch was recorded, and price complete durable observations when present.
update public.workspace_ai_credit_balances
set total_used = total_used + 50
where id = '30000000-0000-4000-8000-000000003020';

insert into private.ai_credit_reservations (
  id, ws_id, user_id, balance_id, amount, model_id, feature, status, expires_at
)
select
  fixture.reservation_id::uuid,
  '30000000-0000-4000-8000-000000003010',
  '30000000-0000-4000-8000-000000003001',
  '30000000-0000-4000-8000-000000003020',
  10, 'google/gemini-3.5-flash-lite', 'chat', 'reserved', now() - interval '1 minute'
from (values
  ('30000000-0000-4000-8000-000000003044'),
  ('30000000-0000-4000-8000-000000003045'),
  ('30000000-0000-4000-8000-000000003046'),
  ('30000000-0000-4000-8000-000000003047'),
  ('30000000-0000-4000-8000-000000003048')
) as fixture(reservation_id);

insert into private.ai_studio_runs (
  id, request_id, ws_id, actor_id, model_id, feature, reservation_id,
  reserved_credits, status, metadata
)
select fixture.run_id::uuid, 'meet-attendee:expiry:actor:' || fixture.run_id,
  '30000000-0000-4000-8000-000000003010', '30000000-0000-4000-8000-000000003001',
  'google/gemini-3.5-flash-lite', 'chat', fixture.reservation_id::uuid,
  10, 'running', fixture.metadata::jsonb
from (values
  ('30000000-0000-4000-8000-000000003054', '30000000-0000-4000-8000-000000003044',
    '{"provider_dispatched":true,"meet_room_step_pending":true}'),
  ('30000000-0000-4000-8000-000000003055', '30000000-0000-4000-8000-000000003045',
    '{}'),
  ('30000000-0000-4000-8000-000000003056', '30000000-0000-4000-8000-000000003046',
    '{"provider_dispatched":true,"meet_room_step_pending":false,"meet_room_observed_usage":{"inputTokens":100,"outputTokens":20,"searchCount":0}}'),
  ('30000000-0000-4000-8000-000000003057', '30000000-0000-4000-8000-000000003047',
    '{"provider_dispatched":true,"meet_room_settlement":{"runId":"30000000-0000-4000-8000-000000003057","status":"succeeded","actualCredits":2,"inputTokens":"invalid"}}'),
  ('30000000-0000-4000-8000-000000003058', '30000000-0000-4000-8000-000000003048',
    '{"provider_dispatched":true,"meet_room_settlement":{"runId":"30000000-0000-4000-8000-000000003058","status":"succeeded","actualCredits":11}}')
) as fixture(run_id, reservation_id, metadata);

set local role service_role;
select public._release_expired_ai_credit_reservations(
  '30000000-0000-4000-8000-000000003020'
);
reset role;

select results_eq(
  $$select status, billed_credits, metadata ->> 'usage_source'
    from private.ai_studio_runs where id = '30000000-0000-4000-8000-000000003054'$$,
  $$values ('failed'::text, 10::numeric, 'unpriced_partial'::text)$$,
  'an interrupted dispatched run with no receipt consumes the full hold'
);
select results_eq(
  $$select run.status, run.billed_credits, reservation.status
    from private.ai_studio_runs as run join private.ai_credit_reservations as reservation
      on reservation.id = run.reservation_id
    where run.id = '30000000-0000-4000-8000-000000003055'$$,
  $$values ('aborted'::text, 0::numeric, 'expired'::text)$$,
  'expiry refunds a never-dispatched hold'
);
select results_eq(
  $$select input_tokens, output_tokens, metadata ->> 'usage_source'
    from private.ai_studio_runs where id = '30000000-0000-4000-8000-000000003056'$$,
  $$values (100::integer, 20::integer, 'observed_partial'::text)$$,
  'expiry recovers validated usage staged before pricing'
);
select is(
  (select total_used from public.workspace_ai_credit_balances
    where id = '30000000-0000-4000-8000-000000003020'),
  37::numeric + (
    select billed_credits from private.ai_studio_runs
    where id = '30000000-0000-4000-8000-000000003056'
  ),
  'only unused and unconsumed credits are refunded'
);

create temporary table late_stage_count as
with late as (
  update private.ai_studio_runs
  set metadata = '{"meet_room_settlement":{"runId":"30000000-0000-4000-8000-000000003054","status":"succeeded","actualCredits":2}}'
  where id = '30000000-0000-4000-8000-000000003054'
    and status in ('reserved', 'running')
    and metadata -> 'meet_room_settlement' is null
  returning id
)
select count(*) as staged from late;

select public._release_expired_ai_credit_reservations(
  '30000000-0000-4000-8000-000000003020'
);
select is((select staged from late_stage_count), 0::bigint,
  'late finalization cannot overwrite the terminal full-hold receipt');
select is(
  (select count(*) from public.ai_credit_transactions
    where metadata ->> 'run_id' = '30000000-0000-4000-8000-000000003054'),
  1::bigint,
  'late staging and a repeated sweep cannot charge the same run twice'
);


select results_eq(
  $$select status, billed_credits, metadata ->> 'usage_source'
    from private.ai_studio_runs where id = '30000000-0000-4000-8000-000000003057'$$,
  $$values ('failed'::text, 10::numeric, 'unpriced_partial'::text)$$,
  'a dispatched run with unparseable receipt usage consumes the hold'
);
select results_eq(
  $$select status, billed_credits, metadata ->> 'usage_source'
    from private.ai_studio_runs where id = '30000000-0000-4000-8000-000000003058'$$,
  $$values ('failed'::text, 10::numeric, 'unpriced_partial'::text)$$,
  'a rejected receipt falls back to the full dispatched hold'
);

select ok(
  has_function_privilege('service_role', 'private.meet_attendee_settlement_capability()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.meet_attendee_settlement_capability()', 'EXECUTE')
  and not has_function_privilege('anon', 'private.meet_attendee_settlement_capability()', 'EXECUTE'),
  'only the backend role can probe the attendee settlement capability'
);

set local role service_role;
select is(
  private.meet_attendee_settlement_capability(),
  'attendee-settlement-v2',
  'the recovery sweep publishes the version required for attendee dispatch'
);
reset role;
-- Six private holds share the balance with the attendee fixtures.
update public.workspace_ai_credit_balances
set total_used = total_used + 60
where id = '30000000-0000-4000-8000-000000003020';

insert into private.ai_credit_reservations (
  id, ws_id, user_id, balance_id, amount, model_id, feature, status, expires_at
)
select ('30000000-0000-4000-8000-00000000306' || n)::uuid,
  '30000000-0000-4000-8000-000000003010',
  '30000000-0000-4000-8000-000000003001',
  '30000000-0000-4000-8000-000000003020',
  10, 'google/gemini-3.5-flash-lite', 'chat', 'reserved', now() - interval '1 minute'
from generate_series(1, 6) n;

insert into private.ai_studio_runs (
  id, request_id, ws_id, actor_id, model_id, feature, reservation_id,
  reserved_credits, status, metadata
)
select ('30000000-0000-4000-8000-00000000307' || n)::uuid,
  'meet-private:expiry:actor:' || n,
  '30000000-0000-4000-8000-000000003010',
  '30000000-0000-4000-8000-000000003001',
  'google/gemini-3.5-flash-lite', 'chat',
  ('30000000-0000-4000-8000-00000000306' || n)::uuid,
  10, 'running', case n
    when 1 then '{"provider_dispatched":true,"meet_room_settlement":{"runId":"30000000-0000-4000-8000-000000003071","status":"failed","actualCredits":3,"usageSource":"observed_partial"}}'::jsonb
    when 2 then '{"provider_dispatched":true,"meet_room_step_pending":true,"meet_room_observed_usage":{"inputTokens":200,"outputTokens":40,"searchCount":0}}'::jsonb
    when 4 then '{"provider_dispatched":true,"meet_room_step_pending":false,"meet_room_observed_usage":{"inputTokens":100,"outputTokens":20,"searchCount":0}}'::jsonb
    when 5 then '{"provider_dispatched":true,"meet_room_settlement":{"runId":"30000000-0000-4000-8000-000000003075","status":"failed","actualCredits":2,"inputTokens":2147483648}}'::jsonb
    when 6 then '{"provider_dispatched":true,"meet_room_settlement":{"runId":"30000000-0000-4000-8000-000000003076","status":"failed","actualCredits":-1}}'::jsonb
    else '{}'::jsonb
  end
from generate_series(1, 6) n;

select public._release_expired_ai_credit_reservations('30000000-0000-4000-8000-000000003020');

select results_eq(
  $$select status, billed_credits from private.ai_studio_runs where request_id = 'meet-private:expiry:actor:1'$$,
  $$values ('failed'::text, 3::numeric)$$,
  'the sweep charges a private staged receipt'
);
select results_eq(
  $$select status, billed_credits from private.ai_studio_runs where request_id = 'meet-private:expiry:actor:2'$$,
  $$values ('failed'::text, 10::numeric)$$,
  'expiry charges the full JSON hold after a Worker crash during a dispatched step'
);
select is(
  (select status from private.ai_credit_reservations where id = '30000000-0000-4000-8000-000000003063'),
  'expired',
  'a private run that never dispatched releases its reservation'
);
select public._release_expired_ai_credit_reservations('30000000-0000-4000-8000-000000003020');
select results_eq(
  $$select input_tokens, output_tokens, metadata ->> 'usage_source'
    from private.ai_studio_runs where id = '30000000-0000-4000-8000-000000003074'$$,
  $$values (100::integer, 20::integer, 'observed_partial'::text)$$,
  'private expiry prices the durable checkpoint before any refund'
);
select lives_ok(
  $$select private.settle_ai_studio_run(
    p_run_id => '30000000-0000-4000-8000-000000003071',
    p_status => 'failed', p_actual_credits => 3
  )$$,
  'normal settlement can retry the run after the sweep'
);
select is(
  (select count(*) from public.ai_credit_transactions where metadata ->> 'run_id' = '30000000-0000-4000-8000-000000003071'),
  1::bigint,
  'the sweep and the normal path debit the same private run once'
);

select results_eq(
  $$select status, billed_credits from private.ai_studio_runs where request_id = 'meet-private:expiry:actor:5'$$,
  $$values ('failed'::text, 10::numeric)$$,
  'private receipt conversion failure consumes the full dispatched hold'
);
select results_eq(
  $$select status, billed_credits from private.ai_studio_runs where request_id = 'meet-private:expiry:actor:6'$$,
  $$values ('failed'::text, 10::numeric)$$,
  'private receipt settlement rejection consumes the full dispatched hold'
);

select ok(
  has_function_privilege('service_role', 'private.meet_private_settlement_capability()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.meet_private_settlement_capability()', 'EXECUTE')
  and not has_function_privilege('anon', 'private.meet_private_settlement_capability()', 'EXECUTE'),
  'only the backend role can probe private settlement recovery'
);

set local role service_role;
select is(
  private.meet_private_settlement_capability(),
  'private-settlement-v1',
  'the private sweep publishes the capability version required for streaming'
);
reset role;

select ok(
  not (select prosecdef from pg_proc where oid = 'private.settle_meet_attendee_receipt(uuid,boolean)'::regprocedure)
  and has_function_privilege('service_role', 'private.settle_meet_attendee_receipt(uuid,boolean)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.settle_meet_attendee_receipt(uuid,boolean)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.settle_meet_attendee_receipt(uuid,boolean)', 'EXECUTE'),
  'the shared settlement helper preserves invoker privileges and backend-only execution'
);

select ok(
  not (select prosecdef from pg_proc where oid = 'private.settle_staged_meet_attendee_receipt()'::regprocedure)
  and not has_function_privilege('service_role', 'private.settle_staged_meet_attendee_receipt()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.settle_staged_meet_attendee_receipt()', 'EXECUTE')
  and not has_function_privilege('anon', 'private.settle_staged_meet_attendee_receipt()', 'EXECUTE'),
  'the settlement trigger preserves invoker privileges and disallows direct execution'
);

select * from finish();

rollback;
