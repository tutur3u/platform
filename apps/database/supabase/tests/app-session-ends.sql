begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(51);
\set uid '00000000-0000-4000-8000-00000000e501'
\set other '00000000-0000-4000-8000-00000000e502'
\set live '00000000-0000-4000-8000-0000005ee501'
\set second '00000000-0000-4000-8000-0000005ee502'
\set third '00000000-0000-4000-8000-0000005ee503'
\set foreign '00000000-0000-4000-8000-0000005ee504'
insert into auth.users(id, email, email_confirmed_at, encrypted_password) values
(:'uid', 'session-ends@example.com', now(), 'first-hash'),
(:'other', 'session-ends-other@example.com', now(), 'other-hash');
insert into public.users(id) values (:'uid'), (:'other') on conflict do nothing;
insert into auth.sessions(id, user_id) values
(:'live', :'uid'), (:'second', :'uid'), (:'third', :'uid'), (:'foreign', :'other');

create function pg_temp.as_session(p_uid text, p_session text) returns void
language sql as $$
  select set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
    'sub', p_uid, 'session_id', p_session, 'role', 'authenticated'))::text, true);
$$;
create function pg_temp.as_server() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;
-- The written time, or null. Seconds are counted from it, not from now().
create function pg_temp.ended(p_uid text) returns timestamptz
language sql as $$
  select ended_at from private.app_session_ends where user_id = p_uid::uuid;
$$;
create function pg_temp.may_renew(p_uid text, p_seconds integer) returns boolean
language sql as $$
  select private.app_session_may_renew(
    p_uid::uuid, pg_temp.ended(p_uid) + make_interval(secs => p_seconds));
$$;
create temp table made (name text primary key, value text) on commit drop;
grant all on made to authenticated, service_role;

-- Who may touch it.
select ok(not exists (
  select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
  cross join unnest(array['select', 'insert', 'update', 'delete']) p
  where has_table_privilege(r, 'private.app_session_ends', p)
), 'no client role reads or writes the table');
select ok((select relrowsecurity and relforcerowsecurity from pg_class
  where oid = 'private.app_session_ends'::regclass), 'the table forces row security');
select ok(not exists (
  select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
  where has_function_privilege(r, 'private.end_app_sessions(uuid)', 'execute')
    or has_function_privilege(r, 'private.end_app_sessions_on_password_change()', 'execute')
), 'no client role ends sessions directly');
select ok(
  has_function_privilege('service_role', 'private.app_session_may_renew(uuid, timestamptz)', 'execute')
  and not has_function_privilege('anon', 'private.app_session_may_renew(uuid, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'private.app_session_may_renew(uuid, timestamptz)', 'execute'),
  'only the server asks whether a session may renew');

-- Both people have an unused handoff, a used one and a command line session.
select pg_temp.as_session(:'uid', :'second');
set local role authenticated;
insert into made values
  ('unused', public.generate_cross_app_token(:'uid'::uuid, 'web', 'tasks', 60)),
  ('used', public.generate_cross_app_token(:'uid'::uuid, 'web', 'tasks', 60)),
  ('expired', public.generate_cross_app_token(:'uid'::uuid, 'web', 'tasks', 60));
select isnt(public.validate_cross_app_token((select value from made where name = 'used'), 'tasks'),
  null, 'a handoff works before the end');
reset role;
select pg_temp.as_session(:'other', :'foreign');
set local role authenticated;
insert into made values
  ('foreign', public.generate_cross_app_token(:'other'::uuid, 'web', 'tasks', 60));
reset role;
select pg_temp.as_server();
insert into made values
  ('cli', private.cli_session_register(:'uid', 'one', 3600)::text),
  ('cli-2', private.cli_session_register(:'uid', 'two', 3600)::text),
  ('cli-foreign', private.cli_session_register(:'other', 'three', 3600)::text);

-- An ordinary sign-out ends nothing else.
delete from auth.sessions where id = :'third';
select is(pg_temp.ended(:'uid'), null, 'an ordinary sign-out writes nothing');
select ok(private.app_session_may_renew(:'uid', now()), 'app sessions still renew after an ordinary sign-out');
select is(private.cli_session_refresh(:'uid', (select value::uuid from made where name = 'cli'), 3600) ->> 'status',
  'active', 'command line sessions still renew after an ordinary sign-out');

-- A refused request ends nothing.
select pg_temp.as_session(:'other', :'foreign');
set local role authenticated;
select throws_ok(format('select public.revoke_user_session(%L, %L)', :'uid', :'second'),
  '42501', null, 'nobody ends a session of somebody else');
select throws_ok(format('select public.revoke_all_other_sessions(%L)', :'uid'),
  '42501', null, 'nobody ends all sessions of somebody else');
select throws_ok(format('select public.revoke_user_session(%L, %L)', :'other', :'second'),
  'P0001', null, 'a session of somebody else is not found');
reset role;
select is((select count(*) from private.app_session_ends), 0::bigint, 'refused requests write nothing');

-- "End session" for one session.
update private.cross_app_tokens set expires_at = now() - interval '1 second'
where token = (select value from made where name = 'expired');
select pg_temp.as_session(:'uid', :'live');
set local role authenticated;
select is(public.revoke_user_session(:'uid', :'second'), true, 'one session is ended');
reset role;
select isnt(pg_temp.ended(:'uid'), null, 'the end is written');
select ok(not private.app_session_may_renew(:'uid', now()), 'an app session from before the end is refused');
select ok(not pg_temp.may_renew(:'uid', 0), 'one from the same moment is refused');
select ok(not pg_temp.may_renew(:'uid', 120), 'one from two minutes later is refused');
select ok(pg_temp.may_renew(:'uid', 121), 'a later one renews');
select ok(not private.app_session_may_renew(:'uid', null), 'one without an issue time is refused');
select ok(not private.app_session_may_renew(null, now()), 'one without an account is refused');
select ok(private.app_session_may_renew(:'other', now()), 'other accounts are not affected');

select is((select count(*) from private.cli_sessions where user_id = :'uid' and revoked_at is null),
  0::bigint, 'every command line session of the account is revoked');
select is((select count(*) from private.cli_session_audit_events
  where user_id = :'uid' and event = 'session_revoke'),
  0::bigint, 'the audit log gets no line for it');
select pg_temp.as_server();
select is(private.cli_session_refresh(:'uid', (select value::uuid from made where name = 'cli'), 3600) ->> 'status',
  'inactive', 'a command line session from before the end does not renew');
select is(private.cli_remote_token_mint(:'uid', (select value::uuid from made where name = 'cli'),
  repeat('a', 64), 'host', 'label', null, 60, false, null) ->> 'status',
  'minter_inactive', 'and makes no login for another computer');
select is(private.cli_session_refresh(:'other', (select value::uuid from made where name = 'cli-foreign'), 3600) ->> 'status',
  'active', 'command line sessions of other accounts go on');

select is(public.validate_cross_app_token((select value from made where name = 'unused'), 'tasks'),
  null, 'an unused handoff from before the end is refused');
select is((select is_revoked from private.cross_app_tokens where token = (select value from made where name = 'used')),
  false, 'a used handoff keeps its record');
select is((select is_revoked from private.cross_app_tokens where token = (select value from made where name = 'expired')),
  false, 'an expired handoff is left alone');
select isnt(public.validate_cross_app_token((select value from made where name = 'foreign'), 'tasks'),
  null, 'handoffs of other accounts still work');

select pg_temp.as_session(:'uid', :'second');
set local role authenticated;
select throws_ok(format('select public.generate_cross_app_token(%L::uuid, ''web'', ''tasks'', 60)', :'uid'),
  '28000', null, 'the ended session gets no new handoff');
reset role;
select pg_temp.as_session(:'uid', :'live');
set local role authenticated;
insert into made values
  ('later', public.generate_cross_app_token(:'uid'::uuid, 'web', 'tasks', 60));
select isnt(public.validate_cross_app_token((select value from made where name = 'later'), 'tasks'),
  null, 'the session that is left gets a new handoff');
reset role;

-- "End all others", also when no other session is left.
update private.app_session_ends set ended_at = now() - interval '1 day' where user_id = :'uid';
select ok(private.app_session_may_renew(:'uid', now()), 'a day after an end, new app sessions renew');
set local role authenticated;
select is(public.revoke_all_other_sessions(:'uid'), 0, 'no other session is left to end');
reset role;
select ok(pg_temp.ended(:'uid') >= now(), 'the end is written all the same');
select is((select count(*) from auth.sessions where user_id = :'uid'), 1::bigint, 'the current session goes on');
select ok(exists (
  select 1 from pg_locks
  where locktype = 'advisory' and pid = pg_backend_pid() and mode = 'ExclusiveLock'
    and ((classid::bigint << 32) | objid::bigint)
      = hashtextextended('cross_app_live_session:' || :'uid', 0)
), 'an end holds the lock of its account alone until its transaction ends');

-- An earlier time never replaces a later one.
update private.app_session_ends set ended_at = now() + interval '1 hour' where user_id = :'uid';
select private.end_app_sessions(:'uid');
select is(pg_temp.ended(:'uid'), now() + interval '1 hour', 'a later end is kept');

-- A changed password, whoever changes it.
delete from private.app_session_ends;
update auth.users set encrypted_password = 'first-hash', updated_at = now() where id = :'uid';
select is(pg_temp.ended(:'uid'), null, 'the same password again ends nothing');
update auth.users set last_sign_in_at = now() where id = :'uid';
select is(pg_temp.ended(:'uid'), null, 'a sign-in ends nothing');
update auth.users set encrypted_password = 'second-hash' where id = :'uid';
select isnt(pg_temp.ended(:'uid'), null, 'a new password ends app sessions');
select is(pg_temp.ended(:'other'), null, 'and only for that account');
update auth.users set encrypted_password = null where id = :'other';
select isnt(pg_temp.ended(:'other'), null, 'a removed password counts too');

-- An encrypted password: stored anew at a sign-in, or really changed.
delete from private.app_session_ends;
update auth.users set encrypted_password = '{"key_id":"one"}', updated_at = now() where id = :'uid';
select is(pg_temp.ended(:'uid'), null, 'encrypting the stored password ends nothing');
update auth.users set encrypted_password = '{"key_id":"two"}', updated_at = now() where id = :'uid';
select is(pg_temp.ended(:'uid'), null, 'encrypting it with another key ends nothing');
update auth.users set encrypted_password = '{"key_id":"two","data":"new"}', confirmation_token = '' where id = :'uid';
select isnt(pg_temp.ended(:'uid'), null, 'a new password that is stored encrypted ends app sessions');

-- An account without a password: no value and an empty one mean the same.
update auth.users set encrypted_password = '' where id = :'uid';
delete from private.app_session_ends;
update auth.users set encrypted_password = null, confirmation_token = '' where id = :'uid';
select is(pg_temp.ended(:'uid'), null, 'an empty password that is removed ends nothing');
update auth.users set encrypted_password = '', confirmation_token = '' where id = :'uid';
select is(pg_temp.ended(:'uid'), null, 'an empty password in place of none ends nothing');
update auth.users set encrypted_password = 'third-hash' where id = :'uid';
select isnt(pg_temp.ended(:'uid'), null, 'a first password ends app sessions');
delete from private.app_session_ends;
update auth.users set encrypted_password = '' where id = :'uid';
select isnt(pg_temp.ended(:'uid'), null, 'a password that is emptied counts as removed');

-- The time goes with the account.
delete from auth.users where id = :'uid';
select is(pg_temp.ended(:'uid'), null, 'a deleted account leaves no time behind');

select * from finish();
rollback;
