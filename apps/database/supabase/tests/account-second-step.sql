begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);

-- Accounts are created by the auth server role, which seeds platform roles through create_user_profile.
do $assume$
begin
  if coalesce(nullif(current_setting('role'), 'none'), session_user::text)
       in ('postgres', 'supabase_auth_admin') then
    return;
  end if;
  if pg_has_role(session_user, 'supabase_auth_admin', 'SET') then
    perform set_config('role', 'supabase_auth_admin', true);
  end if;
end
$assume$;
insert into auth.users (id, aud, role, email, raw_app_meta_data, created_at, updated_at) values
  ('00000000-0000-4000-8000-00000000a201', 'authenticated', 'authenticated', 'second-step-app@tuturuuu.com', '{}', now(), now()),
  ('00000000-0000-4000-8000-00000000a202', 'authenticated', 'authenticated', 'second-step-none@tuturuuu.com', '{}', now(), now()),
  ('00000000-0000-4000-8000-00000000a203', 'authenticated', 'authenticated', 'second-step-half@tuturuuu.com', '{}', now(), now()),
  ('00000000-0000-4000-8000-00000000a204', 'authenticated', 'authenticated', 'second-step-phone@tuturuuu.com', '{}', now(), now());
reset role;
insert into public.users (id)
select ('00000000-0000-4000-8000-00000000a20' || n)::uuid from generate_series(1, 4) as n
on conflict do nothing;
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values
  ('00000000-0000-4000-8000-00000000a211', '00000000-0000-4000-8000-00000000a201', 'totp', 'verified', now(), now()),
  ('00000000-0000-4000-8000-00000000a213', '00000000-0000-4000-8000-00000000a203', 'totp', 'unverified', now(), now()),
  ('00000000-0000-4000-8000-00000000a214', '00000000-0000-4000-8000-00000000a204', 'phone', 'verified', now(), now());

create function pg_temp.sign_in(account integer, aal text, session_id text default 'session-1') returns void
language sql as $$
  select set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
    'sub', '00000000-0000-4000-8000-00000000a20' || account,
    'role', 'authenticated', 'aal', aal, 'session_id', session_id))::text, true)
$$;
create function pg_temp.own_profiles(account integer) returns bigint
language plpgsql as $$
declare seen bigint;
begin
  set local role authenticated;
  select count(*) into seen from public.users
  where id = ('00000000-0000-4000-8000-00000000a20' || account)::uuid;
  reset role;
  return seen;
end
$$;

-- An authenticator app and a session without the second step.
select pg_temp.sign_in(1, 'aal1');
select ok(not public.account_required_mfa_satisfied(), 'The first step alone is not enough with an authenticator app');
select is(pg_temp.own_profiles(1), 0::bigint, 'Rows stay closed until the second step');
select throws_ok('select public.check_account_request()', '42501', 'MFA verification required', 'Requests stay closed until the second step');
select pg_temp.sign_in(1, null);
select ok(not public.account_required_mfa_satisfied(), 'A session without an assurance level is not enough');

-- The second step.
select pg_temp.sign_in(1, 'aal2');
select ok(public.account_required_mfa_satisfied(), 'The second step is enough');
select is(pg_temp.own_profiles(1), 1::bigint, 'Rows open after the second step');

-- Accounts without a confirmed authenticator app.
select pg_temp.sign_in(2, 'aal1');
select ok(public.account_required_mfa_satisfied(), 'Without an authenticator app nothing changes');
select is(pg_temp.own_profiles(2), 1::bigint, 'Rows stay open without an authenticator app');
select pg_temp.sign_in(3, 'aal1');
select ok(public.account_required_mfa_satisfied(), 'A half-added authenticator app changes nothing');
select is(pg_temp.own_profiles(3), 1::bigint, 'Rows stay open with a half-added authenticator app');
select pg_temp.sign_in(4, 'aal1');
select ok(public.account_required_mfa_satisfied(), 'Another kind of factor changes nothing');

-- An approval on the phone, for exactly one session and until it ends.
insert into public.qr_login_challenges (id, secret_hash, status, approved_at, consumed_at, approver_user_id, request_metadata, approval_metadata)
values ('00000000-0000-4000-8000-00000000a221', 'second-step-test', 'consumed', now(), now(), '00000000-0000-4000-8000-00000000a201',
  '{"kind":"mfa_mobile_approval","requesterSessionId":"session-1"}',
  jsonb_build_object('approverSessionId', 'session-1', 'mobileMfaValidUntil', now() + interval '5 minutes'));
select pg_temp.sign_in(1, 'aal1');
select ok(public.account_required_mfa_satisfied(), 'An approval on the phone is enough');
select is(pg_temp.own_profiles(1), 1::bigint, 'Rows open after an approval on the phone');
select pg_temp.sign_in(1, 'aal1', 'session-2');
select ok(not public.account_required_mfa_satisfied(), 'Another session cannot use the approval');
select pg_temp.sign_in(1, 'aal1', null);
select ok(not public.account_required_mfa_satisfied(), 'A session without an id cannot use the approval');
select pg_temp.sign_in(1, 'aal1');

create function pg_temp.with_approval(change text) returns boolean
language plpgsql as $$
declare answer boolean;
begin
  begin
    execute 'update public.qr_login_challenges set ' || change || ' where id = ''00000000-0000-4000-8000-00000000a221''';
    answer := public.account_required_mfa_satisfied();
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then
    return answer;
  end;
end
$$;
select is(pg_temp.with_approval('status = status'), true, 'The unchanged approval counts');
select is(pg_temp.with_approval('request_metadata = request_metadata || ''{"requesterSessionId":"session-2"}'''), false, 'An approval asked for by another session does not count');
select is(pg_temp.with_approval('approval_metadata = approval_metadata || ''{"approverSessionId":"session-2"}'''), false, 'An approval used by another session does not count');
select is(pg_temp.with_approval('approval_metadata = approval_metadata || jsonb_build_object(''mobileMfaValidUntil'', now() - interval ''1 second'')'), false, 'An approval that ran out does not count');
select is(pg_temp.with_approval('approval_metadata = approval_metadata || ''{"mobileMfaValidUntil":"later"}'''), false, 'An approval without a readable end does not count');
select is(pg_temp.with_approval('approved_at = now() + interval ''1 minute'''), false, 'An approval from the future does not count');
select is(pg_temp.with_approval('status = ''approved'', consumed_at = null'), false, 'An unused approval does not count');
select is(pg_temp.with_approval('request_metadata = request_metadata || ''{"kind":"login"}'''), false, 'Another kind of request does not count');
select is(pg_temp.with_approval('approver_user_id = ''00000000-0000-4000-8000-00000000a202'''), false, 'An approval by another account does not count');

-- Other callers.
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select ok(public.account_required_mfa_satisfied(), 'Visitors keep the ordinary rules');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select ok(public.account_required_mfa_satisfied(), 'The server keeps the ordinary rules');
select ok(not has_function_privilege('anon', 'public.account_required_mfa_satisfied()', 'EXECUTE'), 'Visitors cannot call the check');
select is((select proconfig from pg_proc where oid = 'public.account_required_mfa_satisfied()'::regprocedure),
  array['search_path=pg_catalog, pg_temp'], 'The check keeps its fixed search path');

select * from finish();
rollback;
