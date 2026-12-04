-- Room-capture consent lives in the Meet room Durable Object, which Postgres
-- cannot read. The Meet worker records the room capture revision it read on
-- the legacy session, and the fenced completion function compares it.
--
-- A participant's withdrawal (transcript Decline or Mira Off) first writes a
-- withdrawal fence on the meeting's open legacy sessions, and only then
-- changes the room. The fence update waits for an in-flight completion that
-- holds the session lock, and every completion that locks the session after
-- the fence commits is refused. The fence lasts two minutes: a room call
-- times out within 30 seconds, and a completion refuses a reservation older
-- than 90 seconds, so once the fence lapses no reservation that could have
-- read the room before the withdrawal can still complete.
--
-- Each completion also carries the deadline the Meet worker derived from its
-- last room read, and is refused once the database clock passes it. When a
-- withdrawal can write neither the fence nor the new room revision, the
-- worker waits out that deadline window, plus a two-second clock margin,
-- before acknowledging the withdrawal, so a completion that read the room
-- before it can no longer commit. That holds while the worker clock runs at
-- most two seconds ahead of the database clock; the database cannot verify
-- that assumption. A deadline more than the window plus that margin ahead of
-- the database clock is refused as a tripwire for gross clock skew.
--
-- Only the fenced completion function may complete a legacy chunk or write
-- its text. It marks its own update with a transaction-local setting and
-- clears it before returning. A direct update from an older writer is
-- refused and its provider output is discarded. API roles hold no privilege
-- on meet_ai_chunks, so they cannot reach the update with or without the
-- setting. Completed legacy text is immutable, and a completed legacy chunk
-- never leaves the completed status, so it cannot be failed, re-reserved and
-- rewritten. An identical replay is allowed.
--
-- The Supabase CLI ignores SET LOCAL, so the timeouts are session settings
-- with a reset at the end.
set lock_timeout = '5s';
set statement_timeout = '30s';

alter table public.meet_ai_sessions
  add column room_consent_revision bigint,
  add constraint meet_ai_sessions_room_consent_revision_check
    check (room_consent_revision is null or room_consent_revision >= 0);

comment on column public.meet_ai_sessions.room_consent_revision is
  'Highest room capture revision the Meet worker has recorded for this session.';

alter table public.meet_ai_sessions
  add column room_withdrawal_fenced_until timestamptz;

comment on column public.meet_ai_sessions.room_withdrawal_fenced_until is
  'Legacy chunk completion is refused until this time after a room withdrawal.';

create function private.guard_meet_ai_room_chunk_completion()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if old.status = 'completed'
     and (new.status is distinct from old.status
       or new.transcript is distinct from old.transcript
       or new.usage is distinct from old.usage
       or new.cost_usd is distinct from old.cost_usd) then
    raise exception 'Completed room chunk text is immutable'
      using errcode = '55000';
  end if;
  if old.status is distinct from 'completed'
     and (new.status = 'completed'
       or (new.transcript is not null
         and new.transcript is distinct from old.transcript))
     and coalesce(current_setting('meet_ai.fenced_room_completion', true), '')
       <> 'on' then
    raise exception 'Room chunk completion requires the fenced completion'
      using errcode = '55000';
  end if;
  return new;
end;
$$;

-- tuturuuu: no-grant (trigger)
revoke all on function private.guard_meet_ai_room_chunk_completion()
  from public, anon, authenticated, service_role;

create trigger guard_meet_ai_room_chunk_completion
before update of status, transcript, usage, cost_usd
on public.meet_ai_chunks
for each row
when (new.stream_id is null)
execute function private.guard_meet_ai_room_chunk_completion();

create function public.note_meet_ai_room_consent_revision(
  p_session_id uuid,
  p_revision bigint
) returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  current_revision bigint;
begin
  if p_revision is null or p_revision < 0 then
    raise exception 'Room consent revision is required' using errcode = '55000';
  end if;
  select s.room_consent_revision into current_revision
    from public.meet_ai_sessions s
    where s.id = p_session_id
    for update;
  if not found then
    raise exception 'Session not found' using errcode = '55000';
  end if;
  if current_revision is null or p_revision > current_revision then
    update public.meet_ai_sessions
      set room_consent_revision = p_revision
      where id = p_session_id;
  end if;
end;
$$;

-- Returns the sessions it fenced. A legacy session that opens afterwards is
-- not covered, so the worker records the room revision on it instead.
create function public.fence_meet_ai_room_withdrawal(p_meeting_id uuid)
returns uuid[]
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  fenced uuid[];
begin
  if p_meeting_id is null then
    raise exception 'Meeting is required' using errcode = '55000';
  end if;
  -- The row update waits for any completion holding the session lock.
  with covered as (
    update public.meet_ai_sessions s
      set room_withdrawal_fenced_until = greatest(
        coalesce(s.room_withdrawal_fenced_until, '-infinity'::timestamptz),
        clock_timestamp() + interval '2 minutes')
      where s.meeting_id = p_meeting_id
        and s.protocol = 'legacy'
        and s.ended_at is null
      returning s.id
  )
  select coalesce(array_agg(id order by id), '{}') into fenced from covered;
  return fenced;
end;
$$;

create function public.complete_meet_ai_legacy_chunk(
  p_id uuid,
  p_attempt_id uuid,
  p_transcript text,
  p_usage jsonb,
  p_cost_usd numeric,
  p_consent_revision bigint,
  p_commit_by timestamptz
) returns public.meet_ai_chunks
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  session_id uuid;
  session public.meet_ai_sessions;
  chunk public.meet_ai_chunks;
  checked_at timestamptz;
begin
  if p_consent_revision is null then
    raise exception 'Room consent revision is required' using errcode = '55000';
  end if;
  if p_commit_by is null then
    raise exception 'Room chunk completion requires a commit deadline'
      using errcode = '55000';
  end if;
  select c.session_id into session_id
    from public.meet_ai_chunks c
    where c.id = p_id;
  if not found then
    raise exception 'Chunk not found' using errcode = '55000';
  end if;
  -- Same lock order as reservation: session, then chunk. The clock is read
  -- after both locks so a wait cannot hide an expired reservation.
  select s.* into session
    from public.meet_ai_sessions s
    where s.id = session_id
    for update;
  if not found then
    raise exception 'Session not found' using errcode = '55000';
  end if;
  select c.* into chunk
    from public.meet_ai_chunks c
    where c.id = p_id
    for update;
  if not found then
    raise exception 'Chunk not found' using errcode = '55000';
  end if;
  checked_at := clock_timestamp();
  if chunk.stream_id is not null or chunk.attempt_id is distinct from p_attempt_id
     or chunk.attempt_started_at is null
     or chunk.attempt_started_at <= checked_at - interval '90 seconds' then
    raise exception 'Room chunk completion requires a current reservation'
      using errcode = '55000';
  end if;
  if session.protocol is distinct from 'legacy'
     or session.ended_at is not null
     or session.created_at <= checked_at - interval '3 hours'
     or session.room_consent_revision is distinct from p_consent_revision
     or session.room_withdrawal_fenced_until > checked_at
     or checked_at > p_commit_by
     -- A tripwire for gross clock skew: a deadline further ahead than the
     -- window plus the clock margin comes from a badly fast worker clock.
     or p_commit_by > checked_at + interval '12 seconds' then
    raise exception 'Room chunk completion requires the current consent revision'
      using errcode = '55000';
  end if;
  if chunk.status = 'completed'
     and chunk.transcript is not distinct from p_transcript
     and chunk.usage is not distinct from p_usage
     and chunk.cost_usd is not distinct from p_cost_usd then
    return chunk;
  end if;
  if chunk.status <> 'processing' then
    raise exception 'Completed room chunk text is immutable'
      using errcode = '55000';
  end if;
  perform set_config('meet_ai.fenced_room_completion', 'on', true);
  update public.meet_ai_chunks
    set status = 'completed',
        transcript = p_transcript,
        usage = p_usage,
        cost_usd = p_cost_usd
    where id = p_id
    returning * into chunk;
  perform set_config('meet_ai.fenced_room_completion', '', true);
  return chunk;
end;
$$;

revoke all on function public.note_meet_ai_room_consent_revision(uuid, bigint),
  public.fence_meet_ai_room_withdrawal(uuid),
  public.complete_meet_ai_legacy_chunk(uuid, uuid, text, jsonb, numeric, bigint, timestamptz)
  from public, anon, authenticated;
grant execute on function public.note_meet_ai_room_consent_revision(uuid, bigint),
  public.fence_meet_ai_room_withdrawal(uuid),
  public.complete_meet_ai_legacy_chunk(uuid, uuid, text, jsonb, numeric, bigint, timestamptz)
  to service_role;

reset statement_timeout;
reset lock_timeout;
