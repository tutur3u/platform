begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(5);

select ok(
  private.ai_internal_payer_allows_model(
    '00000000-0000-0000-0000-000000000000', 'google/gemini-3.5-flash-lite', 'generate'
  ),
  'root staff billing can admit the new Meet artifact model'
);

select ok(
  private.ai_internal_payer_allows_model(
    '00000000-0000-0000-0000-000000000000', 'google/gemini-3.1-flash-lite', 'generate'
  ),
  'the old model continues to work during a staggered rollout'
);

select is(
  private.ai_internal_payer_allows_model(
    '35350000-0000-4000-8000-000000000001', 'google/gemini-3.5-flash-lite', 'generate'
  ),
  false,
  'other workspaces cannot use the root payer exception'
);

select is(
  private.ai_internal_payer_allows_model(
    '00000000-0000-0000-0000-000000000000', 'google/gemini-3.5-flash-lite', 'chat'
  ),
  false,
  'the exception remains limited to the generate feature'
);

select is(
  has_function_privilege('authenticated', 'private.ai_internal_payer_allows_model(uuid,text,text)', 'EXECUTE'),
  false,
  'the internal allowance is unavailable to authenticated clients'
);

select * from finish();
rollback;
