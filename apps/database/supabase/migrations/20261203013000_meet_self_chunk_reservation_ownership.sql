begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- The same private token fences the reservation until dispatch and fences all
-- provider settlement after dispatch. The chunk remains the lifecycle owner.
create table private.meet_ai_self_v1_chunk_attempts (
  chunk_id uuid primary key references public.meet_ai_chunks(id) on delete cascade,
  token uuid not null,
  dispatch_expires_at timestamptz
);
alter table private.meet_ai_self_v1_chunk_attempts enable row level security;
revoke all on table private.meet_ai_self_v1_chunk_attempts
  from public, anon, authenticated, service_role;

create or replace function private.guard_meet_ai_self_v1_chunk_state()
returns trigger language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  s public.meet_ai_sessions;
  consent record;
  lease timestamptz;
begin
  if tg_op = 'INSERT' then
    if new.stream_id is null then return new; end if;
    if new.status <> 'processing' or new.transcript is not null or new.usage is not null
       or new.cost_usd is not null or new.dispatch_consent_revision is not null
       or new.reservation_state is distinct from 'reserved'
       or coalesce(new.reserved_cost_usd, 0) <= 0 then
      raise exception 'self_v1 chunks are inserted processing and reserved, without text'
        using errcode = '23514';
    end if;
    -- reserve_chunk names the chunk it inserts in a transaction-local setting,
    -- so a direct insert cannot skip the cost reservation. This guards against
    -- stray writes; it is not a privilege boundary for the service role.
    if current_setting('meet_ai.self_v1_reserve', true) is distinct from new.id::text then
      raise exception 'self_v1 chunks are inserted by meet_ai_self_v1_reserve_chunk'
        using errcode = '55000';
    end if;
    -- guard_meet_ai_chunk has checked the grant, stream state and consent; a
    -- missing admission or stream is left to the composite FK (23503).
    if private.meet_ai_self_v1_upload_fenced(new.session_id, new.account_id) then
      raise exception 'Uploader is fenced by deletion or erasure' using errcode = '55000';
    end if;
    select c.lease_expires_at into lease from private.meet_ai_capture_streams c
      where c.id = new.stream_id and c.session_id = new.session_id
        and c.account_id = new.account_id;
    if found and lease <= now() then
      raise exception 'self_v1 chunks need an unexpired stream lease' using errcode = '55000';
    end if;
    return new;
  end if;
  if old.stream_id is null then return new; end if;
  -- A rearm is a fresh reservation for the same undispatched upload. The
  -- owner-only RPC has already locked the session and checked upload consent.
  if old.status = 'failed' and old.reservation_state = 'released'
     and old.dispatch_consent_revision is null
     and new.status = 'processing' and new.reservation_state = 'reserved'
     and new.dispatch_consent_revision is null
     and new.reserved_cost_usd is not distinct from old.reserved_cost_usd
     and new.transcript is null and new.usage is null and new.cost_usd is null
     and current_setting('meet_ai.self_v1_rearm', true) = new.id::text
     and has_table_privilege(current_user, 'private.meet_ai_self_v1_chunk_attempts', 'UPDATE') then
    return new;
  end if;
  if new.status is distinct from old.status and old.status <> 'processing'
     and not (old.status = 'completed' and new.status = 'discarded') then
    raise exception 'self_v1 chunk outcomes are terminal' using errcode = '55000';
  end if;
  if new.reserved_cost_usd is distinct from old.reserved_cost_usd
     or (new.reservation_state is distinct from old.reservation_state
       and (old.reservation_state is distinct from 'reserved'
         or new.reservation_state is null or new.reservation_state = 'reserved')) then
    raise exception 'self_v1 chunk reservations settle once' using errcode = '55000';
  end if;
  if new.status = 'discarded' and (new.transcript is not null
      or not private.meet_ai_usage_is_text_free(new.usage)) then
    raise exception 'Discarded self_v1 chunks keep no text' using errcode = '23514';
  end if;
  select * into s from public.meet_ai_sessions x where x.id = new.session_id;
  -- Dispatch: once, for a reserved processing chunk of a live, unfenced upload
  -- while capture runs, at the session's current erase generation.
  if old.dispatch_consent_revision is null and new.dispatch_consent_revision is not null then
    if old.status <> 'processing' or old.reservation_state is distinct from 'reserved'
       or not private.meet_ai_self_v1_capturing(s)
       or new.erase_generation is distinct from s.erase_generation then
      raise exception 'self_v1 dispatch needs a reserved chunk while capture runs'
        using errcode = '55000';
    end if;
    perform private.meet_ai_self_v1_lock_live_upload(new.session_id, new.account_id,
      new.stream_id);
  end if;
  -- Text may only be stored under the current dispatch revision, for an
  -- unfenced account at the current erase generation; otherwise the chunk can
  -- only be discarded. Updates that only clear text always pass.
  if new.status = 'completed' and (old.status <> 'completed'
      or (new.transcript is not null and new.transcript is distinct from old.transcript)
      or (new.usage is distinct from old.usage
        and not private.meet_ai_usage_is_text_free(new.usage))) then
    perform 1 from private.meet_ai_session_participants p
      where p.session_id = new.session_id and p.account_id = new.account_id
      for share;
    select * into consent
      from private.meet_ai_self_v1_consent_state(new.session_id, new.account_id);
    if new.dispatch_consent_revision is null or consent.decision is distinct from 'allow'
       or consent.revision is distinct from new.dispatch_consent_revision
       or new.erase_generation is distinct from s.erase_generation
       or private.meet_ai_self_v1_upload_fenced(new.session_id, new.account_id) then
      raise exception 'Completed self_v1 text needs the current dispatch revision'
        using errcode = '55000';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_meet_ai_self_v1_chunk_state()
  from public, anon, authenticated;
grant execute on function private.guard_meet_ai_self_v1_chunk_state()
  to service_role;

-- Keep the existing consent, accounting and state-transition implementation
-- callable only by the guarded definer entry points.
alter function private.meet_ai_self_v1_mark_dispatch(uuid, uuid, integer)
  rename to meet_ai_self_v1_mark_dispatch_unchecked;
alter function private.meet_ai_self_v1_settle_chunk(uuid, text, text, jsonb, numeric)
  rename to meet_ai_self_v1_settle_chunk_unchecked;
alter function private.meet_ai_self_v1_mark_dispatch_unchecked(uuid, uuid, integer)
  security invoker;
alter function private.meet_ai_self_v1_settle_chunk_unchecked(uuid, text, text, jsonb, numeric)
  security invoker;
alter function private.meet_ai_self_v1_close_drained(uuid)
  rename to meet_ai_self_v1_close_drained_unchecked;
alter function private.meet_ai_self_v1_close_drained_unchecked(uuid)
  security invoker;
revoke all on function private.meet_ai_self_v1_mark_dispatch_unchecked(uuid, uuid, integer),
  private.meet_ai_self_v1_settle_chunk_unchecked(uuid, text, text, jsonb, numeric),
  private.meet_ai_self_v1_release_undispatched(uuid),
  private.meet_ai_self_v1_close_drained_unchecked(uuid)
  from public, anon, authenticated, service_role;

-- The session lock serializes the token read with reservation, dispatch,
-- settlement and the session's terminal cleanup.
-- tuturuuu: no-grant (internal)
create function private.meet_ai_self_v1_lock_chunk_attempt(p_chunk_id uuid)
returns uuid language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  owner_session uuid;
  current_token uuid;
begin
  if p_chunk_id is null then
    raise exception 'Missing argument' using errcode = '22023';
  end if;
  select c.session_id into owner_session from public.meet_ai_chunks c
    where c.id = p_chunk_id and c.stream_id is not null;
  if not found then raise exception 'Chunk not found' using errcode = 'P0002'; end if;
  perform private.meet_ai_self_v1_lock_session(owner_session);
  select a.token into current_token from private.meet_ai_self_v1_chunk_attempts a
    where a.chunk_id = p_chunk_id;
  return current_token;
end;
$$;
revoke all on function private.meet_ai_self_v1_lock_chunk_attempt(uuid)
  from public, anon, authenticated, service_role;

-- Workers running the prior schema contract can finish their own in-flight
-- uploads. They cannot dispatch or settle chunks fenced by a newer worker.
create function private.meet_ai_self_v1_mark_dispatch(
  p_chunk_id uuid, p_account_id uuid, p_consent_revision integer
) returns public.meet_ai_chunks
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if private.meet_ai_self_v1_lock_chunk_attempt(p_chunk_id) is not null then
    raise exception 'Chunk requires fenced dispatch' using errcode = '55000';
  end if;
  return private.meet_ai_self_v1_mark_dispatch_unchecked(
    p_chunk_id, p_account_id, p_consent_revision
  );
end;
$$;

create function private.meet_ai_self_v1_settle_chunk(
  p_chunk_id uuid, p_outcome text, p_transcript text, p_usage jsonb, p_cost_usd numeric
) returns public.meet_ai_chunks
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if private.meet_ai_self_v1_lock_chunk_attempt(p_chunk_id) is not null then
    raise exception 'Chunk requires fenced settlement' using errcode = '55000';
  end if;
  return private.meet_ai_self_v1_settle_chunk_unchecked(
    p_chunk_id, p_outcome, p_transcript, p_usage, p_cost_usd
  );
end;
$$;

-- Shared by rearm and a replay of a lost dispatch acknowledgement. The
-- session lock must already be held by the caller.
-- tuturuuu: no-grant (internal)
create function private.meet_ai_self_v1_assert_retry_allowed(
  s public.meet_ai_sessions, c public.meet_ai_chunks
) returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  consent record;
begin
  if not private.meet_ai_self_v1_capturing(s)
     or c.erase_generation is distinct from s.erase_generation
     or (s.capture_state = 'draining' and c.end_ms >
       extract(epoch from (s.cutoff_at - s.created_at)) * 1000 + 2000) then
    raise exception 'Session is not capturing this chunk' using errcode = '55000';
  end if;
  perform private.meet_ai_self_v1_lock_live_upload(s.id, c.account_id, c.stream_id);
  select * into consent from private.meet_ai_self_v1_consent_state(s.id, c.account_id);
  if consent.decision is distinct from 'allow'
     or consent.revision is distinct from c.capture_consent_revision then
    raise exception 'Chunk requires current capture consent' using errcode = '55000';
  end if;
end;
$$;
revoke all on function private.meet_ai_self_v1_assert_retry_allowed(public.meet_ai_sessions, public.meet_ai_chunks)
  from public, anon, authenticated, service_role;

create function private.meet_ai_self_v1_reserve_owned_chunk(
  p_id uuid, p_session_id uuid, p_stream_id uuid, p_account_id uuid,
  p_sequence integer, p_start_sample bigint, p_start_ms bigint, p_end_ms bigint,
  p_content_digest bytea, p_consent_revision integer, p_audio_seconds numeric,
  p_max_cost_usd numeric, p_owner_attempt_id uuid
) returns table (chunk public.meet_ai_chunks, created boolean)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  existed boolean;
  owns_reservation boolean;
  s public.meet_ai_sessions;
  reserved_chunk public.meet_ai_chunks;
begin
  if p_owner_attempt_id is null then
    raise exception 'Reservation owner is required' using errcode = '22023';
  end if;
  s := private.meet_ai_self_v1_lock_session(p_session_id);
  select exists (select 1 from public.meet_ai_chunks c where c.id = p_id)
    into existed;
  reserved_chunk := private.meet_ai_self_v1_reserve_chunk(
    p_id, p_session_id, p_stream_id, p_account_id, p_sequence, p_start_sample,
    p_start_ms, p_end_ms, p_content_digest, p_consent_revision, p_audio_seconds,
    p_max_cost_usd
  );
  if reserved_chunk.start_sample is distinct from p_start_sample
     or reserved_chunk.capture_consent_revision is distinct from p_consent_revision then
    raise exception 'Chunk identity conflict' using errcode = '23505';
  end if;
  owns_reservation := not existed;
  -- The exact chunk identity is the retry authority. An undispatched release
  -- counted audio and sequence already; it only needs its original cost
  -- reserved again. Rotate the release token without changing provenance.
  if reserved_chunk.status = 'failed' and reserved_chunk.reservation_state = 'released'
     and reserved_chunk.dispatch_consent_revision is null then
    perform private.meet_ai_self_v1_assert_retry_allowed(s, reserved_chunk);
    if s.cost_reserved_usd + s.cost_unknown_usd + s.cost_settled_usd
       + reserved_chunk.reserved_cost_usd > s.cost_cap_usd then
      raise exception 'Session cost cap reached' using errcode = '54000';
    end if;
    perform set_config('meet_ai.self_v1_rearm', reserved_chunk.id::text, true);
    update public.meet_ai_chunks c set status = 'processing', reservation_state = 'reserved'
      where c.id = reserved_chunk.id returning * into reserved_chunk;
    perform set_config('meet_ai.self_v1_rearm', '', true);
    update public.meet_ai_sessions x
      set cost_reserved_usd = x.cost_reserved_usd + reserved_chunk.reserved_cost_usd
      where x.id = s.id;
    owns_reservation := true;
  end if;
  if owns_reservation then
    insert into private.meet_ai_self_v1_chunk_attempts(chunk_id, token)
      values (reserved_chunk.id, p_owner_attempt_id)
      on conflict (chunk_id) do update
        set token = excluded.token, dispatch_expires_at = null;
  end if;
  return query select reserved_chunk, owns_reservation;
end;
$$;

-- An exact retry can claim a stranded reservation. Only the request that
-- wins the existing dispatch fence receives settlement authority.
create function private.meet_ai_self_v1_mark_owned_dispatch(
  p_chunk_id uuid, p_account_id uuid, p_consent_revision integer, p_dispatch_token uuid
) returns public.meet_ai_chunks
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  dispatched public.meet_ai_chunks;
  s public.meet_ai_sessions;
begin
  if p_dispatch_token is null then
    raise exception 'Dispatch token is required' using errcode = '22023';
  end if;
  if p_dispatch_token = private.meet_ai_self_v1_lock_chunk_attempt(p_chunk_id) then
    select c.* into dispatched
      from public.meet_ai_chunks c
      join private.meet_ai_self_v1_chunk_attempts a on a.chunk_id = c.id
      where c.id = p_chunk_id and c.account_id = p_account_id and c.status = 'processing'
        and c.reservation_state = 'reserved'
        and c.dispatch_consent_revision = p_consent_revision
        and a.dispatch_expires_at > clock_timestamp();
    if found then
      s := private.meet_ai_self_v1_lock_session(dispatched.session_id);
      perform private.meet_ai_self_v1_assert_retry_allowed(s, dispatched);
      return dispatched;
    end if;
  end if;
  dispatched := private.meet_ai_self_v1_mark_dispatch_unchecked(
    p_chunk_id, p_account_id, p_consent_revision
  );
  insert into private.meet_ai_self_v1_chunk_attempts(chunk_id, token, dispatch_expires_at)
    values (p_chunk_id, p_dispatch_token, clock_timestamp() + interval '2 minutes')
    on conflict (chunk_id) do update
      set token = excluded.token, dispatch_expires_at = excluded.dispatch_expires_at;
  return dispatched;
end;
$$;

create function private.meet_ai_self_v1_settle_owned_chunk(
  p_chunk_id uuid, p_attempt_token uuid, p_outcome text, p_transcript text,
  p_usage jsonb, p_cost_usd numeric
) returns public.meet_ai_chunks
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  current_token uuid;
  expires_at timestamptz;
begin
  current_token := private.meet_ai_self_v1_lock_chunk_attempt(p_chunk_id);
  if p_attempt_token is null or p_attempt_token is distinct from current_token then
    raise exception 'Chunk attempt does not own settlement' using errcode = '55000';
  end if;
  select a.dispatch_expires_at into expires_at
    from private.meet_ai_self_v1_chunk_attempts a where a.chunk_id = p_chunk_id;
  -- Check the wall clock under the session lock, including time spent waiting.
  if expires_at <= clock_timestamp() then
    raise exception 'Dispatch settlement lease expired' using errcode = '55M01';
  end if;
  return private.meet_ai_self_v1_settle_chunk_unchecked(
    p_chunk_id, p_outcome, p_transcript, p_usage, p_cost_usd
  );
end;
$$;

-- Dispatch expires after the provider deadline plus settlement headroom. This
-- only moves an uncertain cost to unknown; it never grants a new dispatch.
-- tuturuuu: no-grant (internal)
create function private.meet_ai_self_v1_expire_owned_dispatches(
  p_session_id uuid, p_chunk_id uuid default null
) returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  expired_cost numeric;
begin
  perform private.meet_ai_self_v1_lock_session(p_session_id);
  with expired as (
    update public.meet_ai_chunks c
      set status = 'failed', reservation_state = 'unknown',
        transcript = null, usage = null, cost_usd = null
      from private.meet_ai_self_v1_chunk_attempts a
      where a.chunk_id = c.id and c.session_id = p_session_id
        and c.status = 'processing' and c.reservation_state = 'reserved'
        and c.dispatch_consent_revision is not null
        and a.dispatch_expires_at <= clock_timestamp()
        and (p_chunk_id is null or c.id = p_chunk_id)
      returning c.reserved_cost_usd
  )
  select coalesce(sum(e.reserved_cost_usd), 0) into expired_cost from expired e;
  update public.meet_ai_sessions s set
    cost_reserved_usd = s.cost_reserved_usd - expired_cost,
    cost_unknown_usd = s.cost_unknown_usd + expired_cost
    where s.id = p_session_id and expired_cost > 0;
end;
$$;
revoke all on function private.meet_ai_self_v1_expire_owned_dispatches(uuid, uuid)
  from public, anon, authenticated, service_role;

create function private.meet_ai_self_v1_reconcile_dispatch(p_chunk_id uuid, p_account_id uuid)
returns public.meet_ai_chunks
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  chunk public.meet_ai_chunks;
begin
  select c.* into chunk from public.meet_ai_chunks c
    where c.id = p_chunk_id and c.account_id = p_account_id and c.stream_id is not null;
  if not found then raise exception 'Chunk not found' using errcode = 'P0002'; end if;
  if chunk.reservation_state = 'reserved' and chunk.dispatch_consent_revision is not null
     and exists (select 1 from private.meet_ai_self_v1_chunk_attempts a
       where a.chunk_id = chunk.id and a.dispatch_expires_at <= clock_timestamp()) then
    perform private.meet_ai_self_v1_expire_owned_dispatches(chunk.session_id, chunk.id);
    select c.* into chunk from public.meet_ai_chunks c where c.id = p_chunk_id;
    if not found then raise exception 'Chunk not found' using errcode = 'P0002'; end if;
  end if;
  return chunk;
end;
$$;

create function private.meet_ai_self_v1_close_drained(p_session_id uuid)
returns public.meet_ai_sessions
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform private.meet_ai_self_v1_expire_owned_dispatches(p_session_id);
  return private.meet_ai_self_v1_close_drained_unchecked(p_session_id);
end;
$$;

revoke all on function private.meet_ai_self_v1_mark_dispatch(uuid, uuid, integer),
  private.meet_ai_self_v1_settle_chunk(uuid, text, text, jsonb, numeric),
  private.meet_ai_self_v1_reserve_owned_chunk(uuid, uuid, uuid, uuid,
    integer, bigint, bigint, bigint, bytea, integer, numeric, numeric, uuid),
  private.meet_ai_self_v1_mark_owned_dispatch(uuid, uuid, integer, uuid),
  private.meet_ai_self_v1_settle_owned_chunk(uuid, uuid, text, text, jsonb, numeric),
  private.meet_ai_self_v1_reconcile_dispatch(uuid, uuid),
  private.meet_ai_self_v1_close_drained(uuid)
  from public, anon, authenticated;
grant execute on function private.meet_ai_self_v1_mark_dispatch(uuid, uuid, integer),
  private.meet_ai_self_v1_settle_chunk(uuid, text, text, jsonb, numeric),
  private.meet_ai_self_v1_reserve_owned_chunk(uuid, uuid, uuid, uuid,
    integer, bigint, bigint, bigint, bytea, integer, numeric, numeric, uuid),
  private.meet_ai_self_v1_mark_owned_dispatch(uuid, uuid, integer, uuid),
  private.meet_ai_self_v1_settle_owned_chunk(uuid, uuid, text, text, jsonb, numeric),
  private.meet_ai_self_v1_reconcile_dispatch(uuid, uuid),
  private.meet_ai_self_v1_close_drained(uuid)
  to service_role;

notify pgrst, 'reload schema';
commit;
