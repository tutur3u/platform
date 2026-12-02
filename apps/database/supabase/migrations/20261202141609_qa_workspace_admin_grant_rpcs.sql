-- Private RPCs for granting, revoking, listing, and cleaning up temporary
-- non-owner workspace admin roles on QA test users inside their QA run
-- workspace, plus auto-revocation inside private.qa_test_begin_delete.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Internal helper: revokes a single locked QA workspace admin grant, deletes
-- its dedicated workspace role and membership, and writes the audit event.
-- tuturuuu: no-grant (internal)
create function private.qa_test_revoke_workspace_admin_row(
  p_grant private.qa_workspace_admin_grants,
  p_actor text,
  p_actor_user uuid,
  p_reason text
)
returns timestamptz
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_revoked_at timestamptz := clock_timestamp();
begin
  update private.qa_workspace_admin_grants
  set revoked_at = v_revoked_at,
      revoked_by_actor = p_actor,
      revoked_by_user_id = p_actor_user,
      revoke_reason = p_reason
  where id = p_grant.id
    and revoked_at is null;

  delete from public.workspace_role_members
  where role_id = p_grant.role_id;

  delete from public.workspace_roles
  where id = p_grant.role_id
    and ws_id = p_grant.ws_id;

  insert into private.qa_test_user_events (
    action,
    actor,
    actor_user_id,
    run_id,
    user_id,
    detail
  )
  values (
    'workspace_admin_revoke',
    p_actor,
    p_actor_user,
    p_grant.run_id,
    p_grant.user_id,
    pg_catalog.jsonb_build_object(
      'grantId', p_grant.id,
      'workspaceId', p_grant.ws_id,
      'roleId', p_grant.role_id,
      'reason', p_reason
    )
  );

  return v_revoked_at;
end;
$$;
revoke all on function private.qa_test_revoke_workspace_admin_row(
  private.qa_workspace_admin_grants,
  text,
  uuid,
  text
) from public, anon, authenticated, service_role;

create function private.qa_test_grant_workspace_admin(
  p_user_id uuid,
  p_ws_id uuid,
  p_operator uuid,
  p_ttl_seconds integer default 3600
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user private.qa_test_users%rowtype;
  v_run private.qa_test_runs%rowtype;
  v_workspace record;
  v_existing private.qa_workspace_admin_grants%rowtype;
  v_now timestamptz := clock_timestamp();
  v_expires_at timestamptz;
  v_grant_id uuid := gen_random_uuid();
  v_role_id uuid;
begin
  if not coalesce((select provisioning_enabled from private.qa_test_user_control), false) then
    raise exception 'QA test user provisioning is disabled' using errcode = '55000';
  end if;

  if p_user_id is null
    or p_ws_id is null
    or p_operator is null
    or p_ttl_seconds is null
    or p_ttl_seconds not between 60 and 14400
  then
    raise exception 'Invalid QA workspace admin grant request' using errcode = '22023';
  end if;

  if p_ws_id = '00000000-0000-0000-0000-000000000000'::uuid then
    raise exception 'QA workspace admin grants cannot target the root workspace'
      using errcode = '42501';
  end if;

  if not private.is_verified_root_staff_operator(p_operator)
    or not public.has_workspace_permission(
      '00000000-0000-0000-0000-000000000000'::uuid, p_operator, 'manage_qa_test_users'
    )
  then
    raise exception 'QA workspace admin grant requires verified root staff'
      using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(7903150603);

  select * into v_user
  from private.qa_test_users
  where user_id = p_user_id
  for update;

  if v_user.user_id is null
    or v_user.state <> 'active'
    or exists (select 1 from private.fleet_smoke_operations where id = p_user_id)
    or not exists (
      select 1
      from auth.users u
      where u.id = p_user_id
        and pg_catalog.lower(u.email) = v_user.email
        and private.is_qa_test_address(u.email)
        and u.raw_app_meta_data -> 'qa_test' = 'true'::jsonb
        and u.raw_app_meta_data ->> 'qa_run' = v_user.run_id
        and (u.banned_until is null or u.banned_until <= v_now)
    )
  then
    raise exception 'Target must be an active QA test user' using errcode = '42501';
  end if;

  select * into v_run
  from private.qa_test_runs
  where id = v_user.run_id
  for update;

  if v_run.id is null
    or v_run.expires_at <= v_now
    or v_run.workspace_id is null
    or v_run.workspace_id <> p_ws_id
    or v_run.workspace_deleted_at is not null
  then
    raise exception 'Target workspace must be an active QA run workspace for this user'
      using errcode = '42501';
  end if;

  select id, creator_id, personal, deleted, name
  into v_workspace
  from public.workspaces
  where id = p_ws_id
  for share;

  if v_workspace.id is null
    or v_workspace.personal is distinct from false
    or v_workspace.deleted is true
    or coalesce(v_workspace.name, '') not like '[QA] %'
    or not exists (
      select 1
      from private.qa_test_users owner_row
      where owner_row.user_id = v_workspace.creator_id
        and owner_row.run_id = v_run.id
    )
  then
    raise exception 'Target workspace must be an active QA run workspace for this user'
      using errcode = '42501';
  end if;

  if v_workspace.creator_id = p_user_id then
    raise exception 'Target QA user is already the owner of this QA workspace'
      using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.workspace_members wm
    where wm.ws_id = p_ws_id
      and wm.user_id = p_user_id
      and wm.type = 'MEMBER'::public.workspace_member_type
    for share of wm
  ) then
    raise exception 'Target QA user is not a member of this QA workspace'
      using errcode = '42501';
  end if;

  -- Sweep any already-expired active grant for this user/workspace first.
  select * into v_existing
  from private.qa_workspace_admin_grants
  where ws_id = p_ws_id
    and user_id = p_user_id
    and revoked_at is null
  for update;

  if v_existing.id is not null then
    if v_existing.expires_at <= v_now then
      perform private.qa_test_revoke_workspace_admin_row(
        v_existing,
        'operator',
        p_operator,
        'expired'
      );
    else
      raise exception 'QA workspace admin grant already active; revoke it before re-granting'
        using errcode = '23505';
    end if;
  end if;

  if public.has_workspace_permission(p_ws_id, p_user_id, 'admin') then
    raise exception 'Target QA user already has workspace admin'
      using errcode = '22023';
  end if;

  v_expires_at := least(
    v_now + pg_catalog.make_interval(secs => p_ttl_seconds),
    v_run.expires_at
  );
  if v_expires_at <= v_now then
    raise exception 'QA test run has expired' using errcode = '42501';
  end if;

  insert into public.workspace_roles (ws_id, name)
  values (
    p_ws_id,
    '[QA] Admin ' || v_run.id || '-' || v_user.ordinal::text || '-' || pg_catalog.substr(v_grant_id::text, 1, 8)
  )
  returning id into v_role_id;

  insert into private.qa_workspace_admin_grants (
    id,
    run_id,
    ws_id,
    user_id,
    role_id,
    operator_user_id,
    granted_at,
    expires_at
  )
  values (
    v_grant_id,
    v_run.id,
    p_ws_id,
    p_user_id,
    v_role_id,
    p_operator,
    v_now,
    v_expires_at
  );

  insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
  values (p_ws_id, v_role_id, 'admin'::public.workspace_role_permission, true);

  insert into public.workspace_role_members (role_id, user_id)
  values (v_role_id, p_user_id);

  insert into private.qa_test_user_events (
    action,
    actor,
    actor_user_id,
    run_id,
    user_id,
    detail
  )
  values (
    'workspace_admin_grant',
    'operator',
    p_operator,
    v_run.id,
    p_user_id,
    pg_catalog.jsonb_build_object(
      'grantId', v_grant_id,
      'workspaceId', p_ws_id,
      'roleId', v_role_id,
      'expiresAt', v_expires_at
    )
  );

  return pg_catalog.jsonb_build_object(
    'grantId', v_grant_id,
    'runId', v_run.id,
    'workspaceId', p_ws_id,
    'userId', p_user_id,
    'email', v_user.email,
    'roleId', v_role_id,
    'role', 'admin',
    'grantedAt', v_now,
    'expiresAt', v_expires_at
  );
end;
$$;
revoke all on function private.qa_test_grant_workspace_admin(uuid, uuid, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function private.qa_test_grant_workspace_admin(uuid, uuid, uuid, integer)
  to service_role;

create function private.qa_test_revoke_workspace_admin(
  p_user_id uuid,
  p_ws_id uuid,
  p_actor text,
  p_actor_user uuid,
  p_reason text default 'manual'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_grant private.qa_workspace_admin_grants%rowtype;
  v_revoked_at timestamptz;
  v_grants jsonb := '[]'::jsonb;
  v_count integer := 0;
begin
  if p_user_id is null
    or p_actor is null
    or p_actor not in ('operator', 'cron')
    or (p_actor = 'operator') is distinct from (p_actor_user is not null)
    or p_reason is null
    or p_reason not in ('manual', 'expired', 'cleanup', 'user_delete')
  then
    raise exception 'Invalid QA workspace admin revoke request' using errcode = '22023';
  end if;

  if not exists (select 1 from private.qa_test_users where user_id = p_user_id) then
    raise exception 'Target must be a QA test user' using errcode = '42501';
  end if;

  for v_grant in
    select *
    from private.qa_workspace_admin_grants
    where user_id = p_user_id
      and (p_ws_id is null or ws_id = p_ws_id)
      and revoked_at is null
    order by granted_at, id
    for update
  loop
    v_revoked_at := private.qa_test_revoke_workspace_admin_row(
      v_grant,
      p_actor,
      p_actor_user,
      p_reason
    );
    v_count := v_count + 1;
    v_grants := v_grants || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'grantId', v_grant.id,
        'runId', v_grant.run_id,
        'workspaceId', v_grant.ws_id,
        'userId', v_grant.user_id,
        'roleId', v_grant.role_id,
        'revokedAt', v_revoked_at,
        'revokeReason', p_reason
      )
    );
  end loop;

  return pg_catalog.jsonb_build_object(
    'revokedCount', v_count,
    'grants', v_grants
  );
end;
$$;
revoke all on function private.qa_test_revoke_workspace_admin(uuid, uuid, text, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function private.qa_test_revoke_workspace_admin(uuid, uuid, text, uuid, text)
  to service_role;

create function private.qa_test_cleanup_workspace_admin_grants(
  p_run_id text,
  p_expired_only boolean,
  p_actor text,
  p_actor_user uuid,
  p_limit integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_grant private.qa_workspace_admin_grants%rowtype;
  v_reason text;
  v_ids jsonb := '[]'::jsonb;
  v_count integer := 0;
begin
  if p_actor is null
    or p_actor not in ('operator', 'cron')
    or (p_actor = 'operator') is distinct from (p_actor_user is not null)
    or p_limit is null
    or p_limit not between 1 and 100
    or (p_run_id is null and not coalesce(p_expired_only, false))
    or (p_run_id is not null and p_run_id !~ '^[a-z0-9]{8}$')
  then
    raise exception 'Invalid QA workspace admin cleanup request' using errcode = '22023';
  end if;

  if not coalesce((select cleanup_enabled from private.qa_test_user_control), false) then
    return pg_catalog.jsonb_build_object(
      'fenced', true,
      'revokedCount', 0,
      'grantIds', '[]'::jsonb
    );
  end if;

  v_reason := case when p_run_id is not null then 'cleanup' else 'expired' end;

  for v_grant in
    select *
    from private.qa_workspace_admin_grants
    where revoked_at is null
      and (
        (p_run_id is not null and run_id = p_run_id)
        or (p_run_id is null and expires_at <= clock_timestamp())
      )
    order by expires_at, id
    limit p_limit
    for update skip locked
  loop
    perform private.qa_test_revoke_workspace_admin_row(
      v_grant,
      p_actor,
      p_actor_user,
      v_reason
    );
    v_count := v_count + 1;
    v_ids := v_ids || pg_catalog.jsonb_build_array(v_grant.id);
  end loop;

  return pg_catalog.jsonb_build_object(
    'fenced', false,
    'revokedCount', v_count,
    'grantIds', v_ids
  );
end;
$$;
revoke all on function private.qa_test_cleanup_workspace_admin_grants(text, boolean, text, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function private.qa_test_cleanup_workspace_admin_grants(text, boolean, text, uuid, integer)
  to service_role;

create function private.qa_test_list_workspace_admin_grants(
  p_run_id text,
  p_user_id uuid,
  p_include_revoked boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'grantId', g.id,
        'runId', g.run_id,
        'workspaceId', g.ws_id,
        'userId', g.user_id,
        'email', u.email,
        'roleId', g.role_id,
        'operatorUserId', g.operator_user_id,
        'grantedAt', g.granted_at,
        'expiresAt', g.expires_at,
        'revokedAt', g.revoked_at,
        'revokeReason', g.revoke_reason,
        'active', (g.revoked_at is null and g.expires_at > clock_timestamp())
      )
      order by g.granted_at desc, g.id
    ),
    '[]'::jsonb
  )
  from (
    select *
    from private.qa_workspace_admin_grants
    where (p_run_id is null or run_id = p_run_id)
      and (p_user_id is null or user_id = p_user_id)
      and (coalesce(p_include_revoked, false) or revoked_at is null)
    order by granted_at desc, id
    limit 500
  ) g
  join private.qa_test_users u on u.user_id = g.user_id
$$;
revoke all on function private.qa_test_list_workspace_admin_grants(text, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function private.qa_test_list_workspace_admin_grants(text, uuid, boolean)
  to service_role;

-- Extend qa_test_begin_delete (from 20261120225500_pin_qa_test_user_definers.sql)
-- to auto-revoke and purge active QA workspace admin grants when deleting a QA
-- account or its run workspace.
create or replace function private.qa_test_begin_delete(p_user_id uuid, p_actor text, p_actor_user uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  v_user private.qa_test_users%rowtype;
  v_run private.qa_test_runs%rowtype;
  v_auth record;
  v_workspace uuid;
  v_grant private.qa_workspace_admin_grants%rowtype;
begin
  if p_actor is null or p_actor not in ('operator', 'cron') then
    raise exception 'Invalid QA test actor' using errcode = '22023';
  end if;
  -- The cleanup stop fence also holds every scheduled deletion that has not
  -- started, not only the next listing.
  if p_actor = 'cron' and not coalesce((select cleanup_enabled from private.qa_test_user_control), false) then
    return pg_catalog.jsonb_build_object('state', 'fenced');
  end if;
  select * into v_user from private.qa_test_users where user_id = p_user_id for update;
  if v_user.user_id is null then
    return pg_catalog.jsonb_build_object('state', 'not_found');
  end if;
  if v_user.state = 'deleted' then
    return pg_catalog.jsonb_build_object('state', 'deleted');
  end if;
  if v_user.state = 'deleting' and v_user.lease_until > clock_timestamp() then
    return pg_catalog.jsonb_build_object('state', 'busy');
  end if;
  select id, email, raw_app_meta_data into v_auth from auth.users where id = p_user_id;
  -- An account Auth created but never marked (an interrupted create) still has
  -- its reserved address and was never activated, so it is removable too.
  if v_auth.id is not null and (pg_catalog.lower(v_auth.email) is distinct from v_user.email
    or not ((v_auth.raw_app_meta_data -> 'qa_test' = 'true'::jsonb
        and v_auth.raw_app_meta_data ->> 'qa_run' = v_user.run_id)
      or (private.qa_test_marker(v_auth.raw_app_meta_data) = '{}'::jsonb
        and v_user.activated_at is null))) then
    raise exception 'Refusing to delete an account without the QA test marker' using errcode = '42501';
  end if;

  update private.qa_test_users set state = 'deleting', lease_until = clock_timestamp() + interval '10 minutes'
  where user_id = p_user_id;
  select * into v_run from private.qa_test_runs where id = v_user.run_id for update;
  if v_run.workspace_id is not null and v_run.workspace_deleted_at is null and not exists (
    select from private.qa_test_users where run_id = v_run.id and user_id <> p_user_id and state in ('pending', 'active')
  ) then
    v_workspace := v_run.workspace_id;
  end if;

  for v_grant in
    select *
    from private.qa_workspace_admin_grants
    where revoked_at is null
      and (user_id = p_user_id or (v_workspace is not null and ws_id = v_workspace))
    order by granted_at, id
    for update
  loop
    perform private.qa_test_revoke_workspace_admin_row(
      v_grant,
      p_actor,
      p_actor_user,
      'user_delete'
    );
  end loop;

  update public.workspace_subscriptions s set status = 'canceled', updated_at = clock_timestamp()
  from private.qa_test_subscriptions q
  where q.subscription_id = s.id and s.polar_subscription_id like 'qa\_test\_%' and q.canceled_at is null
    and (q.user_id = p_user_id or q.ws_id = v_workspace);
  update private.qa_test_subscriptions set canceled_at = clock_timestamp()
  where canceled_at is null and (user_id = p_user_id or ws_id = v_workspace);

  return pg_catalog.jsonb_build_object('state', 'deleting', 'authPresent', v_auth.id is not null,
    'runId', v_user.run_id, 'runWorkspaceId', v_workspace);
end;
$$;
revoke all on function private.qa_test_begin_delete(uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.qa_test_begin_delete(uuid, text, uuid)
  to service_role;

commit;
