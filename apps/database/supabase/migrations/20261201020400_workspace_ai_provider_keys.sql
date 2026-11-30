-- tuturuuu: reviewed(function-grant) service role only; the web BYOK handlers check manage_workspace_secrets and the secrets Worker owns key material
-- Workspace AI provider keys (BYOK): metadata and audit beside the encrypted
-- credential-tier secret `AI_PROVIDER_KEY:<provider>`. No table here stores a
-- key, a key prefix or hash, or a provider error message. The payload RPC
-- bypasses the ciphertext table ACL for the secrets Worker. All provider
-- RPCs are executable only by service_role.

set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.workspace_ai_provider_keys (
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null check (provider in ('google', 'openai', 'anthropic')),
  secret_id uuid not null references public.workspace_secrets(id) on delete cascade,
  value_rev bigint not null check (value_rev >= 0),
  last4 text check (last4 is null or char_length(last4) <= 4),
  status text not null default 'active' check (status in ('active', 'invalid')),
  enabled_groups text[] not null default array['mira', 'meet', 'chat', 'tools']
    check (enabled_groups <@ array['mira', 'meet', 'chat', 'tools']),
  allow_platform_fallback boolean not null default true,
  last_validated_at timestamptz,
  last_error_class text check (
    last_error_class is null
    or last_error_class in ('auth', 'quota', 'rate_limited', 'unavailable', 'unknown')
  ),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (ws_id, provider)
);

create table private.workspace_ai_provider_key_events (
  id bigint generated always as identity primary key,
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null check (provider in ('google', 'openai', 'anthropic')),
  -- No foreign key: events outlive the key they describe.
  secret_id uuid,
  value_rev bigint,
  action text not null check (action in (
    'created', 'replaced', 'validated', 'validation_failed', 'tested',
    'revoked', 'marked_invalid', 'restored', 'settings_changed',
    'operator_revoked')),
  actor_user_id uuid references public.users(id) on delete set null,
  actor_kind text not null check (actor_kind in ('user', 'system', 'operator')),
  error_class text check (
    error_class is null
    or error_class in ('auth', 'quota', 'rate_limited', 'unavailable', 'unknown')
  ),
  at timestamptz not null default now()
);

create index workspace_ai_provider_key_events_ws_at_idx
  on private.workspace_ai_provider_key_events (ws_id, at desc);
create index workspace_ai_provider_key_events_tested_idx
  on private.workspace_ai_provider_key_events (ws_id, provider, at)
  where action = 'tested';
create unique index workspace_ai_provider_key_events_tested_revision_idx
  on private.workspace_ai_provider_key_events (secret_id, value_rev)
  where action = 'tested';

alter table private.workspace_ai_provider_keys enable row level security;
alter table private.workspace_ai_provider_key_events enable row level security;
revoke all on private.workspace_ai_provider_keys,
  private.workspace_ai_provider_key_events
  from public, anon, authenticated;
grant select, insert, update, delete on private.workspace_ai_provider_keys to service_role;
grant select, insert on private.workspace_ai_provider_key_events to service_role;

-- At most ten live reservations per workspace. Failed probes spend an attempt.
create table private.workspace_ai_provider_key_save_attempts (
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  request_id uuid not null,
  admitted_at timestamptz not null,
  primary key (ws_id, request_id)
);
alter table private.workspace_ai_provider_key_save_attempts enable row level security;
revoke all on private.workspace_ai_provider_key_save_attempts
  from public, anon, authenticated, service_role;

create or replace function public.begin_workspace_ai_provider_key_save(
  p_ws_id uuid,
  p_request_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz;
begin
  if p_ws_id is null or p_request_id is null then
    return false;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('workspace_ai_provider_key_save:' || p_ws_id::text, 0)
  );
  v_now := pg_catalog.clock_timestamp();
  delete from private.workspace_ai_provider_key_save_attempts a
  where a.ws_id = p_ws_id and a.admitted_at <= v_now - interval '1 hour';
  if (select count(*) from private.workspace_ai_provider_key_save_attempts a
      where a.ws_id = p_ws_id) >= 10 then
    return false;
  end if;
  insert into private.workspace_ai_provider_key_save_attempts (ws_id, request_id, admitted_at)
  values (p_ws_id, p_request_id, v_now)
  on conflict (ws_id, request_id) do nothing;
  return found;
end;
$$;

-- Events are append-only; the user and workspace cascades still apply.
create or replace function private.workspace_ai_provider_key_events_append_only()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'UPDATE'
     and new.id = old.id and new.ws_id = old.ws_id and new.provider = old.provider
     and new.secret_id is not distinct from old.secret_id
     and new.value_rev is not distinct from old.value_rev
     and new.action = old.action and new.actor_kind = old.actor_kind
     and new.error_class is not distinct from old.error_class and new.at = old.at
     and old.actor_user_id is not null and new.actor_user_id is null then
    return new;
  end if;
  if tg_op = 'DELETE' and not exists (
    select 1 from public.workspaces w where w.id = old.ws_id
  ) then
    return old;
  end if;
  raise exception using errcode = '42501', message = 'workspace_ai_provider_key_events_append_only';
end;
$$;

revoke all on function private.workspace_ai_provider_key_events_append_only()
  from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (trigger)

create trigger workspace_ai_provider_key_events_append_only
before update or delete on private.workspace_ai_provider_key_events
for each row execute function private.workspace_ai_provider_key_events_append_only();

-- Only service_role (the secrets Worker and the BYOK handlers) and the
-- database owner (cascades, migrations) may create, change or remove a
-- provider key secret; browser sessions and every other definer role may not.
create or replace function private.workspace_secrets_guard_ai_provider_keys()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_user not in ('service_role', 'postgres', 'supabase_admin') and (
    (tg_op <> 'INSERT' and upper(btrim(old.name)) like 'AI\_PROVIDER\_KEY:%')
    or (tg_op <> 'DELETE' and upper(btrim(new.name)) like 'AI\_PROVIDER\_KEY:%')
  ) then
    raise exception using errcode = '42501', message = 'workspace_secret_name_reserved';
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function private.workspace_secrets_guard_ai_provider_keys()
  from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (trigger)

create trigger workspace_secrets_guard_ai_provider_keys
before insert or update or delete on public.workspace_secrets
for each row execute function private.workspace_secrets_guard_ai_provider_keys();

-- Metadata for routing. Never returns key material.
create or replace function public.get_workspace_ai_provider_key(
  p_ws_id uuid,
  p_provider text
)
returns table (
  secret_id uuid,
  value_rev bigint,
  status text,
  enabled_groups text[],
  allow_platform_fallback boolean
)
language sql
stable
set search_path = ''
as $$
  select k.secret_id, k.value_rev, k.status, k.enabled_groups, k.allow_platform_fallback
  from private.workspace_ai_provider_keys k
  join public.workspace_secrets s on s.id = k.secret_id and s.ws_id = k.ws_id
  where k.ws_id = p_ws_id and k.provider = p_provider and s.value_rev = k.value_rev;
$$;

-- Ciphertext for one dispatch, read by the secrets Worker only.
create or replace function public.get_workspace_ai_provider_key_payload(
  p_ws_id uuid,
  p_provider text
)
returns table (
  secret_id uuid,
  name text,
  value_rev bigint,
  status text,
  enabled_groups text[],
  kek_version smallint,
  wrapped_dek bytea,
  ciphertext bytea
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select s.id, s.name, s.value_rev, k.status, k.enabled_groups,
         p.kek_version, p.wrapped_dek, p.ciphertext
  from private.workspace_ai_provider_keys k
  join public.workspace_secrets s on s.id = k.secret_id and s.ws_id = k.ws_id
  join private.workspace_secret_payloads p
    on p.secret_id = s.id and p.tier = 'credential' and p.verified_rev = s.value_rev
  where k.ws_id = p_ws_id and k.provider = p_provider and k.value_rev = s.value_rev;
$$;

-- The vault writer takes the key row's FOR UPDATE lock and checks the
-- expected revision. Both the ciphertext replacement and the active
-- metadata update happen in this transaction, alongside the audit event.
create or replace function public.put_workspace_ai_provider_key(
  p_ws_id uuid,
  p_provider text,
  p_secret_id uuid,
  p_expected_rev bigint,
  p_request_id uuid,
  p_kek_version smallint,
  p_wrapped_dek bytea,
  p_ciphertext bytea,
  p_last4 text,
  p_actor_user_id uuid
)
returns table (status text, secret_id uuid, value_rev bigint)
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_written record;
  v_name text;
begin
  if p_provider is null or p_provider not in ('google', 'openai', 'anthropic')
     or p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'workspace_ai_provider_key_invalid';
  end if;
  v_name := 'AI_PROVIDER_KEY:' || p_provider;
  if p_expected_rev is not null and not exists (
    select 1 from public.workspace_secrets s
    where s.id = p_secret_id and s.ws_id = p_ws_id and s.name = v_name
  ) then
    return query select 'not_found'::text, p_secret_id, null::bigint;
    return;
  end if;
  select * into strict v_written from public.put_workspace_secret_credential(
    p_ws_id, p_secret_id, v_name, p_expected_rev, p_request_id,
    p_kek_version, p_wrapped_dek, p_ciphertext, p_last4
  );

  if v_written.status = 'ok' then
    insert into private.workspace_ai_provider_keys as k (
      ws_id, provider, secret_id, value_rev, last4, status,
      last_validated_at, last_error_class, created_by
    )
    values (
      p_ws_id, p_provider, v_written.secret_id, v_written.value_rev, p_last4,
      'active', pg_catalog.now(), null, p_actor_user_id
    )
    on conflict (ws_id, provider) do update
    set secret_id = excluded.secret_id,
        value_rev = excluded.value_rev,
        last4 = excluded.last4,
        status = 'active',
        last_validated_at = pg_catalog.now(),
        last_error_class = null,
        updated_at = pg_catalog.now();

    insert into private.workspace_ai_provider_key_events (
      ws_id, provider, secret_id, value_rev, action, actor_user_id, actor_kind
    ) values (
      p_ws_id, p_provider, v_written.secret_id, v_written.value_rev,
      case when p_expected_rev is null then 'created' else 'replaced' end,
      p_actor_user_id, 'user'
    );
  elsif v_written.status = 'replayed' and not exists (
    select 1 from private.workspace_ai_provider_keys k
    where k.ws_id = p_ws_id and k.provider = p_provider
      and k.secret_id = v_written.secret_id and k.value_rev = v_written.value_rev
  ) then
    return query select 'conflict'::text, p_secret_id, null::bigint;
    return;
  end if;
  return query select v_written.status, v_written.secret_id, v_written.value_rev;
end;
$$;

-- Status change for the exact key revision; a stale revision is a no-op.
create or replace function public.set_workspace_ai_provider_key_status(
  p_ws_id uuid,
  p_provider text,
  p_secret_id uuid,
  p_value_rev bigint,
  p_status text,
  p_error_class text,
  p_action text,
  p_actor_user_id uuid,
  p_actor_kind text
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_status not in ('active', 'invalid')
     or p_action not in ('validated', 'validation_failed', 'marked_invalid', 'restored')
     or p_actor_kind not in ('user', 'system') then
    raise exception using errcode = '22023', message = 'workspace_ai_provider_key_invalid';
  end if;
  update private.workspace_ai_provider_keys k
  set status = p_status,
      last_error_class = case when p_status = 'active' then null else p_error_class end,
      last_validated_at = case when p_status = 'active' then now() else k.last_validated_at end,
      updated_at = now()
  where k.ws_id = p_ws_id and k.provider = p_provider
    and k.secret_id = p_secret_id and k.value_rev = p_value_rev
    and (k.status <> p_status or p_action in ('validated', 'restored'));
  if found then
    insert into private.workspace_ai_provider_key_events (
      ws_id, provider, secret_id, action, actor_user_id, actor_kind, error_class
    )
    values (
      p_ws_id, p_provider, p_secret_id, p_action, p_actor_user_id, p_actor_kind,
      case when p_status = 'active' then null else p_error_class end
    );
  end if;
end;
$$;

-- Manual and automatic probes share one admission per revision and six per provider each hour.
create or replace function public.begin_workspace_ai_provider_key_test(
  p_ws_id uuid,
  p_provider text,
  p_actor_user_id uuid,
  p_expected_rev bigint,
  p_expected_secret_id uuid
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  select k.secret_id into v_secret_id
  from private.workspace_ai_provider_keys k
  where k.ws_id = p_ws_id and k.provider = p_provider
    and k.value_rev = p_expected_rev and k.secret_id = p_expected_secret_id
  for update;
  if v_secret_id is null or exists (
    select 1 from private.workspace_ai_provider_key_events e
    where e.secret_id = v_secret_id and e.value_rev = p_expected_rev
      and e.action = 'tested'
  ) then
    return false;
  end if;
  if (
    select count(*) from private.workspace_ai_provider_key_events e
    where e.ws_id = p_ws_id and e.provider = p_provider and e.action = 'tested'
      and e.at > now() - interval '1 hour'
  ) >= 6 then
    return false;
  end if;
  insert into private.workspace_ai_provider_key_events (
    ws_id, provider, secret_id, value_rev, action, actor_user_id, actor_kind
  )
  values (p_ws_id, p_provider, v_secret_id, p_expected_rev, 'tested', p_actor_user_id,
    case when p_actor_user_id is null then 'system' else 'user' end);
  return true;
end;
$$;

-- Removes the key: the secret row and its payload go at once (crypto-shred);
-- metadata goes with it, the events stay.
create or replace function public.revoke_workspace_ai_provider_key(
  p_ws_id uuid,
  p_provider text,
  p_actor_user_id uuid,
  p_actor_kind text
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  if p_actor_kind not in ('user', 'operator')
     or p_provider not in ('google', 'openai', 'anthropic') then
    raise exception using errcode = '22023', message = 'workspace_ai_provider_key_invalid';
  end if;
  -- Delete the secret first, matching the rotation's key-row lock order.
  -- The metadata foreign key cascades; the audit history is preserved.
  with removed as (
    delete from public.workspace_secrets s
    where s.ws_id = p_ws_id
      and upper(btrim(s.name)) = upper('AI_PROVIDER_KEY:' || p_provider)
    returning s.id
  )
  select r.id into v_secret_id from removed r limit 1;
  if v_secret_id is null then
    return 'not_found';
  end if;
  insert into private.workspace_ai_provider_key_events (
    ws_id, provider, secret_id, action, actor_user_id, actor_kind
  )
  values (
    p_ws_id, p_provider, v_secret_id,
    case when p_actor_kind = 'operator' then 'operator_revoked' else 'revoked' end,
    p_actor_user_id, p_actor_kind
  );
  return 'ok';
end;
$$;

-- Routing settings. Returns false when the workspace has no key.
create or replace function public.update_workspace_ai_provider_key_settings(
  p_ws_id uuid,
  p_provider text,
  p_enabled_groups text[],
  p_allow_platform_fallback boolean,
  p_actor_user_id uuid
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update private.workspace_ai_provider_keys k
  set enabled_groups = (
        select coalesce(array_agg(distinct g order by g), '{}')
        from unnest(p_enabled_groups) g
      ),
      allow_platform_fallback = p_allow_platform_fallback,
      updated_at = now()
  where k.ws_id = p_ws_id and k.provider = p_provider;
  if not found then
    return false;
  end if;
  insert into private.workspace_ai_provider_key_events (
    ws_id, provider, secret_id, action, actor_user_id, actor_kind
  )
  select k.ws_id, k.provider, k.secret_id, 'settings_changed', p_actor_user_id, 'user'
  from private.workspace_ai_provider_keys k
  where k.ws_id = p_ws_id and k.provider = p_provider;
  return true;
end;
$$;

-- Metadata and recent audit for the settings page.
create or replace function public.list_workspace_ai_provider_keys(p_ws_id uuid)
returns table (
  provider text,
  last4 text,
  status text,
  enabled_groups text[],
  allow_platform_fallback boolean,
  last_validated_at timestamptz,
  last_error_class text,
  created_by uuid,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select k.provider, k.last4, k.status, k.enabled_groups, k.allow_platform_fallback,
         k.last_validated_at, k.last_error_class, k.created_by, k.created_at, k.updated_at
  from private.workspace_ai_provider_keys k
  where k.ws_id = p_ws_id
  order by k.provider;
$$;

create or replace function public.list_workspace_ai_provider_key_events(
  p_ws_id uuid,
  p_limit integer default 50
)
returns table (
  id bigint,
  provider text,
  action text,
  actor_user_id uuid,
  actor_kind text,
  error_class text,
  at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select e.id, e.provider, e.action, e.actor_user_id, e.actor_kind, e.error_class, e.at
  from private.workspace_ai_provider_key_events e
  where e.ws_id = p_ws_id
  order by e.at desc, e.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;

revoke all on function
  private.workspace_ai_provider_key_events_append_only(),
  private.workspace_secrets_guard_ai_provider_keys(),
  public.get_workspace_ai_provider_key(uuid, text),
  public.get_workspace_ai_provider_key_payload(uuid, text),
  public.put_workspace_ai_provider_key(uuid, text, uuid, bigint, uuid, smallint, bytea, bytea, text, uuid),
  public.set_workspace_ai_provider_key_status(uuid, text, uuid, bigint, text, text, text, uuid, text),
  public.begin_workspace_ai_provider_key_save(uuid, uuid),
  public.begin_workspace_ai_provider_key_test(uuid, text, uuid, bigint, uuid),
  public.revoke_workspace_ai_provider_key(uuid, text, uuid, text),
  public.update_workspace_ai_provider_key_settings(uuid, text, text[], boolean, uuid),
  public.list_workspace_ai_provider_keys(uuid),
  public.list_workspace_ai_provider_key_events(uuid, integer)
  from public, anon, authenticated;

grant execute on function
  public.get_workspace_ai_provider_key(uuid, text),
  public.get_workspace_ai_provider_key_payload(uuid, text),
  public.put_workspace_ai_provider_key(uuid, text, uuid, bigint, uuid, smallint, bytea, bytea, text, uuid),
  public.set_workspace_ai_provider_key_status(uuid, text, uuid, bigint, text, text, text, uuid, text),
  public.begin_workspace_ai_provider_key_save(uuid, uuid),
  public.begin_workspace_ai_provider_key_test(uuid, text, uuid, bigint, uuid),
  public.revoke_workspace_ai_provider_key(uuid, text, uuid, text),
  public.update_workspace_ai_provider_key_settings(uuid, text, text[], boolean, uuid),
  public.list_workspace_ai_provider_keys(uuid),
  public.list_workspace_ai_provider_key_events(uuid, integer)
  to service_role;
