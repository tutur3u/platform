begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- 01 has a password method, 02 to 04 are sign-ups in this transaction, 05 is an
-- older account without a method, 06 has no email, 07 an email in capitals,
-- 08 changed its email and kept its older GitHub method, 09 is a second account,
-- 10 has an unverified GitHub email. 08 and 10 get their first method, then their age.
create function pg_temp.id(n int) returns uuid language sql as
$$ select format('35500000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid $$;
insert into auth.users (id, email, created_at, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
select pg_temp.id(n), email, now() - age, now() - age, '{}', '{}'
from (values
    (1, 'link-owner@example.test', interval '30 days'),
    (2, 'link-new@example.test', interval '0'),
    (3, null, interval '0'),
    (4, 'hidden@privaterelay.appleid.com', interval '1 minute'),
    (5, 'link-bare@example.test', interval '30 days'),
    (6, null, interval '30 days'),
    (7, 'Link-Capitals@Example.test', interval '30 days'),
    (8, 'link-changed@example.test', interval '0'),
    (9, 'link-second@example.test', interval '30 days'),
    (10, 'link-unverified@example.test', interval '0')
) as account(n, email, age);

create function pg_temp.method(n int, method text, subject text, data jsonb) returns text language sql as $$
    select format('insert into auth.identities (id, user_id, provider_id, provider, identity_data)
        values (gen_random_uuid(), %L, %L, %L, %L::jsonb)',
        pg_temp.id(n), subject, method, jsonb_build_object('sub', subject) || data)
$$;
create function pg_temp.verified(email text) returns jsonb language sql as
$$ select jsonb_build_object('email', email, 'email_verified', true, 'custom_claims', '{"xms_edov":true}'::jsonb) $$;

select lives_ok(pg_temp.method(1, 'email', pg_temp.id(1)::text, '{"email":"link-owner@example.test","email_verified":true}'),
    'a password method needs no check');

-- A new account: no match needed, whatever the provider sends.
select lives_ok(pg_temp.method(2, 'google', 'new', '{"email":"link-new@example.test"}'),
    'first method of a new account');
select lives_ok(pg_temp.method(3, 'github', 'no-email', '{}'),
    'first method of a new account without an email');
select lives_ok(pg_temp.method(4, 'apple', 'hidden', pg_temp.verified('hidden@privaterelay.appleid.com')),
    'first method with a hidden Apple email, Auth clock one minute behind');
select throws_ok(pg_temp.method(2, 'github', 'new-other', pg_temp.verified('stranger@example.test')),
    '42501', 'A sign-in method needs the verified email of its account',
    'a new account''s second method has to match');

-- An existing account, for every provider we offer.
select throws_ok(pg_temp.method(1, provider, provider || '-' || label, data),
    '42501', 'A sign-in method needs the verified email of its account',
    provider || ' is refused with ' || label)
from unnest(array['google', 'apple', 'github', 'azure', 'a-later-provider']) as provider,
(values
    ('another email', pg_temp.verified('stranger@example.test')),
    ('another account''s email', pg_temp.verified('link-second@example.test')),
    ('no email', pg_temp.verified(null)),
    ('an empty email', pg_temp.verified('')),
    ('an unverified email', pg_temp.verified('link-owner@example.test') || '{"email_verified":false}'),
    ('no word on verification', pg_temp.verified('link-owner@example.test') - 'email_verified'),
    ('verification as text', pg_temp.verified('link-owner@example.test') || '{"email_verified":"true"}'),
    ('a longer email', pg_temp.verified('link-owner@example.test.example.org'))
) as refused(label, data);
select is((select count(*) from auth.identities where user_id = pg_temp.id(1)), 1::bigint,
    'a refusal leaves no method behind');
select lives_ok(pg_temp.method(1, provider, provider || '-same', pg_temp.verified('Link-Owner@example.test')),
    provider || ' joins with the account''s verified email')
from unnest(array['google', 'apple', 'github', 'azure', 'a-later-provider']) as provider;

-- An older account that has no method yet.
select throws_ok(pg_temp.method(5, 'google', 'bare-other', pg_temp.verified('stranger@example.test')),
    '42501', null, 'an older account without a method needs a match');
select lives_ok(pg_temp.method(5, 'google', 'bare-same', pg_temp.verified('link-bare@example.test')),
    'an older account without a method accepts its own email');
select throws_ok(pg_temp.method(6, 'google', 'nothing-to-match', pg_temp.verified('stranger@example.test')),
    '42501', null, 'an older account without an email accepts no method');
select lives_ok(pg_temp.method(7, 'google', 'capitals', pg_temp.verified('link-capitals@example.test')),
    'capital letters in the account''s email do not matter');

-- After a change of the account's email the older method stays usable.
select lives_ok(pg_temp.method(8, 'github', 'older', pg_temp.verified('link-former@example.test')), 'older method in place');
select lives_ok(pg_temp.method(10, 'github', 'older-unverified',
    '{"email":"link-claimed@example.test","email_verified":false}'), 'older unverified method in place');
update auth.users set created_at = now() - interval '30 days' where id in (pg_temp.id(8), pg_temp.id(10));
select lives_ok($$update auth.identities set identity_data = identity_data || '{"email":"elsewhere@example.test"}', last_sign_in_at = now()
    where provider = 'github' and provider_id = 'older'$$, 'a sign-in with an existing method is never checked');
select lives_ok($$update auth.identities set identity_data = identity_data || '{"email":"link-former@example.test"}'
    where provider = 'github' and provider_id = 'older'$$, 'and may change its email back');
select lives_ok(pg_temp.method(8, 'google', 'former', pg_temp.verified('link-former@example.test')),
    'a method may match the verified email of an existing method');
select throws_ok(pg_temp.method(10, 'google', 'claimed', pg_temp.verified('link-claimed@example.test')),
    '42501', null, 'an unverified email of an existing method does not count');
select throws_ok(pg_temp.method(10, 'google', 'someone-elses', pg_temp.verified('link-former@example.test')),
    '42501', null, 'the email of another account''s method does not count');

-- Company sign-in and phone keep Supabase Auth's own rules.
select lives_ok(pg_temp.method(9, 'sso:00000000-0000-4000-8000-000000000001', 'company', '{"email":"someone@company.example"}'),
    'company sign-in is not checked');
select lives_ok(pg_temp.method(9, 'phone', pg_temp.id(9)::text, '{"phone":"15550100"}'), 'phone is not checked');

-- Removing methods and accounts stays possible.
select lives_ok($$delete from auth.identities where provider = 'google' and provider_id = 'google-same'$$, 'a method can be removed');
select lives_ok(format('delete from auth.users where id = %L', pg_temp.id(1)), 'an account can be deleted');
select is((select count(*) from auth.identities where user_id = pg_temp.id(1)), 0::bigint, 'its methods go with it');

-- The function runs as its owner; nobody else may call it.
select ok((select prosecdef and pg_get_userbyid(proowner) = 'postgres' and proconfig @> array['search_path=pg_catalog, pg_temp']
    from pg_proc where oid = to_regprocedure('private.require_linked_method_email()')), 'owner and search path are fixed');
select ok(not has_function_privilege(role, 'private.require_linked_method_email()', 'execute'), role || ' cannot call the function')
from unnest(array['public', 'anon', 'authenticated', 'service_role']) as role;

select * from finish();
rollback;
