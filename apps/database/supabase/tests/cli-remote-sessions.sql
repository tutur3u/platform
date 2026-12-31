begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(59);

insert into auth.users (id) values
  ('c1100000-0000-4000-8000-000000000001'),
  ('c1100000-0000-4000-8000-000000000002')
on conflict do nothing;

create temporary table t_ids (name text primary key, id uuid);

-- Grants: only the service role reaches the routines.
select ok(
  not has_schema_privilege(role_name, 'private', 'USAGE'),
  format('%s cannot use schema private', role_name)
)
from (values ('anon'), ('authenticated')) as roles(role_name);

select ok(
  has_function_privilege('service_role', signature, 'EXECUTE')
    and not has_function_privilege('anon', signature, 'EXECUTE')
    and not has_function_privilege('authenticated', signature, 'EXECUTE'),
  format('%s executes for service_role only', signature)
)
from (values
  ('private.cli_session_register(uuid, text, integer)'),
  ('private.cli_session_refresh(uuid, uuid, integer)'),
  ('private.cli_remote_token_mint(uuid, uuid, text, text, text, text[], integer, boolean, jsonb)'),
  ('private.cli_remote_token_exchange(text, integer)'),
  ('private.cli_session_list(uuid, uuid)'),
  ('private.cli_session_revoke(uuid, uuid, uuid)')
) as routines(signature);

select ok(
  not has_table_privilege(role_name, table_name, privilege_name),
  format('%s has no %s on %s', role_name, privilege_name, table_name)
)
from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
cross join (values
  ('private.cli_sessions'),
  ('private.cli_remote_login_tokens'),
  ('private.cli_session_audit_events')
) as tables(table_name)
cross join (values ('SELECT'), ('INSERT')) as privileges(privilege_name)
where role_name <> 'service_role' or privilege_name = 'SELECT';

select hasnt_column('private', 'cli_remote_login_tokens', 'token',
  'remote login tokens are stored as digests only');

set local request.jwt.claims = '{"role":"authenticated","sub":"c1100000-0000-4000-8000-000000000001"}';
select throws_ok(
  $$select private.cli_session_register('c1100000-0000-4000-8000-000000000001', 'x', 3600)$$,
  '42501', 'cli_session_denied',
  'a non-service JWT role is refused inside the definer'
);

set local request.jwt.claims = '{"role":"service_role"}';

insert into t_ids values ('minter', private.cli_session_register(
  'c1100000-0000-4000-8000-000000000001', 'M4', 7776000));
insert into t_ids values ('other_user', private.cli_session_register(
  'c1100000-0000-4000-8000-000000000002', 'Other', 7776000));

select is(
  (select origin from private.cli_sessions where id = (select id from t_ids where name = 'minter')),
  'interactive', 'browser logins register interactive sessions'
);

select throws_ok(
  $$select private.cli_remote_token_mint(
    'c1100000-0000-4000-8000-000000000001', (select id from t_ids where name = 'minter'),
    encode(sha256('ttl'::bytea), 'hex'), 'macbook1', 'Macbook1 via M4', null, 121, false, null)$$,
  '22023', 'cli_session_invalid_input', 'a TTL above 120 seconds is refused'
);

select throws_ok(
  $$insert into private.cli_remote_login_tokens (
      token_hash, user_id, minter_session_id, target_host, label, scopes,
      ai_consent_required, expires_at)
    values (encode(sha256('long'::bytea), 'hex'), 'c1100000-0000-4000-8000-000000000001',
      (select id from t_ids where name = 'minter'), 'macbook1', 'Macbook1', array['cli:access'],
      false, now() + interval '121 seconds')$$,
  '23514', null, 'the table refuses a token living longer than 120 seconds'
);

select is(
  private.cli_remote_token_mint(
    'c1100000-0000-4000-8000-000000000001', (select id from t_ids where name = 'minter'),
    encode(sha256('token-1'::bytea), 'hex'), 'macbook1', 'Macbook1 via M4', null, 120, false, null
  ) ->> 'status',
  'minted', 'an interactive session mints a remote login token'
);

select is(
  (select scopes from private.cli_remote_login_tokens where token_hash = encode(sha256('token-1'::bytea), 'hex')),
  array['cli:access'], 'an omitted scope list inherits the minter scopes'
);

create temporary table t_exchange as
select private.cli_remote_token_exchange(encode(sha256('token-1'::bytea), 'hex'), 7776000) as result;
insert into t_ids select 'remote', (result ->> 'sessionId')::uuid from t_exchange;

select is((select result ->> 'status' from t_exchange), 'exchanged', 'the first exchange succeeds');
select is(
  (select row(origin, minter_session_id, target_host, label)::text
   from private.cli_sessions where id = (select id from t_ids where name = 'remote')),
  row('remote', (select id from t_ids where name = 'minter'), 'macbook1', 'Macbook1 via M4')::text,
  'the exchange creates a fresh remote session bound to its minter and host'
);

select is(
  private.cli_remote_token_exchange(encode(sha256('token-1'::bytea), 'hex'), 7776000) ->> 'status',
  'replayed', 'a second exchange of the same token is rejected'
);
select is(
  (select revoked_reason from private.cli_sessions where id = (select id from t_ids where name = 'remote')),
  'replay', 'a replay revokes the session the token created'
);

select is(
  private.cli_remote_token_exchange(encode(sha256('never-minted'::bytea), 'hex'), 7776000) ->> 'status',
  'invalid', 'an unknown token is rejected'
);
select is(
  (select count(*)::integer from private.cli_session_audit_events where user_id is null),
  0, 'an unknown token writes no audit row'
);

select is(
  private.cli_remote_token_mint(
    'c1100000-0000-4000-8000-000000000001', (select id from t_ids where name = 'minter'),
    encode(sha256('token-expired'::bytea), 'hex'), 'macbook1', 'Macbook1 via M4', null, 60, false, null
  ) ->> 'status',
  'minted', 'a second token mints'
);
update private.cli_remote_login_tokens
set created_at = now() - interval '10 minutes', expires_at = now() - interval '9 minutes'
where token_hash = encode(sha256('token-expired'::bytea), 'hex');
select is(
  private.cli_remote_token_exchange(encode(sha256('token-expired'::bytea), 'hex'), 7776000) ->> 'status',
  'expired', 'an expired token is rejected'
);
select ok(
  (select consumed_at is null from private.cli_remote_login_tokens
   where token_hash = encode(sha256('token-expired'::bytea), 'hex')),
  'an expired token is never consumed'
);

-- A fresh remote session to probe chaining with.
select private.cli_remote_token_mint(
  'c1100000-0000-4000-8000-000000000001', (select id from t_ids where name = 'minter'),
  encode(sha256('token-2'::bytea), 'hex'), 'devbox', 'devbox via M4', null, 120, true, '{"verifiedAt": 1}'::jsonb);
insert into t_ids select 'remote2', (private.cli_remote_token_exchange(
  encode(sha256('token-2'::bytea), 'hex'), 7776000) ->> 'sessionId')::uuid;

select is(
  private.cli_remote_token_mint(
    'c1100000-0000-4000-8000-000000000001', (select id from t_ids where name = 'remote2'),
    encode(sha256('token-chain'::bytea), 'hex'), 'third', 'third via devbox', null, 120, false, null
  ) ->> 'status',
  'chaining_denied', 'a remote session cannot mint further remote sessions'
);

select is(
  private.cli_remote_token_mint(
    'c1100000-0000-4000-8000-000000000001', (select id from t_ids where name = 'minter'),
    encode(sha256('token-escalate'::bytea), 'hex'), 'macbook1', 'Macbook1 via M4',
    array['cli:access', 'cli:admin'], 120, false, null
  ) ->> 'status',
  'scope_escalation', 'a token cannot request a scope the minter lacks'
);

select is(
  private.cli_remote_token_mint(
    'c1100000-0000-4000-8000-000000000001', (select id from t_ids where name = 'other_user'),
    encode(sha256('token-foreign'::bytea), 'hex'), 'macbook1', 'Macbook1 via M4', null, 120, false, null
  ) ->> 'status',
  'minter_inactive', 'another user''s session cannot mint for this user'
);

-- Three tokens are minted so far this hour; two more reach the limit.
select is(
  array(select private.cli_remote_token_mint(
    'c1100000-0000-4000-8000-000000000001', (select id from t_ids where name = 'minter'),
    encode(sha256(('token-limit-' || n)::bytea), 'hex'), 'macbook1', 'Macbook1 via M4', null, 120, false, null
  ) ->> 'status' from generate_series(1, 3) as n order by n),
  array['minted', 'minted', 'rate_limited'], 'minting is limited to five tokens per user per hour'
);
select is(
  (select count(*)::integer from private.cli_remote_login_tokens
   where user_id = 'c1100000-0000-4000-8000-000000000001'),
  5, 'a rate-limited mint stores nothing'
);

-- Denied attempts stop adding audit rows at 20 per user per hour.
select private.cli_remote_token_mint(
  'c1100000-0000-4000-8000-000000000001', (select id from t_ids where name = 'minter'),
  encode(sha256(('token-flood-' || n)::bytea), 'hex'), 'macbook1', 'Macbook1 via M4', null, 120, false, null)
from generate_series(1, 30) as n;
select is(
  (select count(*)::integer from private.cli_session_audit_events
   where user_id = 'c1100000-0000-4000-8000-000000000001' and event = 'remote_token_mint'),
  20, 'mint attempts are capped at 20 audit rows per user per hour'
);

select is(
  private.cli_session_list('c1100000-0000-4000-8000-000000000001',
    (select id from t_ids where name = 'other_user')) ->> 'status',
  'actor_inactive', 'a foreign session cannot list this user''s sessions'
);
select is(
  (select jsonb_array_length(private.cli_session_list('c1100000-0000-4000-8000-000000000001',
    (select id from t_ids where name = 'minter')) -> 'sessions')),
  3, 'the list shows the minter and both remote sessions'
);
select is(
  (select item ->> 'label' from jsonb_array_elements(private.cli_session_list(
    'c1100000-0000-4000-8000-000000000001', (select id from t_ids where name = 'minter')
  ) -> 'sessions') as item where item ->> 'id' = (select id::text from t_ids where name = 'remote2')),
  'devbox via M4', 'the list carries the host label'
);

select is(
  private.cli_session_revoke('c1100000-0000-4000-8000-000000000001',
    (select id from t_ids where name = 'remote2'), (select id from t_ids where name = 'minter')) ->> 'status',
  'forbidden', 'a remote session cannot revoke another session'
);
select is(
  private.cli_session_revoke('c1100000-0000-4000-8000-000000000002',
    (select id from t_ids where name = 'other_user'), (select id from t_ids where name = 'remote2')) ->> 'status',
  'not_found', 'another user cannot revoke this session'
);
select is(
  private.cli_session_revoke('c1100000-0000-4000-8000-000000000001',
    (select id from t_ids where name = 'minter'), (select id from t_ids where name = 'remote2')) ->> 'status',
  'revoked', 'the minter revokes one remote session'
);
select is(
  private.cli_session_refresh('c1100000-0000-4000-8000-000000000001',
    (select id from t_ids where name = 'remote2'), 7776000) ->> 'status',
  'inactive', 'a revoked session cannot refresh'
);
select is(
  private.cli_session_list('c1100000-0000-4000-8000-000000000001',
    (select id from t_ids where name = 'remote2')) ->> 'status',
  'actor_inactive', 'a revoked session is not active'
);
select is(
  private.cli_session_list('c1100000-0000-4000-8000-000000000001', gen_random_uuid()) ->> 'status',
  'actor_inactive', 'an unknown session is not active'
);
select is(
  private.cli_session_refresh('c1100000-0000-4000-8000-000000000001',
    (select id from t_ids where name = 'minter'), 7776000) ->> 'status',
  'active', 'revoking a minted session leaves the minter active'
);

-- A token outstanding when its minter is revoked cannot be exchanged.
select is(
  private.cli_remote_token_mint(
    'c1100000-0000-4000-8000-000000000002', (select id from t_ids where name = 'other_user'),
    encode(sha256('token-orphan'::bytea), 'hex'), 'box', 'box via Other', null, 120, false, null
  ) ->> 'status',
  'minted', 'the second user mints a token'
);
select private.cli_session_revoke('c1100000-0000-4000-8000-000000000002',
  (select id from t_ids where name = 'other_user'), (select id from t_ids where name = 'other_user'));
select is(
  private.cli_remote_token_exchange(encode(sha256('token-orphan'::bytea), 'hex'), 7776000) ->> 'status',
  'minter_inactive', 'a revoked minter''s outstanding token is rejected'
);

select is(
  (select array_agg(outcome order by id) from private.cli_session_audit_events
   where user_id = 'c1100000-0000-4000-8000-000000000001' and event = 'remote_token_exchange'),
  array['exchanged', 'replayed', 'expired', 'exchanged'],
  'every exchange outcome is audited'
);

update private.cli_sessions
set created_at = now() - interval '10 minutes', expires_at = now() - interval '9 minutes'
where id = (select id from t_ids where name = 'minter');
select is(
  private.cli_session_list('c1100000-0000-4000-8000-000000000001',
    (select id from t_ids where name = 'minter')) ->> 'status',
  'actor_inactive', 'an expired session is not active'
);

select * from finish();
rollback;
