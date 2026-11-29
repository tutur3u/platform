-- ============================================================================
-- 2. Disposable Server-Tagged Meet QA Guest Sessions (Max 60 min)
-- ============================================================================

create table private.qa_meet_guest_sessions (
  id uuid primary key default gen_random_uuid(),
  run_id text not null check (run_id ~ '^[a-z0-9]{8}$'),
  meeting_id uuid not null,
  guest_id uuid not null,
  display_name text not null check (pg_catalog.char_length(pg_catalog.btrim(display_name)) between 1 and 60),
  qa_tag text not null check (qa_tag ~ '^qa-meet-guest:[a-z0-9]{8}$'),
  operator_user_id uuid not null,
  exclude_analytics boolean not null default true check (exclude_analytics),
  exclude_billing boolean not null default true check (exclude_billing),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid,
  check (
    expires_at > created_at
    and expires_at <= created_at + interval '60 minutes'
  )
);

create index qa_meet_guest_sessions_run_idx
  on private.qa_meet_guest_sessions (run_id, created_at desc);

create index qa_meet_guest_sessions_live_idx
  on private.qa_meet_guest_sessions (meeting_id, expires_at)
  where revoked_at is null;

create table private.qa_meet_guest_events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default clock_timestamp(),
  action text not null check (action in ('create', 'revoke', 'cleanup_expired')),
  actor text not null check (actor in ('operator', 'cron')),
  actor_user_id uuid,
  run_id text not null,
  session_id uuid,
  meeting_id uuid,
  qa_tag text not null,
  detail jsonb not null default '{}'::jsonb
    check (pg_catalog.jsonb_typeof(detail) = 'object' and pg_catalog.pg_column_size(detail) <= 1024)
);

alter table private.qa_meet_guest_sessions enable row level security;
alter table private.qa_meet_guest_events enable row level security;

revoke all on table private.qa_meet_guest_sessions, private.qa_meet_guest_events
  from public, anon, authenticated, service_role;
revoke all on sequence private.qa_meet_guest_events_id_seq
  from public, anon, authenticated, service_role;

create function private.qa_meet_guest_create(
  p_session_id uuid,
  p_run_id text,
  p_meeting_id uuid,
  p_guest_id uuid,
  p_display_name text,
  p_operator_user_id uuid,
  p_ttl_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_tag text := 'qa-meet-guest:' || p_run_id;
  v_row private.qa_meet_guest_sessions%rowtype;
begin
  if not coalesce((select provisioning_enabled from private.qa_test_user_control), false) then
    raise exception 'QA provisioning is disabled' using errcode = '55000';
  end if;
  if not private.is_verified_root_staff_operator(p_operator_user_id) then
    raise exception 'Verified Tuturuuu root staff membership required' using errcode = '42501';
  end if;
  if p_ttl_seconds is null or p_ttl_seconds < 60 or p_ttl_seconds > 3600 then
    raise exception 'Meet QA guest session TTL must be between 60s and 3600s' using errcode = '22023';
  end if;
  if p_run_id is null or p_run_id !~ '^[a-z0-9]{8}$' then
    raise exception 'Invalid QA run ID' using errcode = '22023';
  end if;

  insert into private.qa_meet_guest_sessions (
    id,
    run_id,
    meeting_id,
    guest_id,
    display_name,
    qa_tag,
    operator_user_id,
    exclude_analytics,
    exclude_billing,
    created_at,
    expires_at
  )
  values (
    coalesce(p_session_id, gen_random_uuid()),
    p_run_id,
    p_meeting_id,
    p_guest_id,
    pg_catalog.btrim(p_display_name),
    v_tag,
    p_operator_user_id,
    true,
    true,
    v_now,
    v_now + pg_catalog.make_interval(secs => p_ttl_seconds)
  )
  returning * into v_row;

  insert into private.qa_meet_guest_events (
    occurred_at,
    action,
    actor,
    actor_user_id,
    run_id,
    session_id,
    meeting_id,
    qa_tag,
    detail
  )
  values (
    v_now,
    'create',
    'operator',
    p_operator_user_id,
    v_row.run_id,
    v_row.id,
    v_row.meeting_id,
    v_row.qa_tag,
    pg_catalog.jsonb_build_object(
      'guestId', v_row.guest_id,
      'expiresAt', v_row.expires_at,
      'excludeAnalytics', true,
      'excludeBilling', true
    )
  );

  return pg_catalog.jsonb_build_object(
    'sessionId', v_row.id,
    'runId', v_row.run_id,
    'meetingId', v_row.meeting_id,
    'guestId', v_row.guest_id,
    'displayName', v_row.display_name,
    'qaTag', v_row.qa_tag,
    'operatorUserId', v_row.operator_user_id,
    'excludeAnalytics', v_row.exclude_analytics,
    'excludeBilling', v_row.exclude_billing,
    'createdAt', v_row.created_at,
    'expiresAt', v_row.expires_at
  );
end;
$$;
revoke all on function private.qa_meet_guest_create(uuid, text, uuid, uuid, text, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function private.qa_meet_guest_create(uuid, text, uuid, uuid, text, uuid, integer) to service_role;

create function private.qa_meet_guest_is_active(
  p_session_id uuid,
  p_meeting_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1
    from private.qa_meet_guest_sessions s
    where s.id = p_session_id
      and s.meeting_id = p_meeting_id
      and s.revoked_at is null
      and s.expires_at > clock_timestamp()
  )
$$;
revoke all on function private.qa_meet_guest_is_active(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.qa_meet_guest_is_active(uuid, uuid) to service_role;

create function private.qa_meet_guest_revoke(
  p_session_id uuid default null,
  p_run_id text default null,
  p_operator_user_id uuid default null,
  p_expired_only boolean default false,
  p_meeting_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_revoked_ids uuid[];
begin
  if p_operator_user_id is not null
    and not private.is_verified_root_staff_operator(p_operator_user_id) then
    raise exception 'Verified Tuturuuu root staff membership required' using errcode = '42501';
  end if;
  if p_operator_user_id is null and not coalesce(p_expired_only, false) then
    raise exception 'Operator identity required for non-expiry revocation' using errcode = '42501';
  end if;
  if p_session_id is null and p_run_id is null and not coalesce(p_expired_only, false) then
    raise exception 'Specify sessionId, runId, or expiredOnly' using errcode = '22023';
  end if;

  with updated as (
    update private.qa_meet_guest_sessions s
    set revoked_at = v_now,
        revoked_by = p_operator_user_id
    where s.revoked_at is null
      and (p_meeting_id is null or s.meeting_id = p_meeting_id)
      and (p_session_id is null or s.id = p_session_id)
      and (p_run_id is null or s.run_id = p_run_id)
      and (not coalesce(p_expired_only, false) or s.expires_at <= v_now)
    returning s.id, s.run_id, s.meeting_id, s.qa_tag
  ),
  logged as (
    insert into private.qa_meet_guest_events (
      occurred_at,
      action,
      actor,
      actor_user_id,
      run_id,
      session_id,
      meeting_id,
      qa_tag
    )
    select
      v_now,
      case when coalesce(p_expired_only, false) then 'cleanup_expired' else 'revoke' end,
      case when p_operator_user_id is null then 'cron' else 'operator' end,
      p_operator_user_id,
      u.run_id,
      u.id,
      u.meeting_id,
      u.qa_tag
    from updated u
  )
  select coalesce(pg_catalog.array_agg(id), '{}'::uuid[])
  into v_revoked_ids
  from updated;

  return pg_catalog.jsonb_build_object(
    'revokedIds', pg_catalog.to_jsonb(v_revoked_ids),
    'revokedCount', coalesce(pg_catalog.array_length(v_revoked_ids, 1), 0)
  );
end;
$$;
revoke all on function private.qa_meet_guest_revoke(uuid, text, uuid, boolean, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.qa_meet_guest_revoke(uuid, text, uuid, boolean, uuid) to service_role;
