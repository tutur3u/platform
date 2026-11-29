create or replace function private.ai_internal_payer_allows_model(
  p_ws_id uuid,
  p_model_id text,
  p_feature text
)
returns boolean
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(
    p_ws_id = '00000000-0000-0000-0000-000000000000'::uuid
      and p_model_id in (
        'google/gemini-3.1-flash-lite', 'gemini-3.1-flash-lite',
        'google/gemini-3.5-flash-lite', 'gemini-3.5-flash-lite'
      )
      and p_feature = 'generate',
    false
  );
$$;

comment on function private.ai_internal_payer_allows_model(uuid, text, text) is
  'Root payer allowance for the Meet artifact models during the Gemini 3.5 Flash Lite rollout.';

revoke all on function private.ai_internal_payer_allows_model(uuid, text, text)
  from public, anon, authenticated, authenticator;
grant execute on function private.ai_internal_payer_allows_model(uuid, text, text)
  to service_role;
