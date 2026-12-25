begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);
\set uid '00000000-0000-4000-8000-00000000e401'
\set other '00000000-0000-4000-8000-00000000e402'
\set live '00000000-0000-4000-8000-0000005ee401'
\set ended '00000000-0000-4000-8000-0000005ee409'
\set foreign '00000000-0000-4000-8000-0000005ee402'
\set expired '00000000-0000-4000-8000-0000005ee403'
insert into auth.users(id, email, email_confirmed_at) values
(:'uid', 'live-session@example.com', now()),
(:'other', 'live-session-other@example.com', now());
insert into public.users(id) values (:'uid'), (:'other') on conflict do nothing;
insert into auth.sessions(id, user_id, not_after) values
(:'live', :'uid', null),
(:'ended', :'uid', null),
(:'foreign', :'other', null),
(:'expired', :'uid', now() - interval '1 minute');

select ok(
  not has_function_privilege('anon', 'private.assert_cross_app_live_session(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.assert_cross_app_live_session(uuid)', 'execute')
  and not has_function_privilege('service_role', 'private.assert_cross_app_live_session(uuid)', 'execute'),
  'no client role calls the session check directly');

-- The three ways to ask for a handoff, as one signed-in person.
create function pg_temp.as_session(p_uid text, p_session text) returns void
language sql as $$
  select set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
    'sub', p_uid, 'session_id', p_session, 'role', 'authenticated'))::text, true);
$$;
\set four 'select public.generate_cross_app_token(''00000000-0000-4000-8000-00000000e401''::uuid, ''web'', ''tasks'', 60)'
\set five 'select public.generate_cross_app_token(''00000000-0000-4000-8000-00000000e401'', ''web'', ''tasks'', 60, ''{}''::jsonb)'
\set pkce 'select public.generate_cross_app_token_pkce(''00000000-0000-4000-8000-00000000e401'', ''web'', ''tasks'', 60, ''{}''::jsonb, ''E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'', ''S256'')'
\set fallback 'select public.generate_cross_app_token_pkce(''00000000-0000-4000-8000-00000000e401'', ''web'', ''tasks'', 60, ''{}''::jsonb, null, null)'

select pg_temp.as_session(:'uid', :'ended');
set local role authenticated;
select lives_ok(:'four', 'four arguments: a live session gets a handoff');
select lives_ok(:'five', 'five arguments: a live session gets a handoff');
select lives_ok(:'pkce', 'with a challenge: a live session gets a handoff');
select lives_ok(:'fallback', 'without a challenge: a live session gets a handoff');

-- The person ends that session. Its access token is still the same.
reset role;
delete from auth.sessions where id = :'ended';
set local role authenticated;
select throws_ok(:'four', '28000', 'Sign-in session has ended', 'four arguments: an ended session is refused');
select throws_ok(:'five', '28000', 'Sign-in session has ended', 'five arguments: an ended session is refused');
select throws_ok(:'pkce', '28000', 'Sign-in session has ended', 'with a challenge: an ended session is refused');
select throws_ok(:'fallback', '28000', 'Sign-in session has ended', 'without a challenge: an ended session is refused');

reset role;
select is((select count(*) from private.cross_app_tokens where user_id = :'uid'), 4::bigint,
  'refused requests store nothing');

select pg_temp.as_session(:'uid', :'live');
set local role authenticated;
select lives_ok(:'five', 'another session of the same person still gets a handoff');

reset role;
select pg_temp.as_session(:'uid', :'foreign');
set local role authenticated;
select throws_ok(:'four', '28000', null, 'four arguments: a session of somebody else does not count');
select throws_ok(:'five', '28000', null, 'five arguments: a session of somebody else does not count');
select throws_ok(:'pkce', '28000', null, 'with a challenge: a session of somebody else does not count');

reset role;
select pg_temp.as_session(:'uid', :'expired');
set local role authenticated;
select throws_ok(:'four', '28000', null, 'four arguments: a session past its end is refused');
select throws_ok(:'five', '28000', null, 'five arguments: a session past its end is refused');
select throws_ok(:'pkce', '28000', null, 'with a challenge: a session past its end is refused');

reset role;
select pg_temp.as_session(:'uid', null);
set local role authenticated;
select throws_ok(:'four', '28000', null, 'four arguments: a token without a session is refused');
select throws_ok(:'five', '28000', null, 'five arguments: a token without a session is refused');
select throws_ok(:'pkce', '28000', null, 'with a challenge: a token without a session is refused');

reset role;
select pg_temp.as_session(:'uid', 'not-a-session');
set local role authenticated;
select throws_ok(:'five', '28000', null, 'a malformed session id is refused with the same answer');

-- The caller check still comes first.
reset role;
select pg_temp.as_session(:'other', :'foreign');
set local role authenticated;
select throws_ok(:'five', '42501', 'Cannot generate cross-app token for another user',
  'nobody makes a handoff for somebody else');

-- Handoffs wait for work that ends sessions of the same account.
reset role;
select pg_temp.as_session(:'uid', :'live');
set local role authenticated;
select lives_ok(:'five', 'the session check can run twice in one transaction');
reset role;
select ok(exists (
  select 1 from pg_locks
  where locktype = 'advisory' and pid = pg_backend_pid() and mode = 'ShareLock'
    and ((classid::bigint << 32) | objid::bigint)
      = hashtextextended('cross_app_live_session:' || :'uid', 0)
), 'a handoff holds the shared lock of its account until its transaction ends');

select * from finish();
rollback;
