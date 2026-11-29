-- Meet transcription model entitlement (#8460, D434): paid tiers carry the
-- Meet AI model, FREE does not, and the root workspace gets it only through
-- the internal staff-payer allowance for the 'generate' feature.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(24);

insert into public.users (id, display_name)
values ('84600000-0000-4000-8000-000000000001', 'Meet entitlement owner')
on conflict (id) do nothing;

insert into public.workspaces (id, name, creator_id, personal)
values
  ('84600000-0000-4000-8000-000000000010', 'Meet entitlement free',
   '84600000-0000-4000-8000-000000000001', false),
  ('84600000-0000-4000-8000-000000000011', 'Meet entitlement pro',
   '84600000-0000-4000-8000-000000000001', false),
  ('84600000-0000-4000-8000-000000000012', 'Meet entitlement plus',
   '84600000-0000-4000-8000-000000000001', false),
  ('00000000-0000-0000-0000-000000000000', 'Tuturuuu',
   '84600000-0000-4000-8000-000000000001', false)
on conflict (id) do nothing;

-- Root must resolve to FREE here, as it does without a subscription.
update public.workspace_subscriptions set status = 'canceled'
where ws_id = '00000000-0000-0000-0000-000000000000';

insert into private.workspace_subscription_products (id, tier, pricing_model, name)
values
  ('84600000-0000-4000-8000-000000000019', 'PRO', 'seat_based', 'Meet entitlement Pro'),
  ('84600000-0000-4000-8000-000000000018', 'PLUS', 'seat_based', 'Meet entitlement Plus');
insert into public.workspace_subscriptions (ws_id, polar_subscription_id, product_id, seat_count, status)
values ('84600000-0000-4000-8000-000000000011', 'meet-entitlement-pro',
        '84600000-0000-4000-8000-000000000019', 1, 'active'),
       ('84600000-0000-4000-8000-000000000012', 'meet-entitlement-plus',
        '84600000-0000-4000-8000-000000000018', 1, 'active');

select is(
  public._resolve_workspace_tier('00000000-0000-0000-0000-000000000000')::text,
  'FREE',
  'root without a subscription resolves to FREE'
);

select is(
  (select count(*)::int from public.ai_credit_plan_allocations
    where is_active
      and tier in ('PLUS', 'PRO', 'ENTERPRISE')
      and coalesce(array_length(allowed_models, 1), 0) > 0
      and not ('google/gemini-3.1-flash-lite' = any(allowed_models))),
  0,
  'every restricted paid allocation carries the Meet AI model'
);

-- FREE restricts models without the Meet AI model and disables generate;
-- PRO restricts models to the Meet AI model.
update public.ai_credit_plan_allocations
set allowed_models = array['google/gemini-2.5-flash'],
    default_language_model = null, default_image_model = null,
    daily_limit = null, max_requests_per_day = null
where tier = 'FREE' and is_active;
update public.ai_credit_plan_allocations
set allowed_models = array['google/gemini-3.1-flash-lite'],
    default_language_model = null, default_image_model = null,
    daily_limit = null, max_requests_per_day = null
where tier in ('PRO', 'PLUS') and is_active;
insert into public.ai_credit_feature_access (tier, feature, enabled, max_requests_per_day)
values ('FREE', 'generate', false, null)
on conflict (tier, feature) do update set enabled = false;

-- Funded wallets, so only the plan gates decide.
do $$
begin
  perform public.get_or_create_credit_balance('84600000-0000-4000-8000-000000000010', null);
  perform public.get_or_create_credit_balance('84600000-0000-4000-8000-000000000011', null);
  perform public.get_or_create_credit_balance('84600000-0000-4000-8000-000000000012', null);
  perform public.get_or_create_credit_balance('00000000-0000-0000-0000-000000000000', null);
end;
$$;
update public.workspace_ai_credit_balances
set total_allocated = 100000, total_used = 0, bonus_credits = 0
where ws_id in (
  '84600000-0000-4000-8000-000000000010',
  '84600000-0000-4000-8000-000000000011',
  '84600000-0000-4000-8000-000000000012',
  '00000000-0000-0000-0000-000000000000'
) and period_start = date_trunc('month', now());

create function pg_temp.allowance(p_ws uuid, p_model text, p_feature text)
returns table (allowed boolean, error_code text)
language sql as $$
  select c.allowed, c.error_code
  from public.check_ai_credit_allowance(p_ws, p_model, p_feature, null, null) c;
$$;

select is(
  (select error_code from pg_temp.allowance(
    '84600000-0000-4000-8000-000000000010', 'google/gemini-3.1-flash-lite', 'generate')),
  'MODEL_NOT_ALLOWED',
  'a FREE workspace is denied the Meet AI model'
);

select is(
  (select allowed from pg_temp.allowance(
    '84600000-0000-4000-8000-000000000011', 'google/gemini-3.1-flash-lite', 'generate')),
  true,
  'a PRO workspace is allowed the Meet AI model'
);

select is(
  (select allowed from pg_temp.allowance(
    '00000000-0000-0000-0000-000000000000', 'google/gemini-3.1-flash-lite', 'generate')),
  true,
  'the root staff payer is allowed the Meet AI model for generate'
);

select is(
  (select error_code from pg_temp.allowance(
    '00000000-0000-0000-0000-000000000000', 'google/gemini-3.1-flash-lite', 'chat')),
  'MODEL_NOT_ALLOWED',
  'the root allowance covers only the generate feature'
);

select is(
  (select error_code from pg_temp.allowance(
    '00000000-0000-0000-0000-000000000000', 'google/gemini-3-pro', 'generate')),
  'MODEL_NOT_ALLOWED',
  'the root allowance covers only the Meet AI model'
);

select is(
  private.ai_internal_payer_allows_model(
    '84600000-0000-4000-8000-000000000010', 'google/gemini-3.1-flash-lite', 'generate'),
  false,
  'the internal allowance never applies outside root'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'private.ai_internal_payer_allows_model(uuid, text, text)',
    'execute'
  ) and not has_function_privilege(
    'anon',
    'private.ai_internal_payer_allows_model(uuid, text, text)',
    'execute'
  ),
  'clients cannot execute the internal allowance helper'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.check_ai_credit_allowance(uuid, text, text, integer, uuid)',
    'execute'
  ),
  'clients still cannot call the credit allowance check'
);

select ok(exists (
  select from private.ai_gateway_models
  where id = 'google/gemini-3.1-flash-lite' and is_enabled
), 'the Meet AI model is enabled by catalog migrations');

select ok((
  select cardinality(default_models) = 0 or 'google/gemini-3.1-flash-lite' = any(default_models)
  from private.ai_studio_global_settings where singleton
), 'AI Studio global policy admits the Meet AI model');

-- Exercise the migrated catalog rather than creating substitute model rows.
select results_eq(
  $$select id from private.ai_gateway_models where is_enabled
      and id in ('google/gemini-3.1-flash-lite', 'google/gemini-3.1-flash-live-preview')
    order by id$$,
  array['google/gemini-3.1-flash-lite', 'google/gemini-3.1-flash-live-preview'],
  'both first-party Meet models are enabled in the migrated catalog'
);
select ok(
  (select cardinality(default_models) = 0
    or 'google/gemini-3.1-flash-lite' = any(default_models)
    from private.ai_studio_global_settings where singleton),
  'an active Studio global allowlist includes the transcription model'
);

-- Cover the current Meet catalog and retain Gemini 3.1 coverage for rollout overlap.
select results_eq(
  $$select id from private.ai_gateway_models where is_enabled
      and id in ('google/gemini-3.1-flash-live-preview', 'google/gemini-3.5-flash-lite')
    order by id$$,
  array['google/gemini-3.1-flash-live-preview', 'google/gemini-3.5-flash-lite'],
  'the Live model and current Meet artifact model are enabled'
);
select ok(
  (select cardinality(default_models) = 0
    or 'google/gemini-3.5-flash-lite' = any(default_models)
    from private.ai_studio_global_settings where singleton),
  'an active Studio global allowlist includes the current Meet artifact model'
);

-- AI Studio reservation gate: first-party root use passes the plan gate,
-- an API key never inherits the internal allowance.
create temporary table studio_gate as
select
  private.ai_studio_model_allowed(
    '84600000-0000-4000-8000-000000000010', null, 'google/gemini-3.1-flash-lite'
  ) as free_ws,
  private.ai_studio_model_allowed(
    '84600000-0000-4000-8000-000000000011', null, 'google/gemini-3.1-flash-lite'
  ) as pro_ws,
  private.ai_studio_model_allowed(
    '00000000-0000-0000-0000-000000000000', null, 'google/gemini-3.1-flash-lite'
  ) as root_first_party,
  private.ai_studio_model_allowed(
    '00000000-0000-0000-0000-000000000000',
    '84600000-0000-4000-8000-0000000000ff',
    'google/gemini-3.1-flash-lite'
  ) as root_key;

select is((select free_ws from studio_gate), false,
  'the studio gate denies a FREE workspace the Meet AI model');
select is((select pro_ws from studio_gate), true,
  'the studio gate allows a PRO workspace the Meet AI model');
select is((select root_first_party from studio_gate), true,
  'first-party root use passes the studio plan gate');
select is((select root_key from studio_gate), false,
  'a root API key does not inherit the internal allowance');

create function pg_temp.chunk_run(p_ws uuid, p_request text)
returns table (success boolean, error_code text)
language sql as $$
  select r.success, r.error_code
  from private.begin_ai_studio_run(
    p_request, p_ws, '84600000-0000-4000-8000-000000000001', null,
    'google/gemini-3.1-flash-lite', 'generate', 1, p_request,
    '{"app":"meet","source":"meet_artifact","operation":"transcription"}'
  ) r;
$$;

select set_config('request.jwt.claim.role', 'service_role', true);
select is(
  (select error_code from pg_temp.chunk_run('84600000-0000-4000-8000-000000000010', 'meet-free')),
  'MODEL_NOT_ALLOWED', 'FREE cannot reserve a transcription chunk');
select ok(
  (select success from pg_temp.chunk_run('84600000-0000-4000-8000-000000000011', 'meet-pro')),
  'PRO can reserve a transcription chunk');
select ok(
  (select success from pg_temp.chunk_run('84600000-0000-4000-8000-000000000012', 'meet-plus')),
  'PLUS can reserve a transcription chunk');
select ok(
  (select success from pg_temp.chunk_run('00000000-0000-0000-0000-000000000000', 'meet-staff')),
  'the first-party staff payer can reserve a transcription chunk');

select * from finish();
rollback;
