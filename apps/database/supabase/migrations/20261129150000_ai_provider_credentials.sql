begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table if not exists private.provider_credentials (
  id uuid primary key,
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{1,39}$'),
  environment text not null
    check (environment in ('development', 'staging', 'production')),
  display_name text not null
    check (display_name = btrim(display_name) and char_length(display_name) between 1 and 120),
  status text not null default 'pending'
    check (status in ('pending', 'active', 'disabled')),
  revision bigint not null default 1
    check (revision between 1 and 9007199254740991),
  secret_revision bigint not null default 1
    check (secret_revision between 1 and revision),
  last_verified_at timestamptz,
  last_verified_secret_revision bigint
    check (last_verified_secret_revision between 1 and secret_revision),
  rotated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, provider, environment),
  unique (id, secret_revision),
  check (status <> 'active' or (
    last_verified_at is not null
    and last_verified_secret_revision is not distinct from secret_revision
  ))
);

create table if not exists private.provider_credential_payloads (
  credential_id uuid primary key,
  secret_revision bigint not null,
  kek_version integer not null check (kek_version > 0),
  wrapped_dek bytea not null check (octet_length(wrapped_dek) between 48 and 256),
  ciphertext bytea not null check (octet_length(ciphertext) between 32 and 33024),
  foreign key (credential_id, secret_revision)
    references private.provider_credentials (id, secret_revision)
    on delete restrict deferrable initially deferred
);

create table if not exists private.provider_credential_defaults (
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{1,39}$'),
  environment text not null
    check (environment in ('development', 'staging', 'production')),
  credential_id uuid,
  epoch bigint not null default 0 check (epoch between 0 and 9007199254740991),
  managed boolean not null default false,
  primary key (provider, environment),
  foreign key (credential_id, provider, environment)
    references private.provider_credentials (id, provider, environment)
    on delete restrict,
  check (credential_id is null or managed)
);

create table if not exists private.provider_credential_events (
  operation_id uuid primary key,
  request_fingerprint bytea not null check (octet_length(request_fingerprint) = 32),
  credential_id uuid not null references private.provider_credentials (id)
    on delete restrict,
  actor_id uuid references public.users (id) on delete set null,
  operation text not null check (operation in (
    'create', 'rename', 'verify', 'rotate', 'set_default', 'disable', 'enable'
  )),
  outcome text not null check (outcome in ('success', 'rejected', 'unavailable')),
  revision bigint not null check (revision between 1 and 9007199254740991),
  secret_revision bigint not null check (secret_revision between 1 and revision),
  provider_epoch bigint not null check (provider_epoch between 0 and 9007199254740991),
  occurred_at timestamptz not null default now()
);

create index if not exists provider_credential_events_history_idx
  on private.provider_credential_events (credential_id, occurred_at desc, operation_id desc);

alter table private.provider_credentials enable row level security;
alter table private.provider_credentials force row level security;
alter table private.provider_credential_payloads enable row level security;
alter table private.provider_credential_payloads force row level security;
alter table private.provider_credential_defaults enable row level security;
alter table private.provider_credential_defaults force row level security;
alter table private.provider_credential_events enable row level security;
alter table private.provider_credential_events force row level security;

revoke all on table private.provider_credentials,
  private.provider_credential_payloads,
  private.provider_credential_defaults,
  private.provider_credential_events
  from public, anon, authenticated, service_role;

do $roles$
declare
  role_name text;
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'ai_provider_credentials_definer') then
    create role ai_provider_credentials_definer nologin noinherit nocreatedb nocreaterole nobypassrls;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'ai_provider_credentials_admin') then
    create role ai_provider_credentials_admin nologin noinherit nocreatedb nocreaterole nobypassrls;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'ai_provider_credentials_runtime') then
    create role ai_provider_credentials_runtime nologin noinherit nocreatedb nocreaterole nobypassrls;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'ai_provider_credentials_verify') then
    create role ai_provider_credentials_verify nologin noinherit nocreatedb nocreaterole nobypassrls;
  end if;

  foreach role_name in array array[
    'ai_provider_credentials_definer', 'ai_provider_credentials_admin',
    'ai_provider_credentials_runtime', 'ai_provider_credentials_verify'
  ] loop
    if exists (
      select 1 from pg_catalog.pg_roles
      where rolname = role_name
        and (rolsuper or rolreplication or rolbypassrls or rolcanlogin
             or rolcreatedb or rolcreaterole or rolinherit)
    ) then
      raise exception using errcode = '42501',
        message = 'platform_provider_credential_role_has_unexpected_privileges';
    end if;
  end loop;
end
$roles$;

grant ai_provider_credentials_definer to current_user with inherit false, set true;
grant usage on schema private to ai_provider_credentials_definer,
  ai_provider_credentials_admin, ai_provider_credentials_runtime,
  ai_provider_credentials_verify;

grant select, insert, update on private.provider_credentials,
  private.provider_credential_payloads, private.provider_credential_defaults
  to ai_provider_credentials_definer;
grant select, insert on private.provider_credential_events
  to ai_provider_credentials_definer;

drop policy if exists provider_credentials_definer on private.provider_credentials;
create policy provider_credentials_definer on private.provider_credentials
  for all to ai_provider_credentials_definer using (true) with check (true);
drop policy if exists provider_credential_payloads_definer on private.provider_credential_payloads;
create policy provider_credential_payloads_definer on private.provider_credential_payloads
  for all to ai_provider_credentials_definer using (true) with check (true);
drop policy if exists provider_credential_defaults_definer on private.provider_credential_defaults;
create policy provider_credential_defaults_definer on private.provider_credential_defaults
  for all to ai_provider_credentials_definer using (true) with check (true);
drop policy if exists provider_credential_events_definer on private.provider_credential_events;
create policy provider_credential_events_definer on private.provider_credential_events
  for all to ai_provider_credentials_definer using (true) with check (true);

-- Create and replace functions as their constrained owner so replay retains
-- ownership and applies the intended ACLs without inherited memberships.
grant create on schema private to ai_provider_credentials_definer;
set local role ai_provider_credentials_definer;

-- The runtime claim returns only an envelope for the current verified default.
-- An epoch can deny stale candidate config without reading secret material.
create or replace function private.claim_platform_provider_credential(
  p_provider text,
  p_environment text,
  p_expected_epoch bigint default null
)
returns table (
  state text,
  epoch bigint,
  credential_id uuid,
  secret_revision bigint,
  kek_version integer,
  wrapped_dek bytea,
  ciphertext bytea
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select
    case
      when p_expected_epoch is not null
           and p_expected_epoch <> coalesce(slot.epoch, 0) then 'stale'
      when payload.credential_id is not null then 'active'
      when coalesce(slot.managed, false) then 'unavailable'
      else 'unmigrated'
    end,
    coalesce(slot.epoch, 0),
    case when p_expected_epoch is null or p_expected_epoch = slot.epoch then payload.credential_id end,
    case when p_expected_epoch is null or p_expected_epoch = slot.epoch then payload.secret_revision end,
    case when p_expected_epoch is null or p_expected_epoch = slot.epoch then payload.kek_version end,
    case when p_expected_epoch is null or p_expected_epoch = slot.epoch then payload.wrapped_dek end,
    case when p_expected_epoch is null or p_expected_epoch = slot.epoch then payload.ciphertext end
  from (values (p_provider, p_environment)) request(provider, environment)
  left join private.provider_credential_defaults slot
    on slot.provider = request.provider and slot.environment = request.environment
  left join private.provider_credentials credential
    on credential.id = slot.credential_id and credential.status = 'active'
  left join private.provider_credential_payloads payload
    on payload.credential_id = credential.id
      and payload.secret_revision = credential.secret_revision
  where p_provider ~ '^[a-z][a-z0-9_]{1,39}$'
    and p_environment in ('development', 'staging', 'production');
$$;

create or replace function private.list_platform_provider_credentials(
  p_environment text,
  p_after uuid default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  provider text,
  display_name text,
  status text,
  is_default boolean,
  epoch bigint,
  revision bigint,
  secret_revision bigint,
  last_verified_at timestamptz,
  rotated_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select c.id, c.provider, c.display_name, c.status,
    c.id is not distinct from slot.credential_id, coalesce(slot.epoch, 0),
    c.revision, c.secret_revision, c.last_verified_at, c.rotated_at, c.created_at, c.updated_at
  from private.provider_credentials c
  left join private.provider_credential_defaults slot
    on slot.provider = c.provider and slot.environment = c.environment
  where c.environment = p_environment and (p_after is null or c.id > p_after)
  order by c.id
  limit least(100, greatest(1, p_limit));
$$;

create or replace function private.mutate_platform_provider_credential(
  p_operation text,
  p_operation_id uuid,
  p_actor_id uuid,
  p_credential_id uuid,
  p_provider text,
  p_environment text,
  p_expected_revision bigint,
  p_expected_epoch bigint,
  p_request_fingerprint bytea,
  p_expected_secret_revision bigint default null,
  p_display_name text default null,
  p_verification_outcome text default null,
  p_kek_version integer default null,
  p_wrapped_dek bytea default null,
  p_ciphertext bytea default null
)
returns table (
  revision bigint,
  secret_revision bigint,
  epoch bigint,
  outcome text,
  replayed boolean
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_slot private.provider_credential_defaults%rowtype;
  v_credential private.provider_credentials%rowtype;
  v_event private.provider_credential_events%rowtype;
  v_default uuid;
  v_outcome text := coalesce(p_verification_outcome, 'success');
  v_now timestamptz := statement_timestamp();
begin
  if p_operation is null or p_operation not in (
    'create', 'rename', 'verify', 'rotate', 'set_default', 'disable', 'enable'
  ) or p_operation_id is null or p_actor_id is null or p_credential_id is null
    or p_provider is null or p_provider not in (
      'google_ai_studio', 'google_vertex', 'openai', 'anthropic'
    ) or p_environment is null or p_environment not in ('development', 'staging', 'production')
    or p_expected_epoch is null or p_expected_epoch < 0
    or coalesce(octet_length(p_request_fingerprint), 0) <> 32
    or (p_operation = 'rotate' and coalesce(p_expected_secret_revision, 0) < 1)
    or (p_operation = 'create' and p_expected_revision is not null)
    or (p_operation <> 'create' and coalesce(p_expected_revision, 0) < 1)
    or (p_operation in ('create', 'rename') and nullif(btrim(p_display_name), '') is null)
    or (p_operation in ('create', 'rotate', 'enable', 'verify') and (
      p_verification_outcome is null or p_verification_outcome not in ('success', 'rejected', 'unavailable')
    ))
    or (p_operation not in ('create', 'rotate', 'enable', 'verify') and p_verification_outcome is not null)
    or (p_operation = 'create' and p_verification_outcome <> 'success')
    or (p_operation in ('create', 'rotate') and p_verification_outcome = 'success' and (
      p_kek_version is null or p_wrapped_dek is null or p_ciphertext is null
    )) then
    raise exception using errcode = '22023', message = 'platform_provider_credential_invalid';
  end if;

  insert into private.provider_credential_defaults (provider, environment)
  values (p_provider, p_environment)
  on conflict do nothing;

  select * into strict v_slot from private.provider_credential_defaults slot
  where slot.provider = p_provider and slot.environment = p_environment
  for update;

  select * into v_credential
  from private.provider_credentials c
  where c.id = p_credential_id and c.provider = p_provider and c.environment = p_environment
  for update;

  select * into v_event from private.provider_credential_events e
  where e.operation_id = p_operation_id;
  if found then
    if v_credential.id is null
      or v_event.credential_id <> v_credential.id
      or v_event.actor_id is distinct from p_actor_id
      or v_event.operation <> p_operation
      or v_event.outcome <> v_outcome
      or v_event.request_fingerprint <> p_request_fingerprint then
      raise exception using errcode = '23505', message = 'platform_provider_credential_operation_conflict';
    end if;
    return query select
      v_event.revision, v_event.secret_revision, v_event.provider_epoch,
      v_event.outcome, true;
    return;
  end if;

  if v_slot.epoch <> p_expected_epoch
    or v_credential.revision is distinct from p_expected_revision
    or (p_operation = 'rotate' and v_credential.secret_revision is distinct from p_expected_secret_revision) then
    raise exception using errcode = '40001', message = 'platform_provider_credential_revision_conflict';
  end if;

  if p_operation in ('set_default', 'rotate') and v_credential.status <> 'active'
    or p_operation = 'enable' and v_credential.status <> 'disabled' then
    raise exception using errcode = '22023', message = 'platform_provider_credential_state_invalid';
  end if;

  v_default := v_slot.credential_id;

  if p_operation = 'create' then
    insert into private.provider_credentials (
      id, provider, environment, display_name, status, last_verified_at, last_verified_secret_revision
    ) values (
      p_credential_id, p_provider, p_environment, btrim(p_display_name), 'active', v_now, 1
    ) returning * into v_credential;
  elsif v_outcome = 'success' then
    update private.provider_credentials c
    set revision = c.revision + 1,
        display_name = case when p_operation = 'rename' then btrim(p_display_name) else c.display_name end,
        status = case
          when p_operation = 'disable' then 'disabled'
          when p_operation = 'enable' then 'active'
          else c.status
        end,
        secret_revision = c.secret_revision + case when p_operation = 'rotate' then 1 else 0 end,
        last_verified_at = case
          when p_operation in ('rotate', 'enable', 'verify') then v_now
          else c.last_verified_at end,
        last_verified_secret_revision = case
          when p_operation = 'rotate' then c.secret_revision + 1
          when p_operation in ('enable', 'verify') then c.secret_revision
          else c.last_verified_secret_revision end,
        rotated_at = case when p_operation = 'rotate' then v_now else c.rotated_at end,
        updated_at = v_now
    where c.id = p_credential_id
    returning * into v_credential;
  end if;

  if p_operation in ('create', 'rotate') and v_outcome = 'success' then
    insert into private.provider_credential_payloads (
      credential_id, secret_revision, kek_version, wrapped_dek, ciphertext
    ) values (
      p_credential_id, v_credential.secret_revision, p_kek_version, p_wrapped_dek, p_ciphertext
    )
    on conflict (credential_id) do update
    set secret_revision = excluded.secret_revision,
        kek_version = excluded.kek_version,
        wrapped_dek = excluded.wrapped_dek,
        ciphertext = excluded.ciphertext;
  end if;

  if p_operation = 'set_default' then
    v_default := p_credential_id;
  elsif p_operation = 'disable' and v_default = p_credential_id then
    v_default := null;
  end if;

  if v_outcome = 'success' and p_operation in ('set_default', 'rotate', 'disable', 'enable') then
    update private.provider_credential_defaults slot
    set credential_id = v_default,
        epoch = slot.epoch + 1,
        managed = slot.managed or p_operation = 'set_default'
    where slot.provider = p_provider and slot.environment = p_environment
    returning * into v_slot;
  end if;

  insert into private.provider_credential_events (
    operation_id, request_fingerprint, credential_id, actor_id, operation,
    outcome, revision, secret_revision, provider_epoch
  ) values (
    p_operation_id, p_request_fingerprint, p_credential_id, p_actor_id, p_operation,
    v_outcome, v_credential.revision, v_credential.secret_revision, v_slot.epoch
  );
  return query select
    v_credential.revision, v_credential.secret_revision, v_slot.epoch,
    v_outcome, false;
end;
$$;

create or replace function private.read_platform_provider_verification_envelope(
  p_credential_id uuid,
  p_provider text,
  p_environment text,
  p_revision bigint
)
returns table (
  secret_revision bigint,
  kek_version integer,
  wrapped_dek bytea,
  ciphertext bytea
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select p.secret_revision, p.kek_version, p.wrapped_dek, p.ciphertext
  from private.provider_credentials c
  join private.provider_credential_payloads p
    on p.credential_id = c.id and p.secret_revision = c.secret_revision
  where c.id = p_credential_id and c.provider = p_provider
    and c.environment = p_environment and c.revision = p_revision;
$$;

create or replace function private.list_platform_provider_credential_events(
  p_credential_id uuid,
  p_environment text,
  p_before_time timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
)
returns table (
  operation_id uuid,
  actor_id uuid,
  operation text,
  outcome text,
  revision bigint,
  provider_epoch bigint,
  occurred_at timestamptz
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select e.operation_id, e.actor_id, e.operation, e.outcome,
    e.revision, e.provider_epoch, e.occurred_at
  from private.provider_credential_events e
  join private.provider_credentials c on c.id = e.credential_id
  where c.id = p_credential_id and c.environment = p_environment
    and (
      (p_before_time is null and p_before_id is null)
      or (e.occurred_at, e.operation_id) < (p_before_time, p_before_id)
    )
  order by e.occurred_at desc, e.operation_id desc
  limit least(100, greatest(1, p_limit));
$$;

revoke all on function private.claim_platform_provider_credential(text, text, bigint)
  from public, anon, authenticated, authenticator, service_role, ai_provider_credentials_admin;
revoke all on function private.list_platform_provider_credentials(text, uuid, integer)
  from public, anon, authenticated, authenticator, service_role, ai_provider_credentials_runtime;
grant execute on function private.claim_platform_provider_credential(text, text, bigint)
  to ai_provider_credentials_runtime;
grant execute on function private.list_platform_provider_credentials(text, uuid, integer)
  to ai_provider_credentials_admin;
revoke all on function private.mutate_platform_provider_credential(
  text, uuid, uuid, uuid, text, text, bigint, bigint, bytea, bigint, text, text, integer, bytea, bytea
) from public, anon, authenticated, authenticator, service_role, ai_provider_credentials_runtime;
grant execute on function private.mutate_platform_provider_credential(
  text, uuid, uuid, uuid, text, text, bigint, bigint, bytea, bigint, text, text, integer, bytea, bytea
) to ai_provider_credentials_admin;
revoke all on function private.read_platform_provider_verification_envelope(uuid, text, text, bigint)
  from public, anon, authenticated, authenticator, service_role, ai_provider_credentials_admin, ai_provider_credentials_runtime;
revoke all on function private.list_platform_provider_credential_events(uuid, text, timestamptz, uuid, integer)
  from public, anon, authenticated, authenticator, service_role, ai_provider_credentials_runtime, ai_provider_credentials_verify;
grant execute on function private.read_platform_provider_verification_envelope(uuid, text, text, bigint)
  to ai_provider_credentials_verify;
grant execute on function private.list_platform_provider_credential_events(uuid, text, timestamptz, uuid, integer)
  to ai_provider_credentials_admin;
reset role;
revoke create on schema private from ai_provider_credentials_definer;

do $credential_privileges$
declare
  entry record;
  denied_role text;
begin
  for entry in select * from (values
    ('private.claim_platform_provider_credential(text,text,bigint)', 'ai_provider_credentials_runtime'),
    ('private.list_platform_provider_credentials(text,uuid,integer)', 'ai_provider_credentials_admin'),
    ('private.mutate_platform_provider_credential(text,uuid,uuid,uuid,text,text,bigint,bigint,bytea,bigint,text,text,integer,bytea,bytea)', 'ai_provider_credentials_admin'),
    ('private.read_platform_provider_verification_envelope(uuid,text,text,bigint)', 'ai_provider_credentials_verify'),
    ('private.list_platform_provider_credential_events(uuid,text,timestamptz,uuid,integer)', 'ai_provider_credentials_admin')
  ) access(signature, allowed_role) loop
    if not has_function_privilege(entry.allowed_role, entry.signature, 'EXECUTE') then
      raise exception using errcode = '42501', message = 'platform_provider_credential_access_missing';
    end if;
    foreach denied_role in array array[
      'anon', 'authenticated', 'authenticator', 'service_role',
      'ai_provider_credentials_admin', 'ai_provider_credentials_runtime', 'ai_provider_credentials_verify'
    ] loop
      if denied_role <> entry.allowed_role and has_function_privilege(denied_role, entry.signature, 'EXECUTE') then
        raise exception using errcode = '42501', message = 'platform_provider_credential_access_excessive';
      end if;
    end loop;
  end loop;
end
$credential_privileges$;

commit;
