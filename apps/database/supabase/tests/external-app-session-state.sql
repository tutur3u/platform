begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(10);

insert into auth.users (id, created_at) values ('71600000-0000-4000-8000-000000000001', now());
insert into auth.identities (provider_id, user_id, identity_data, provider)
values ('716-google', '71600000-0000-4000-8000-000000000001', '{"sub":"716-google"}', 'google');

create temp table fixture (provider text, session_id uuid);
insert into fixture values
  ('password', '71600000-0000-4000-8000-000000000011'),
  ('magiclink', '71600000-0000-4000-8000-000000000012'),
  ('oauth', '71600000-0000-4000-8000-000000000013');

insert into auth.sessions (id, user_id, created_at, updated_at)
select session_id, '71600000-0000-4000-8000-000000000001', now(), now() from fixture;
insert into auth.mfa_amr_claims (id, session_id, authentication_method, created_at, updated_at)
select gen_random_uuid(), session_id, provider, now(), now() from fixture;

select is(
  public.get_external_app_session_state('71600000-0000-4000-8000-000000000001', session_id)
    #>> '{authentication,provider}',
  provider,
  'AMR identifies the current ' || provider || ' session even with a linked Google identity'
)
from fixture where provider in ('password', 'magiclink');

select is(
  public.get_external_app_session_state('71600000-0000-4000-8000-000000000001', session_id)
    #>> '{authentication,provider}',
  null::text, 'OAuth without provider evidence does not attest a linked provider'
) from fixture where provider = 'oauth';

select public.record_external_app_google_login('71600000-0000-4000-8000-000000000001', session_id)
from fixture where provider = 'oauth';

select is(
  public.get_external_app_session_state('71600000-0000-4000-8000-000000000001', session_id)
    #>> '{authentication,provider}',
  'google', 'recorded Google authentication is scoped to the OAuth session'
) from fixture where provider = 'oauth';

select ok(not has_function_privilege('anon', 'public.get_external_app_session_state(uuid,uuid,uuid)', 'execute'),
  'anonymous callers cannot read origin sessions');
select ok(not has_function_privilege('authenticated', 'public.record_external_app_google_login(uuid,uuid)', 'execute'),
  'users cannot store provider evidence');
select ok(not has_function_privilege('authenticated', 'public.revoke_external_app_origin_session(uuid,uuid)', 'execute'),
  'users cannot call the external-app revocation RPC directly');

select ok(public.revoke_external_app_origin_session('71600000-0000-4000-8000-000000000001', session_id),
  'revocation deletes the exact origin session') from fixture where provider = 'oauth';
select is(
  public.get_external_app_session_state('71600000-0000-4000-8000-000000000001', session_id),
  null::jsonb, 'a revoked origin can no longer support an external session'
) from fixture where provider = 'oauth';
select ok(not public.revoke_external_app_origin_session('71600000-0000-4000-8000-000000000001', session_id),
  'repeated revocation is idempotent') from fixture where provider = 'oauth';

select * from finish();
rollback;
