begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);
-- RFC 7636 appendix B verifier and challenge.
\set verifier 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
\set challenge 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
\set uid '00000000-0000-4000-8000-00000000e401'
insert into auth.users(id, email, email_confirmed_at) values
(:'uid', 'desktop-target@example.com', now());
insert into public.users(id) values (:'uid') on conflict do nothing;
insert into auth.sessions(id, user_id) values (:'uid', :'uid');

select ok(private.cross_app_internal_app_names() @> array['desktop']::text[],
  'desktop is a code target');
select ok(
  private.cross_app_internal_app_names() @> array[
    'ai', 'apps', 'calendar', 'chat', 'cms', 'colab', 'contacts', 'docs',
    'docs-app', 'drive', 'finance', 'forms', 'git', 'hive', 'infra', 'inventory',
    'learn', 'lettin', 'mail', 'mastermind', 'meet', 'mind', 'mira', 'nova',
    'parley', 'pay', 'platform', 'qr', 'rewise', 'sheets', 'slides', 'storefront',
    'tanstack-web', 'tasks', 'teach', 'tools', 'track', 'whiteboards', 'wiki', 'workspace',
    'worlds'
  ]::text[],
  'every earlier target stays registered');
select is(
  cardinality(private.cross_app_internal_app_names()),
  (select count(distinct name)::int from unnest(private.cross_app_internal_app_names()) as name),
  'targets are unique');
select ok(
  private.cross_app_worker_only_target_names() @> array['desktop', 'mastermind', 'worlds']::text[],
  'desktop, mastermind and worlds need a challenge');
select ok(
  not has_function_privilege('anon', 'private.cross_app_internal_app_names()', 'execute')
  and not has_function_privilege('authenticated', 'private.cross_app_internal_app_names()', 'execute')
  and not has_function_privilege('anon', 'private.cross_app_worker_only_target_names()', 'execute')
  and not has_function_privilege('authenticated', 'private.cross_app_worker_only_target_names()', 'execute'),
  'both lists stay internal');

-- The fence is deferred: switching the constraint to immediate runs it, still
-- as the role that commits a PostgREST request.
set local role authenticated;
select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","role":"authenticated"}', :'uid', :'uid'), true);
select public.generate_cross_app_token(:'uid'::uuid, 'web', 'desktop', 60) as legacy4 \gset
select throws_ok($$set constraints all immediate$$, '42501',
  'Worker-only cross-app targets require a PKCE challenge',
  'a desktop code without a challenge is refused');
reset role;
delete from private.cross_app_tokens where token = :'legacy4';

set local role authenticated;
select public.generate_cross_app_token(:'uid'::uuid, 'web', 'desktop', 60, '{}'::jsonb) as legacy5 \gset
select throws_ok($$set constraints all immediate$$, '42501',
  'Worker-only cross-app targets require a PKCE challenge',
  'a desktop code with session data but no challenge is refused');
reset role;
delete from private.cross_app_tokens where token = :'legacy5';

set local role authenticated;
select public.generate_cross_app_token_pkce(:'uid'::uuid, 'web', 'desktop', 60, '{}'::jsonb, null, null) as fallback \gset
select throws_ok($$set constraints all immediate$$, '42501',
  'Worker-only cross-app targets require a PKCE challenge',
  'the PKCE call without a challenge is refused');
reset role;
delete from private.cross_app_tokens where token = :'fallback';

set local role authenticated;
select public.generate_cross_app_token_pkce(:'uid'::uuid, 'web', 'desktop', 60, '{}'::jsonb, :'challenge', 'S256') as bound \gset
select lives_ok($$set constraints all immediate$$,
  'a desktop code with a challenge is issued');
set constraints all deferred;
reset role;

select is_empty(
  format('select 1 from private.redeem_cross_app_token(%L, %L, null) r where r.user_id is not null', :'bound', 'desktop'),
  'the code is refused without its verifier');
select is_empty(
  format('select 1 from private.redeem_cross_app_token(%L, %L, %L) r where r.user_id is not null', :'bound', 'desktop', repeat('x', 43)),
  'the code is refused with another verifier');
select is_empty(
  format('select 1 from private.redeem_cross_app_token(%L, %L, %L) r where r.user_id is not null', :'bound', 'platform', :'verifier'),
  'the code is refused for another target');
select is(
  (select r.user_id from private.redeem_cross_app_token(:'bound', 'desktop', :'verifier') r),
  :'uid'::uuid,
  'after three refusals the right verifier still redeems the code');
select is_empty(
  format('select 1 from private.redeem_cross_app_token(%L, %L, %L) r where r.user_id is not null', :'bound', 'desktop', :'verifier'),
  'the code works once');

select * from finish();
rollback;
