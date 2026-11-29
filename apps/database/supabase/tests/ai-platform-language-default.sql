begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(5);

select ok(
  exists (
    select 1
    from private.ai_gateway_models
    where id = 'google/gemini-3.5-flash-lite'
      and type = 'language'
      and is_enabled
      and input_price_per_token = 0.00000030
      and output_price_per_token = 0.00000250
      and search_price = 0.014
  ),
  'the platform language default is enabled at standard Gateway pricing'
);

select ok(
  exists (
    select 1
    from private.ai_studio_global_settings
    where singleton
      and preferred_model = 'google/gemini-3.5-flash-lite'
      and (cardinality(default_models) = 0 or preferred_model = any(default_models))
  ),
  'AI Studio selects and allows the platform language default'
);

select ok(
  exists (
    select 1 from public.ai_credit_plan_allocations
    where tier = 'FREE' and is_active
  ),
  'an active Free allocation exists'
);

select is_empty(
  $$
    select tier
    from public.ai_credit_plan_allocations
    where default_language_model is distinct from 'google/gemini-3.5-flash-lite'
       or (cardinality(allowed_models) > 0 and not (
         default_language_model = any(allowed_models)
       ))
  $$,
  'every allocation selects and allows the platform language default'
);

insert into public.users (id, display_name)
values ('35350000-0000-4000-8000-000000000002', 'Platform AI default tester');

insert into public.workspaces (id, name, creator_id, personal)
values ('35350000-0000-4000-8000-000000000001', 'Platform AI default test',
        '35350000-0000-4000-8000-000000000002', false);

select ok(
  private.ai_studio_model_allowed(
    '35350000-0000-4000-8000-000000000001',
    null,
    'google/gemini-3.5-flash-lite'
  ),
  'AI Studio admits the default for a workspace on Free'
);

select * from finish();
rollback;
