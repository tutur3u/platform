begin;

create extension if not exists pgtap with schema extensions;

set local search_path = public, extensions;

select plan(10);

insert into auth.users (id) values ('00000000-0000-0000-0000-00000000ca11'),('00000000-0000-0000-0000-00000000b0b0') on conflict do nothing;

-- A handoff needs a sign-in session that exists.
insert into auth.sessions (id, user_id)
values ('00000000-0000-0000-0000-00000005e511', '00000000-0000-0000-0000-00000000ca11');

insert into public.users (id)
values
  ('00000000-0000-0000-0000-00000000ca11'),
  ('00000000-0000-0000-0000-00000000b0b0')
on conflict (id) do nothing;

select ok(
  has_function_privilege(
    'authenticated',
    'public.generate_cross_app_token(uuid,text,text,integer)',
    'execute'
  ),
  'authenticated can execute the legacy cross-app token generator overload'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.generate_cross_app_token(uuid,text,text,integer,jsonb)',
    'execute'
  ),
  'authenticated can execute the session-data cross-app token generator overload'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.generate_cross_app_token(uuid,text,text,integer)',
    'execute'
  ),
  'anon cannot execute the legacy cross-app token generator overload'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.generate_cross_app_token(uuid,text,text,integer,jsonb)',
    'execute'
  ),
  'anon cannot execute the session-data cross-app token generator overload'
);

set local role authenticated;

select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', '00000000-0000-0000-0000-00000000ca11',
    'session_id', '00000000-0000-0000-0000-00000005e511',
    'role', 'authenticated'
  )::text,
  true
);

select lives_ok(
  $$
    select public.generate_cross_app_token(
      '00000000-0000-0000-0000-00000000ca11'::uuid,
      'web'::text,
      'learn'::text,
      300::integer
    )
  $$,
  'authenticated callers can mint legacy cross-app tokens for themselves'
);

select lives_ok(
  $$
    select public.generate_cross_app_token(
      '00000000-0000-0000-0000-00000000ca11',
      'web',
      'learn',
      300,
      null::jsonb
    )
  $$,
  'authenticated callers can mint session-data cross-app tokens for themselves'
);

select throws_ok(
  $$
    select public.generate_cross_app_token(
      '00000000-0000-0000-0000-00000000b0b0'::uuid,
      'web'::text,
      'learn'::text,
      300::integer
    )
  $$,
  '42501',
  'Cannot generate cross-app token for another user',
  'legacy overload rejects caller-supplied victim user IDs'
);

select throws_ok(
  $$
    select public.generate_cross_app_token(
      '00000000-0000-0000-0000-00000000b0b0',
      'web',
      'learn',
      300,
      null::jsonb
    )
  $$,
  '42501',
  'Cannot generate cross-app token for another user',
  'session-data overload rejects caller-supplied victim user IDs'
);

select throws_ok(
  $$
    select public.revoke_all_cross_app_tokens(
      '00000000-0000-0000-0000-00000000b0b0'
    )
  $$,
  '42501',
  'Cannot revoke cross-app tokens for another user',
  'token revocation is also bound to the authenticated caller'
);

reset role;

select is(
  (
    select count(*)::integer
    from private.cross_app_tokens
    where user_id = '00000000-0000-0000-0000-00000000b0b0'
      and target_app = 'learn'
  ),
  0,
  'forged victim cross-app token attempts do not insert token rows'
);

select * from finish();

rollback;
