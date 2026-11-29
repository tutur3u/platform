-- Guest verification staff overrides (generic across Tuturuuu products, Meet first)
-- and disposable, server-tagged QA verified guest sessions for Meet (max 60 min).
-- Both ledgers live in `private` with RLS enabled and zero direct table grants;
-- callers reach them exclusively via SECURITY DEFINER RPCs granted to service_role.

-- ============================================================================
-- 1. Staff-only Guest Verification Overrides (Default: verification ON)
-- ============================================================================

create table private.guest_verification_overrides (
  id uuid primary key default gen_random_uuid(),
  product text not null check (product in ('meet')),
  scope text not null check (scope in ('product', 'workspace', 'room')),
  scope_id uuid,
  reason text not null check (pg_catalog.char_length(pg_catalog.btrim(reason)) between 3 and 500),
  created_by uuid not null,
  created_by_email text not null check (pg_catalog.lower(created_by_email) ~ '^[^@\s]+@tuturuuu\.com$'),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text,
  check (
    (scope = 'product' and scope_id is null)
    or (scope in ('workspace', 'room') and scope_id is not null)
  ),
  check (
    expires_at > created_at
    and expires_at <= created_at + interval '24 hours'
  )
);

create index guest_verification_overrides_active_idx
  on private.guest_verification_overrides (product, scope, scope_id, expires_at desc)
  where revoked_at is null;

create unique index guest_verification_overrides_one_open_per_scope
  on private.guest_verification_overrides (
    product,
    scope,
    coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  where revoked_at is null;

create table private.guest_verification_audit (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default clock_timestamp(),
  action text not null check (action in ('disable', 'enable')),
  product text not null check (product in ('meet')),
  scope text not null check (scope in ('product', 'workspace', 'room')),
  scope_id uuid,
  override_id uuid references private.guest_verification_overrides (id) on delete set null,
  actor_user_id uuid not null,
  actor_email text not null check (pg_catalog.lower(actor_email) ~ '^[^@\s]+@tuturuuu\.com$'),
  reason text not null check (pg_catalog.char_length(pg_catalog.btrim(reason)) between 3 and 500),
  expires_at timestamptz,
  client text not null default 'api' check (client in ('admin-ui', 'cli', 'api')),
  check (
    (scope = 'product' and scope_id is null)
    or (scope in ('workspace', 'room') and scope_id is not null)
  )
);

create index guest_verification_audit_recent_idx
  on private.guest_verification_audit (occurred_at desc, id desc);

alter table private.guest_verification_overrides enable row level security;
alter table private.guest_verification_audit enable row level security;

revoke all on table private.guest_verification_overrides, private.guest_verification_audit
  from public, anon, authenticated, service_role;
revoke all on sequence private.guest_verification_audit_id_seq
  from public, anon, authenticated, service_role;

-- Defense-in-depth staff check: verified @tuturuuu.com staff identity (never QA,
-- never look-alike domain) + active MEMBER of the root workspace.
-- tuturuuu: no-grant (internal)
create function private.is_verified_root_staff_operator(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce((
    select private.staff_identity_verified(u.id)
      and pg_catalog.lower(coalesce(u.email, '')) ~ '^[^@\s]+@tuturuuu\.com$'
      and u.deleted_at is null
      and u.is_anonymous is not true
      and (u.banned_until is null or u.banned_until <= clock_timestamp())
      and exists (
        select 1
        from public.workspace_members wm
        where wm.ws_id = '00000000-0000-0000-0000-000000000000'::uuid
          and wm.user_id = u.id
          and wm.type = 'MEMBER'
      )
    from auth.users u
    where u.id = p_user_id
  ), false)
$$;
revoke all on function private.is_verified_root_staff_operator(uuid)
  from public, anon, authenticated, service_role;

-- Checks whether guest verification is currently required for (product, ws, room).
-- Always defaults to verificationRequired = true unless an unrevoked, unexpired
-- override matches room > workspace > product.
create function private.guest_verification_check(
  p_product text,
  p_ws_id uuid default null,
  p_room_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_row private.guest_verification_overrides%rowtype;
begin
  if p_product is null or p_product not in ('meet') then
    return pg_catalog.jsonb_build_object(
      'verificationRequired', true,
      'activeOverride', null
    );
  end if;

  select *
  into v_row
  from private.guest_verification_overrides o
  where o.product = p_product
    and o.revoked_at is null
    and o.expires_at > clock_timestamp()
    and (
      (o.scope = 'room' and p_room_id is not null and o.scope_id = p_room_id)
      or (o.scope = 'workspace' and p_ws_id is not null and o.scope_id = p_ws_id)
      or (o.scope = 'product' and o.scope_id is null)
    )
  order by
    case o.scope when 'room' then 1 when 'workspace' then 2 else 3 end,
    o.created_at desc
  limit 1;

  if v_row.id is null then
    return pg_catalog.jsonb_build_object(
      'verificationRequired', true,
      'activeOverride', null
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'verificationRequired', false,
    'activeOverride', pg_catalog.jsonb_build_object(
      'id', v_row.id,
      'product', v_row.product,
      'scope', v_row.scope,
      'scopeId', v_row.scope_id,
      'reason', v_row.reason,
      'createdBy', v_row.created_by,
      'createdByEmail', v_row.created_by_email,
      'createdAt', v_row.created_at,
      'expiresAt', v_row.expires_at
    )
  );
end;
$$;
revoke all on function private.guest_verification_check(text, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.guest_verification_check(text, uuid, uuid) to service_role;

create function private.guest_verification_status(
  p_product text default null,
  p_include_expired boolean default false,
  p_audit_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_audit_limit, 50), 200));
  v_now timestamptz := clock_timestamp();
begin
  if p_product is not null and p_product not in ('meet') then
    raise exception 'Unsupported guest verification product' using errcode = '22023';
  end if;

  return pg_catalog.jsonb_build_object(
    'evaluatedAt', v_now,
    'overrides', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', o.id,
        'product', o.product,
        'scope', o.scope,
        'scopeId', o.scope_id,
        'reason', o.reason,
        'createdBy', o.created_by,
        'createdByEmail', o.created_by_email,
        'createdAt', o.created_at,
        'expiresAt', o.expires_at,
        'revokedAt', o.revoked_at,
        'revokedBy', o.revoked_by,
        'revokeReason', o.revoke_reason,
        'active', (o.revoked_at is null and o.expires_at > v_now),
        'status', case
          when o.revoked_at is not null then 'revoked'
          when o.expires_at <= v_now then 'expired'
          else 'active'
        end
      ) order by o.created_at desc)
      from (
        select *
        from private.guest_verification_overrides
        where (p_product is null or product = p_product)
          and (
            coalesce(p_include_expired, false)
            or (revoked_at is null and expires_at > v_now)
          )
        order by created_at desc
        limit 200
      ) o
    ), '[]'::jsonb),
    'audit', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id,
        'occurredAt', a.occurred_at,
        'action', a.action,
        'product', a.product,
        'scope', a.scope,
        'scopeId', a.scope_id,
        'overrideId', a.override_id,
        'actorUserId', a.actor_user_id,
        'actorEmail', a.actor_email,
        'reason', a.reason,
        'expiresAt', a.expires_at,
        'client', a.client
      ) order by a.occurred_at desc, a.id desc)
      from (
        select *
        from private.guest_verification_audit
        where (p_product is null or product = p_product)
        order by occurred_at desc, id desc
        limit v_limit
      ) a
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function private.guest_verification_status(text, boolean, integer)
  from public, anon, authenticated, service_role;
grant execute on function private.guest_verification_status(text, boolean, integer) to service_role;

create function private.guest_verification_disable(
  p_product text,
  p_scope text,
  p_scope_id uuid,
  p_ttl_seconds integer,
  p_reason text,
  p_actor_user_id uuid,
  p_actor_email text,
  p_client text default 'api'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_email text;
  v_client text := coalesce(nullif(pg_catalog.btrim(p_client), ''), 'api');
  v_override private.guest_verification_overrides%rowtype;
  v_audit private.guest_verification_audit%rowtype;
begin
  if not private.is_verified_root_staff_operator(p_actor_user_id) then
    raise exception 'Verified Tuturuuu root staff membership required' using errcode = '42501';
  end if;
  select pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, '')))
  into v_email
  from auth.users u
  where u.id = p_actor_user_id;
  if p_product is null or p_product not in ('meet') then
    raise exception 'Unsupported guest verification product' using errcode = '22023';
  end if;
  if p_scope is null or p_scope not in ('product', 'workspace', 'room') then
    raise exception 'Invalid guest verification scope' using errcode = '22023';
  end if;
  if (p_scope = 'product' and p_scope_id is not null)
    or (p_scope in ('workspace', 'room') and p_scope_id is null) then
    raise exception 'Scope ID does not match scope kind' using errcode = '22023';
  end if;
  if p_ttl_seconds is null or p_ttl_seconds < 300 or p_ttl_seconds > 86400 then
    raise exception 'Override duration must be between 5m and 24h' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 3 or pg_catalog.char_length(v_reason) > 500 then
    raise exception 'Reason must be between 3 and 500 characters' using errcode = '22023';
  end if;
  if coalesce(v_email, '') !~ '^[^@\s]+@tuturuuu\.com$' then
    raise exception 'Verified @tuturuuu.com email required' using errcode = '42501';
  end if;
  if v_client not in ('admin-ui', 'cli', 'api') then
    raise exception 'Invalid audit client' using errcode = '22023';
  end if;

  update private.guest_verification_overrides
  set revoked_at = v_now,
      revoked_by = p_actor_user_id,
      revoke_reason = 'superseded'
  where product = p_product
    and scope = p_scope
    and scope_id is not distinct from p_scope_id
    and revoked_at is null;

  insert into private.guest_verification_overrides (
    product,
    scope,
    scope_id,
    reason,
    created_by,
    created_by_email,
    created_at,
    expires_at
  )
  values (
    p_product,
    p_scope,
    p_scope_id,
    v_reason,
    p_actor_user_id,
    v_email,
    v_now,
    v_now + pg_catalog.make_interval(secs => p_ttl_seconds)
  )
  returning * into v_override;

  insert into private.guest_verification_audit (
    occurred_at,
    action,
    product,
    scope,
    scope_id,
    override_id,
    actor_user_id,
    actor_email,
    reason,
    expires_at,
    client
  )
  values (
    v_now,
    'disable',
    p_product,
    p_scope,
    p_scope_id,
    v_override.id,
    p_actor_user_id,
    v_email,
    v_reason,
    v_override.expires_at,
    v_client
  )
  returning * into v_audit;

  return pg_catalog.jsonb_build_object(
    'verificationRequired', false,
    'override', pg_catalog.jsonb_build_object(
      'id', v_override.id,
      'product', v_override.product,
      'scope', v_override.scope,
      'scopeId', v_override.scope_id,
      'reason', v_override.reason,
      'createdBy', v_override.created_by,
      'createdByEmail', v_override.created_by_email,
      'createdAt', v_override.created_at,
      'expiresAt', v_override.expires_at,
      'revokedAt', null,
      'revokedBy', null,
      'revokeReason', null,
      'active', true,
      'status', 'active'
    ),
    'audit', pg_catalog.jsonb_build_object(
      'id', v_audit.id,
      'occurredAt', v_audit.occurred_at,
      'action', v_audit.action,
      'product', v_audit.product,
      'scope', v_audit.scope,
      'scopeId', v_audit.scope_id,
      'overrideId', v_audit.override_id,
      'actorUserId', v_audit.actor_user_id,
      'actorEmail', v_audit.actor_email,
      'reason', v_audit.reason,
      'expiresAt', v_audit.expires_at,
      'client', v_audit.client
    )
  );
end;
$$;
revoke all on function private.guest_verification_disable(text, text, uuid, integer, text, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function private.guest_verification_disable(text, text, uuid, integer, text, uuid, text, text) to service_role;

create function private.guest_verification_enable(
  p_product text,
  p_scope text,
  p_scope_id uuid,
  p_reason text,
  p_actor_user_id uuid,
  p_actor_email text,
  p_client text default 'api'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_email text;
  v_client text := coalesce(nullif(pg_catalog.btrim(p_client), ''), 'api');
  v_revoked_id uuid;
  v_revoked_count integer := 0;
  v_audit private.guest_verification_audit%rowtype;
begin
  if not private.is_verified_root_staff_operator(p_actor_user_id) then
    raise exception 'Verified Tuturuuu root staff membership required' using errcode = '42501';
  end if;
  select pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, '')))
  into v_email
  from auth.users u
  where u.id = p_actor_user_id;
  if p_product is null or p_product not in ('meet') then
    raise exception 'Unsupported guest verification product' using errcode = '22023';
  end if;
  if p_scope is null or p_scope not in ('product', 'workspace', 'room') then
    raise exception 'Invalid guest verification scope' using errcode = '22023';
  end if;
  if (p_scope = 'product' and p_scope_id is not null)
    or (p_scope in ('workspace', 'room') and p_scope_id is null) then
    raise exception 'Scope ID does not match scope kind' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_reason) < 3 or pg_catalog.char_length(v_reason) > 500 then
    raise exception 'Reason must be between 3 and 500 characters' using errcode = '22023';
  end if;
  if coalesce(v_email, '') !~ '^[^@\s]+@tuturuuu\.com$' then
    raise exception 'Verified @tuturuuu.com email required' using errcode = '42501';
  end if;
  if v_client not in ('admin-ui', 'cli', 'api') then
    raise exception 'Invalid audit client' using errcode = '22023';
  end if;

  with updated as (
    update private.guest_verification_overrides
    set revoked_at = v_now,
        revoked_by = p_actor_user_id,
        revoke_reason = v_reason
    where product = p_product
      and scope = p_scope
      and scope_id is not distinct from p_scope_id
      and revoked_at is null
    returning id
  )
  select count(*)::integer, min(id)
  into v_revoked_count, v_revoked_id
  from updated;

  insert into private.guest_verification_audit (
    occurred_at,
    action,
    product,
    scope,
    scope_id,
    override_id,
    actor_user_id,
    actor_email,
    reason,
    expires_at,
    client
  )
  values (
    v_now,
    'enable',
    p_product,
    p_scope,
    p_scope_id,
    v_revoked_id,
    p_actor_user_id,
    v_email,
    v_reason,
    null,
    v_client
  )
  returning * into v_audit;

  return pg_catalog.jsonb_build_object(
    'verificationRequired', true,
    'revokedCount', v_revoked_count,
    'audit', pg_catalog.jsonb_build_object(
      'id', v_audit.id,
      'occurredAt', v_audit.occurred_at,
      'action', v_audit.action,
      'product', v_audit.product,
      'scope', v_audit.scope,
      'scopeId', v_audit.scope_id,
      'overrideId', v_audit.override_id,
      'actorUserId', v_audit.actor_user_id,
      'actorEmail', v_audit.actor_email,
      'reason', v_audit.reason,
      'expiresAt', v_audit.expires_at,
      'client', v_audit.client
    )
  );
end;
$$;
revoke all on function private.guest_verification_enable(text, text, uuid, text, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function private.guest_verification_enable(text, text, uuid, text, uuid, text, text) to service_role;

-- tuturuuu: no-grant (trigger)
create or replace function private.guard_platform_user_role_write()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  caller_role text := coalesce(nullif(pg_catalog.current_setting('role'), 'none'), session_user::text);
  actor_id uuid;
  writes_manager boolean := tg_op <> 'DELETE' and coalesce(new.enabled and new.allow_role_management, false);
  had_manager boolean := tg_op <> 'INSERT' and coalesce(old.enabled and old.allow_role_management, false);
begin
  -- The immediate user foreign key keeps the parent present for standalone role deletes.
  if tg_op = 'DELETE'
    and caller_role in ('service_role', 'postgres', 'supabase_auth_admin')
    and not exists (select from public.users where id = old.user_id)
  then
    -- Serialize removal of an enabled manager with other role writes.
    if had_manager then
      update private.platform_role_write_lock set singleton = true where singleton;
    end if;
    return null;
  end if;

  -- Auth signup seeds an inert role inside the profile creation trigger.
  if tg_op = 'INSERT'
    and caller_role in ('supabase_admin', 'supabase_auth_admin')
    and pg_catalog.pg_trigger_depth() > 1
    and not (
      new.enabled
      or new.allow_challenge_management
      or new.allow_manage_all_challenges
      or new.allow_role_management
      or new.allow_workspace_creation
      or new.allow_discord_integrations
    )
    and exists (select from auth.users where id = new.user_id)
  then
    return null;
  end if;

  actor_id := private.require_platform_role_write_actor();
  if actor_id is null and (writes_manager or had_manager) then
    update private.platform_role_write_lock set singleton = true where singleton;
  end if;

  if (tg_op <> 'INSERT' and old.user_id = actor_id)
    or (tg_op <> 'DELETE' and new.user_id = actor_id) then
    raise exception using errcode = '42501', message = 'Cannot change your own platform roles';
  end if;

  if had_manager and not writes_manager and not exists (
    select from public.platform_user_roles where enabled and allow_role_management
  ) then
    raise exception using errcode = 'PT409', message = 'Cannot remove the last enabled platform role manager';
  end if;

  return null;
end;
$$;
revoke all on function private.guard_platform_user_role_write() from public, anon, authenticated, service_role;
