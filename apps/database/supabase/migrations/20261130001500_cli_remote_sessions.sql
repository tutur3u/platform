-- Registered CLI sessions, single-use remote login tokens and their audit log.
-- See apps/docs/reference/packages/cli-sessions.mdx.
--
-- Access model: every table lives in the private schema with RLS forced and
-- no policies. Only the service role may execute the routines below, and each
-- routine also refuses a request whose JWT role is not service_role. The web
-- routes authenticate the caller's CLI tokens before calling them.
--
-- Remote login tokens are stored as SHA-256 digests only. A token is
-- consumed by one atomic UPDATE, so a second exchange of the same token
-- always fails. Only an interactive session may mint, at most five tokens
-- per user per hour, and a minted session never holds a scope its minter
-- lacks.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.cli_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  label text not null
    check (label = btrim(label) and char_length(label) between 1 and 120
      and label !~ '[[:cntrl:]]'),
  origin text not null check (origin in ('interactive', 'remote')),
  minter_session_id uuid references private.cli_sessions (id)
    on delete set null,
  target_host text
    check (target_host is null or target_host ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,252}$'),
  scopes text[] not null
    check (cardinality(scopes) between 1 and 16 and array_position(scopes, null) is null),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_refreshed_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text
    check (revoked_reason in ('user', 'replay', 'exchange_rejected')),
  check (expires_at > created_at),
  check ((revoked_at is null) = (revoked_reason is null)),
  check (origin = 'interactive' or target_host is not null)
);

create index cli_sessions_user_idx
  on private.cli_sessions (user_id, created_at desc);
create index cli_sessions_minter_idx
  on private.cli_sessions (minter_session_id)
  where minter_session_id is not null;

create table private.cli_remote_login_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  minter_session_id uuid not null references private.cli_sessions (id)
    on delete cascade,
  target_host text not null
    check (target_host ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,252}$'),
  label text not null
    check (label = btrim(label) and char_length(label) between 1 and 120
      and label !~ '[[:cntrl:]]'),
  scopes text[] not null
    check (cardinality(scopes) between 1 and 16 and array_position(scopes, null) is null),
  ai_consent_required boolean not null,
  mfa jsonb check (mfa is null or jsonb_typeof(mfa) = 'object'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  consumed_session_id uuid references private.cli_sessions (id)
    on delete set null,
  check (expires_at > created_at and expires_at <= created_at + interval '120 seconds'),
  check (consumed_session_id is null or consumed_at is not null)
);

create index cli_remote_login_tokens_user_idx
  on private.cli_remote_login_tokens (user_id, created_at desc);
create index cli_remote_login_tokens_minter_idx
  on private.cli_remote_login_tokens (minter_session_id);
create index cli_remote_login_tokens_consumed_session_idx
  on private.cli_remote_login_tokens (consumed_session_id)
  where consumed_session_id is not null;

-- Secret-free: rows name sessions, hosts and outcomes, never a token.
create table private.cli_session_audit_events (
  id bigint generated always as identity primary key,
  event text not null check (event in (
    'session_registered', 'remote_token_mint', 'remote_token_exchange',
    'session_revoke'
  )),
  outcome text not null check (outcome ~ '^[a-z_]{1,40}$'),
  user_id uuid references auth.users (id) on delete cascade,
  actor_session_id uuid,
  session_id uuid,
  target_host text check (char_length(target_host) <= 253),
  label text check (char_length(label) <= 120),
  occurred_at timestamptz not null default now()
);

create index cli_session_audit_events_user_idx
  on private.cli_session_audit_events (user_id, occurred_at desc)
  where user_id is not null;

alter table private.cli_sessions enable row level security;
alter table private.cli_sessions force row level security;
alter table private.cli_remote_login_tokens enable row level security;
alter table private.cli_remote_login_tokens force row level security;
alter table private.cli_session_audit_events enable row level security;
alter table private.cli_session_audit_events force row level security;

revoke all on table private.cli_sessions,
  private.cli_remote_login_tokens,
  private.cli_session_audit_events
  from public, anon, authenticated, service_role;
revoke all on sequence private.cli_session_audit_events_id_seq
  from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
create function private.cli_session_require_service_role()
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $guard$
declare
  v_role text := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
begin
  if v_role is not null and v_role is distinct from 'service_role' then
    raise exception 'cli_session_denied' using errcode = '42501';
  end if;
end;
$guard$;

revoke all on function private.cli_session_require_service_role()
  from public, anon, authenticated;

-- Interactive sessions come from a browser-authenticated login.
create function private.cli_session_register(
  p_user_id uuid,
  p_label text,
  p_refresh_ttl_seconds integer
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $register$
declare
  v_id uuid;
begin
  perform private.cli_session_require_service_role();
  if p_user_id is null or p_label is null
    or p_refresh_ttl_seconds is null
    or p_refresh_ttl_seconds not between 60 and 34560000
  then
    raise exception 'cli_session_invalid_input' using errcode = '22023';
  end if;

  insert into private.cli_sessions (user_id, label, origin, scopes, expires_at)
  values (
    p_user_id, p_label, 'interactive', array['cli:access'],
    pg_catalog.now() + pg_catalog.make_interval(secs => p_refresh_ttl_seconds)
  )
  returning id into v_id;

  insert into private.cli_session_audit_events (event, outcome, user_id, session_id, label)
  values ('session_registered', 'interactive', p_user_id, v_id, p_label);

  return v_id;
end;
$register$;

-- Extends a session on refresh; revoked, expired or foreign sessions stop.
create function private.cli_session_refresh(
  p_user_id uuid,
  p_session_id uuid,
  p_refresh_ttl_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $refresh$
declare
  v_session private.cli_sessions%rowtype;
begin
  perform private.cli_session_require_service_role();
  if p_user_id is null or p_session_id is null
    or p_refresh_ttl_seconds is null
    or p_refresh_ttl_seconds not between 60 and 34560000
  then
    raise exception 'cli_session_invalid_input' using errcode = '22023';
  end if;

  update private.cli_sessions s
  set expires_at = pg_catalog.now() + pg_catalog.make_interval(secs => p_refresh_ttl_seconds),
      last_refreshed_at = pg_catalog.now()
  where s.id = p_session_id
    and s.user_id = p_user_id
    and s.revoked_at is null
    and s.expires_at > pg_catalog.now()
  returning s.* into v_session;

  if not found then
    return pg_catalog.jsonb_build_object('status', 'inactive');
  end if;

  return pg_catalog.jsonb_build_object(
    'status', 'active',
    'origin', v_session.origin,
    'label', v_session.label
  );
end;
$refresh$;

create function private.cli_remote_token_mint(
  p_user_id uuid,
  p_minter_session_id uuid,
  p_token_hash text,
  p_target_host text,
  p_label text,
  p_scopes text[],
  p_ttl_seconds integer,
  p_ai_consent_required boolean,
  p_mfa jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $mint$
declare
  v_hourly_limit constant integer := 5;
  -- Denied attempts are audited too; this bounds the rows one user can add.
  v_hourly_attempt_limit constant integer := 20;
  v_minter private.cli_sessions%rowtype;
  v_scopes text[];
  v_status text;
  v_expires_at timestamptz;
begin
  perform private.cli_session_require_service_role();
  if p_user_id is null or p_minter_session_id is null or p_token_hash is null
    or p_target_host is null or p_label is null
    or p_ai_consent_required is null
    or p_ttl_seconds is null or p_ttl_seconds not between 10 and 120
  then
    raise exception 'cli_session_invalid_input' using errcode = '22023';
  end if;

  -- Serialises one user's mints so the hourly count cannot be raced.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('cli_remote_token_mint:' || p_user_id::text, 0)
  );

  if (
    select pg_catalog.count(*)
    from private.cli_session_audit_events e
    where e.user_id = p_user_id
      and e.event = 'remote_token_mint'
      and e.occurred_at > pg_catalog.now() - interval '1 hour'
  ) >= v_hourly_attempt_limit then
    return pg_catalog.jsonb_build_object('status', 'rate_limited', 'expiresAt', null);
  end if;

  select s.* into v_minter
  from private.cli_sessions s
  where s.id = p_minter_session_id and s.user_id = p_user_id;

  v_scopes := coalesce(p_scopes, v_minter.scopes);

  if v_minter.id is null then
    v_status := 'minter_inactive';
  elsif v_minter.revoked_at is not null or v_minter.expires_at <= pg_catalog.now() then
    v_status := 'minter_inactive';
  elsif v_minter.origin is distinct from 'interactive' then
    v_status := 'chaining_denied';
  elsif v_scopes is null or pg_catalog.cardinality(v_scopes) = 0
    or not (v_scopes operator(pg_catalog.<@) v_minter.scopes)
  then
    v_status := 'scope_escalation';
  elsif (
    select pg_catalog.count(*)
    from private.cli_remote_login_tokens t
    where t.user_id = p_user_id
      and t.created_at > pg_catalog.now() - interval '1 hour'
  ) >= v_hourly_limit then
    v_status := 'rate_limited';
  else
    v_status := 'minted';
    v_expires_at := pg_catalog.now() + pg_catalog.make_interval(secs => p_ttl_seconds);
    insert into private.cli_remote_login_tokens (
      token_hash, user_id, minter_session_id, target_host, label, scopes,
      ai_consent_required, mfa, expires_at
    )
    values (
      p_token_hash, p_user_id, p_minter_session_id, p_target_host, p_label,
      v_scopes, p_ai_consent_required, p_mfa, v_expires_at
    );
  end if;

  insert into private.cli_session_audit_events (
    event, outcome, user_id, actor_session_id, target_host, label
  )
  values (
    'remote_token_mint', v_status, p_user_id, p_minter_session_id,
    pg_catalog.left(p_target_host, 253), pg_catalog.left(p_label, 120)
  );

  return pg_catalog.jsonb_build_object(
    'status', v_status,
    'expiresAt', v_expires_at
  );
end;
$mint$;

create function private.cli_remote_token_exchange(
  p_token_hash text,
  p_refresh_ttl_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $exchange$
declare
  v_token private.cli_remote_login_tokens%rowtype;
  v_minter private.cli_sessions%rowtype;
  v_session_id uuid;
begin
  perform private.cli_session_require_service_role();
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or p_refresh_ttl_seconds is null
    or p_refresh_ttl_seconds not between 60 and 34560000
  then
    raise exception 'cli_session_invalid_input' using errcode = '22023';
  end if;

  -- The single consume: only one caller can flip consumed_at.
  update private.cli_remote_login_tokens t
  set consumed_at = pg_catalog.now()
  where t.token_hash = p_token_hash
    and t.consumed_at is null
    and t.expires_at > pg_catalog.now()
  returning t.* into v_token;

  if not found then
    select t.* into v_token
    from private.cli_remote_login_tokens t
    where t.token_hash = p_token_hash;

    -- Unknown tokens come from unauthenticated callers; they write nothing.
    if v_token.token_hash is null then
      return pg_catalog.jsonb_build_object('status', 'invalid');
    end if;

    if v_token.consumed_at is not null then
      -- A replay means the token leaked: end the session it created.
      update private.cli_sessions s
      set revoked_at = pg_catalog.now(), revoked_reason = 'replay'
      where s.id = v_token.consumed_session_id and s.revoked_at is null;

      insert into private.cli_session_audit_events (
        event, outcome, user_id, actor_session_id, session_id, target_host, label
      )
      values (
        'remote_token_exchange', 'replayed', v_token.user_id,
        v_token.minter_session_id, v_token.consumed_session_id,
        v_token.target_host, v_token.label
      );
      return pg_catalog.jsonb_build_object('status', 'replayed');
    end if;

    insert into private.cli_session_audit_events (
      event, outcome, user_id, actor_session_id, target_host, label
    )
    values (
      'remote_token_exchange', 'expired', v_token.user_id,
      v_token.minter_session_id, v_token.target_host, v_token.label
    );
    return pg_catalog.jsonb_build_object('status', 'expired');
  end if;

  select s.* into v_minter
  from private.cli_sessions s
  where s.id = v_token.minter_session_id
    and s.user_id = v_token.user_id
    and s.revoked_at is null
    and s.expires_at > pg_catalog.now()
    and s.origin = 'interactive';

  if v_minter.id is null then
    insert into private.cli_session_audit_events (
      event, outcome, user_id, actor_session_id, target_host, label
    )
    values (
      'remote_token_exchange', 'minter_inactive', v_token.user_id,
      v_token.minter_session_id, v_token.target_host, v_token.label
    );
    return pg_catalog.jsonb_build_object('status', 'minter_inactive');
  end if;

  insert into private.cli_sessions (
    user_id, label, origin, minter_session_id, target_host, scopes, expires_at
  )
  values (
    v_token.user_id, v_token.label, 'remote', v_token.minter_session_id,
    v_token.target_host,
    -- Re-narrowed against the minter as it is now.
    array(
      select scope from pg_catalog.unnest(v_token.scopes) as scope
      where scope operator(pg_catalog.=) any (v_minter.scopes)
    ),
    pg_catalog.now() + pg_catalog.make_interval(secs => p_refresh_ttl_seconds)
  )
  returning id into v_session_id;

  update private.cli_remote_login_tokens t
  set consumed_session_id = v_session_id
  where t.token_hash = p_token_hash;

  insert into private.cli_session_audit_events (
    event, outcome, user_id, actor_session_id, session_id, target_host, label
  )
  values (
    'remote_token_exchange', 'exchanged', v_token.user_id,
    v_token.minter_session_id, v_session_id, v_token.target_host, v_token.label
  );

  return pg_catalog.jsonb_build_object(
    'status', 'exchanged',
    'sessionId', v_session_id,
    'userId', v_token.user_id,
    'label', v_token.label,
    'aiConsentRequired', v_token.ai_consent_required,
    'mfa', v_token.mfa
  );
end;
$exchange$;

-- Lists one user's unexpired sessions for an active caller session.
create function private.cli_session_list(
  p_user_id uuid,
  p_actor_session_id uuid
)
returns jsonb
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp
as $list$
begin
  perform private.cli_session_require_service_role();
  if p_user_id is null or p_actor_session_id is null then
    raise exception 'cli_session_invalid_input' using errcode = '22023';
  end if;

  if not exists (
    select 1 from private.cli_sessions s
    where s.id = p_actor_session_id
      and s.user_id = p_user_id
      and s.revoked_at is null
      and s.expires_at > pg_catalog.now()
  ) then
    return pg_catalog.jsonb_build_object('status', 'actor_inactive');
  end if;

  return pg_catalog.jsonb_build_object(
    'status', 'ok',
    'sessions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'label', s.label,
        'origin', s.origin,
        'targetHost', s.target_host,
        'minterSessionId', s.minter_session_id,
        'createdAt', s.created_at,
        'expiresAt', s.expires_at,
        'lastRefreshedAt', s.last_refreshed_at,
        'revokedAt', s.revoked_at
      ) order by s.created_at desc)
      from (
        select * from private.cli_sessions s
        where s.user_id = p_user_id and s.expires_at > pg_catalog.now()
        order by s.created_at desc
        limit 100
      ) s
    ), '[]'::jsonb)
  );
end;
$list$;

-- An interactive session may revoke any session of its user; a remote
-- session only itself. A null actor is the server rejecting an exchange.
create function private.cli_session_revoke(
  p_user_id uuid,
  p_actor_session_id uuid,
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $revoke$
declare
  v_actor private.cli_sessions%rowtype;
  v_target private.cli_sessions%rowtype;
  v_status text;
begin
  perform private.cli_session_require_service_role();
  if p_user_id is null or p_session_id is null then
    raise exception 'cli_session_invalid_input' using errcode = '22023';
  end if;

  if p_actor_session_id is not null then
    select s.* into v_actor
    from private.cli_sessions s
    where s.id = p_actor_session_id
      and s.user_id = p_user_id
      and s.revoked_at is null
      and s.expires_at > pg_catalog.now();
  end if;

  select s.* into v_target
  from private.cli_sessions s
  where s.id = p_session_id and s.user_id = p_user_id
  for update;

  if p_actor_session_id is not null and v_actor.id is null then
    v_status := 'actor_inactive';
  elsif v_target.id is null then
    v_status := 'not_found';
  elsif v_actor.id is not null and v_actor.origin <> 'interactive'
    and v_target.id <> v_actor.id
  then
    v_status := 'forbidden';
  elsif v_target.revoked_at is not null then
    v_status := 'already_revoked';
  else
    v_status := 'revoked';
    update private.cli_sessions s
    set revoked_at = pg_catalog.now(),
        revoked_reason = case when p_actor_session_id is null
          then 'exchange_rejected' else 'user' end
    where s.id = v_target.id;
  end if;

  insert into private.cli_session_audit_events (
    event, outcome, user_id, actor_session_id, session_id, target_host, label
  )
  values (
    'session_revoke', v_status, p_user_id, p_actor_session_id,
    case when v_target.id is null then null else p_session_id end,
    v_target.target_host, v_target.label
  );

  return pg_catalog.jsonb_build_object('status', v_status);
end;
$revoke$;

revoke all on function private.cli_session_register(uuid, text, integer)
  from public, anon, authenticated;
revoke all on function private.cli_session_refresh(uuid, uuid, integer)
  from public, anon, authenticated;
revoke all on function private.cli_remote_token_mint(uuid, uuid, text, text, text, text[], integer, boolean, jsonb)
  from public, anon, authenticated;
revoke all on function private.cli_remote_token_exchange(text, integer)
  from public, anon, authenticated;
revoke all on function private.cli_session_list(uuid, uuid)
  from public, anon, authenticated;
revoke all on function private.cli_session_revoke(uuid, uuid, uuid)
  from public, anon, authenticated;

grant usage on schema private to service_role;
-- tuturuuu: reviewed(function-grant) service role only; the CLI routes verify the caller's signed CLI tokens first
grant execute on function private.cli_session_register(uuid, text, integer) to service_role;
-- tuturuuu: reviewed(function-grant) service role only; the refresh route verifies the signed refresh token first
grant execute on function private.cli_session_refresh(uuid, uuid, integer) to service_role;
-- tuturuuu: reviewed(function-grant) service role only; the mint route verifies the signed access and refresh tokens first
grant execute on function private.cli_remote_token_mint(uuid, uuid, text, text, text, text[], integer, boolean, jsonb) to service_role;
-- tuturuuu: reviewed(function-grant) service role only; the token digest is the bearer proof
grant execute on function private.cli_remote_token_exchange(text, integer) to service_role;
-- tuturuuu: reviewed(function-grant) service role only; the sessions route verifies the signed access token first
grant execute on function private.cli_session_list(uuid, uuid) to service_role;
-- tuturuuu: reviewed(function-grant) service role only; the sessions route verifies the signed access token first
grant execute on function private.cli_session_revoke(uuid, uuid, uuid) to service_role;

commit;
