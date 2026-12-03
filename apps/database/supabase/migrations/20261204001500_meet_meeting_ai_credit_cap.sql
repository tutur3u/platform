-- Per-meeting AI credit cap.
--
-- A meeting's AI spend, across every payer and Mira feature, is limited by a
-- cap checked when credits are reserved. The check and the hold run in one
-- transaction under a per-meeting advisory lock, so concurrent requests cannot
-- both fit into the last of a cap, and no caller can reserve meeting credits
-- around it.
--
-- Default rule: a cap of 50,000 credits (US$5 at 1 credit = US$0.0001)
-- applies to a request when its meeting is an event room or the request is
-- billed to a workspace with an unlimited allowance; those funds have no
-- balance behind them. Hosts can set a custom cap between 500 and 1,000,000
-- credits on any meeting, and can turn the cap off only where the default does
-- not apply.
--
-- Used credits are the holds tagged with the meeting id that are reserved
-- (whatever their expiry, since a reserved hold can still commit) or
-- committed. A refused admit writes nothing, so a retry after a refusal never
-- adds to the total. An idempotent replay of an admitted Studio run is passed
-- through without a second check. The partial index that serves the usage sum
-- is built concurrently by 20261204001600; until it exists the sum scans and
-- stays correct.
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.meet_ai_credit_caps (
  meeting_id uuid primary key
    references public.workspace_meetings (id) on delete cascade,
  -- null: the host turned the cap off for a meeting the default does not cover.
  cap numeric(14, 4) check (cap is null or cap between 500 and 1000000),
  set_by uuid not null,
  updated_at timestamptz not null default now()
);
comment on table private.meet_ai_credit_caps is
  'Host-set per-meeting AI credit caps. No row means the default rule applies; a null cap means the cap is off.';
alter table private.meet_ai_credit_caps enable row level security;
revoke all on table private.meet_ai_credit_caps
  from public, anon, authenticated, service_role;
grant select on table private.meet_ai_credit_caps to service_role;

create or replace function private.meet_ai_credit_cap_default()
returns numeric
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$ select 50000::numeric $$;

-- Whether the default cap covers spend in this meeting billed to p_billing_ws_id.
create or replace function private.meet_ai_credit_cap_default_applies(
  p_meeting_id uuid,
  p_billing_ws_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce((select m.is_event_room from public.workspace_meetings m
                    where m.id = p_meeting_id), false)
    or (p_billing_ws_id is not null
        and private.ai_credit_workspace_unlimited(p_billing_ws_id));
$$;

create or replace function private.meet_ai_credit_used(p_meeting_id uuid)
returns numeric
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(sum(r.amount), 0)
  from private.ai_credit_reservations r
  where r.status in ('reserved', 'committed')
    and r.metadata ? 'meetingId'
    and r.metadata ->> 'meetingId' = p_meeting_id::text;
$$;

-- The cap in force for spend billed to p_billing_ws_id, its mode and usage.
-- remaining is null when no cap applies.
create or replace function private.meet_ai_credit_cap_state(
  p_meeting_id uuid,
  p_billing_ws_id uuid
)
returns table (
  cap numeric,
  used numeric,
  remaining numeric,
  mode text,
  default_applies boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_row private.meet_ai_credit_caps;
  v_default boolean := private.meet_ai_credit_cap_default_applies(p_meeting_id, p_billing_ws_id);
  v_used numeric := private.meet_ai_credit_used(p_meeting_id);
  v_cap numeric;
  v_mode text;
begin
  select * into v_row from private.meet_ai_credit_caps where meeting_id = p_meeting_id;
  if v_row.meeting_id is null then
    v_mode := 'default';
    v_cap := case when v_default then private.meet_ai_credit_cap_default() end;
  elsif v_row.cap is not null then
    v_mode := 'custom';
    v_cap := v_row.cap;
  elsif v_default then
    -- A stored "off" never removes a cap the default requires.
    v_mode := 'default';
    v_cap := private.meet_ai_credit_cap_default();
  else
    v_mode := 'off';
    v_cap := null;
  end if;
  return query select v_cap, v_used,
    case when v_cap is null then null else greatest(v_cap - v_used, 0) end,
    v_mode, v_default;
end;
$$;

-- Serializes cap checks for the meeting until the caller's transaction ends
-- and reports whether p_amount more credits fit under the cap.
create or replace function private.meet_ai_credit_cap_admits(
  p_meeting_id uuid,
  p_billing_ws_id uuid,
  p_amount numeric
)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_state record;
begin
  perform pg_advisory_xact_lock(
    hashtextextended('meet_ai_credit_cap:' || p_meeting_id::text, 0));
  select * into v_state from private.meet_ai_credit_cap_state(p_meeting_id, p_billing_ws_id);
  return v_state.cap is null or v_state.used + greatest(p_amount, 0) <= v_state.cap;
end;
$$;

-- Host writes. The caller authorizes the host; this enforces the bounds and
-- refuses turning the cap off where the default applies.
create or replace function private.set_meet_ai_credit_cap(
  p_meeting_id uuid,
  p_room_payer_ws_id uuid,
  p_mode text,
  p_cap numeric,
  p_actor_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_actor_id is null then
    raise exception 'Actor required' using errcode = '22023';
  end if;
  if p_mode = 'default' then
    delete from private.meet_ai_credit_caps where meeting_id = p_meeting_id;
  elsif p_mode = 'custom' then
    if p_cap is null or p_cap < 500 or p_cap > 1000000 then
      raise exception 'MEETING_CREDIT_CAP_OUT_OF_RANGE' using errcode = '22023';
    end if;
    insert into private.meet_ai_credit_caps (meeting_id, cap, set_by)
    values (p_meeting_id, p_cap, p_actor_id)
    on conflict (meeting_id) do update
      set cap = excluded.cap, set_by = excluded.set_by, updated_at = now();
  elsif p_mode = 'off' then
    if private.meet_ai_credit_cap_default_applies(p_meeting_id, p_room_payer_ws_id) then
      raise exception 'MEETING_CREDIT_CAP_REQUIRED' using errcode = '22023';
    end if;
    insert into private.meet_ai_credit_caps (meeting_id, cap, set_by)
    values (p_meeting_id, null, p_actor_id)
    on conflict (meeting_id) do update
      set cap = null, set_by = excluded.set_by, updated_at = now();
  else
    raise exception 'Invalid cap mode' using errcode = '22023';
  end if;
end;
$$;

-- Live: admit the largest hold begin_ai_live_session can take (2,000).
create or replace function private.begin_meeting_ai_live_session(
  p_user_id uuid, p_access_ws_id uuid, p_billing_ws_id uuid,
  p_model_id text, p_expires_at timestamptz, p_app text, p_meeting_id uuid
) returns table(success boolean, live_session_id uuid, reservation_id uuid,
  reserved_credits numeric, error_code text)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare result record;
begin
  if p_app is null or p_app not in ('meet', 'parley') then raise exception 'Invalid meeting app'; end if;
  if not exists (select 1 from public.workspace_meetings
    where id = p_meeting_id and ws_id = p_access_ws_id) then
    raise exception 'Invalid meeting workspace';
  end if;
  if not private.meet_ai_credit_cap_admits(p_meeting_id, p_billing_ws_id, 2000) then
    return query select false, null::uuid, null::uuid, null::numeric,
      'MEETING_CREDIT_CAP_REACHED'::text;
    return;
  end if;
  select * into result from private.begin_ai_live_session(
    p_user_id, p_access_ws_id, p_billing_ws_id, p_model_id, p_expires_at);
  if result.success then
    update private.ai_credit_reservations
      set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'app', p_app, 'source', p_app || '_live', 'meetingId', p_meeting_id)
      where id = result.reservation_id;
  end if;
  return query select result.success, result.live_session_id,
    result.reservation_id, result.reserved_credits, result.error_code;
end;
$$;

-- Server: the meeting-scoped Studio run. The hold is tagged with the meeting.
create or replace function private.begin_meeting_ai_studio_run(
  p_request_id text,
  p_ws_id uuid,
  p_user_id uuid,
  p_api_key_id uuid,
  p_model_id text,
  p_feature text,
  p_reserved_credits numeric,
  p_idempotency_key text,
  p_metadata jsonb,
  p_meeting_id uuid
)
returns table (
  success boolean,
  run_id uuid,
  reservation_id uuid,
  remaining_credits numeric,
  error_code text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_meeting_id is null then
    raise exception 'Meeting required' using errcode = '22023';
  end if;
  if not (p_idempotency_key is not null and exists (
      select 1 from private.ai_studio_runs r
       where r.ws_id = p_ws_id
         and r.api_key_id is not distinct from p_api_key_id
         and r.idempotency_key = p_idempotency_key))
     and not private.meet_ai_credit_cap_admits(p_meeting_id, p_ws_id, p_reserved_credits) then
    return query select false, null::uuid, null::uuid, null::numeric,
      'MEETING_CREDIT_CAP_REACHED'::text;
    return;
  end if;
  return query select * from private.begin_ai_studio_run(
    p_request_id, p_ws_id, p_user_id, p_api_key_id, p_model_id, p_feature,
    p_reserved_credits, p_idempotency_key,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('meetingId', p_meeting_id));
end;
$$;

-- The default, applies, used and admits helpers are internal to the
-- reservation functions and the cap state, and keep no API grant.
-- tuturuuu: no-grant (internal)
revoke all on function
  private.meet_ai_credit_cap_default(),
  private.meet_ai_credit_cap_default_applies(uuid, uuid),
  private.meet_ai_credit_used(uuid),
  private.meet_ai_credit_cap_state(uuid, uuid),
  private.meet_ai_credit_cap_admits(uuid, uuid, numeric),
  private.set_meet_ai_credit_cap(uuid, uuid, text, numeric, uuid),
  private.begin_meeting_ai_studio_run(text, uuid, uuid, uuid, text, text, numeric, text, jsonb, uuid)
  from public, anon, authenticated;
revoke all on function private.meet_ai_credit_cap_admits(uuid, uuid, numeric)
  from service_role;
grant execute on function
  private.meet_ai_credit_cap_state(uuid, uuid),
  private.set_meet_ai_credit_cap(uuid, uuid, text, numeric, uuid),
  private.begin_meeting_ai_studio_run(text, uuid, uuid, uuid, text, text, numeric, text, jsonb, uuid)
  to service_role;
revoke all on function private.begin_meeting_ai_live_session(uuid, uuid, uuid, text, timestamptz, text, uuid)
  from public, anon, authenticated;
grant execute on function private.begin_meeting_ai_live_session(uuid, uuid, uuid, text, timestamptz, text, uuid)
  to service_role;
