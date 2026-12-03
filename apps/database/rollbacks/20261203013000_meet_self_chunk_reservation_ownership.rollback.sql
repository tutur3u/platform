begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Stop new fenced uploads and finish or close all active fenced reservations
-- before restoring the legacy contract.
-- Settle expired dispatch claims through the same accounting authority.
-- tuturuuu: reviewed(dynamic-sql-review): Static query and private settlement call.
do $$
declare
  expired_session uuid;
begin
  for expired_session in
    select distinct c.session_id from public.meet_ai_chunks c
      join private.meet_ai_self_v1_chunk_attempts a on a.chunk_id = c.id
    where c.reservation_state = 'reserved' and a.dispatch_expires_at <= clock_timestamp()
    order by c.session_id
  loop
    perform private.meet_ai_self_v1_expire_owned_dispatches(expired_session);
  end loop;
end;
$$;

lock table private.meet_ai_self_v1_chunk_attempts in access exclusive mode;
-- tuturuuu: reviewed(dynamic-sql-review): Static existence check that aborts on active reservations.
do $$
begin
  if exists (
    select 1 from private.meet_ai_self_v1_chunk_attempts a
    join public.meet_ai_chunks c on c.id = a.chunk_id
    where c.reservation_state = 'reserved'
  ) then
    raise exception 'Fenced Meet reservations are still active' using errcode = '55000';
  end if;
end;
$$;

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

drop function private.meet_ai_self_v1_close_drained(uuid);
drop function private.meet_ai_self_v1_reconcile_dispatch(uuid, uuid);
drop function private.meet_ai_self_v1_expire_owned_dispatches(uuid, uuid);
drop function private.meet_ai_self_v1_settle_owned_chunk(uuid, uuid, text, text, jsonb, numeric);
drop function private.meet_ai_self_v1_mark_owned_dispatch(uuid, uuid, integer, uuid);
drop function private.meet_ai_self_v1_reserve_owned_chunk(uuid, uuid, uuid, uuid,
  integer, bigint, bigint, bigint, bytea, integer, numeric, numeric, uuid);
drop function private.meet_ai_self_v1_mark_dispatch(uuid, uuid, integer);
drop function private.meet_ai_self_v1_settle_chunk(uuid, text, text, jsonb, numeric);
drop function private.meet_ai_self_v1_lock_chunk_attempt(uuid);
drop function private.meet_ai_self_v1_assert_retry_allowed(public.meet_ai_sessions, public.meet_ai_chunks);
drop table private.meet_ai_self_v1_chunk_attempts;

alter function private.meet_ai_self_v1_mark_dispatch_unchecked(uuid, uuid, integer)
  rename to meet_ai_self_v1_mark_dispatch;
alter function private.meet_ai_self_v1_settle_chunk_unchecked(uuid, text, text, jsonb, numeric)
  rename to meet_ai_self_v1_settle_chunk;
-- tuturuuu: reviewed(alter-routine-review): Restores the renamed 20261124114200 routine with its pinned search_path and the explicit ACL below.
alter function private.meet_ai_self_v1_mark_dispatch(uuid, uuid, integer)
  security definer;
-- tuturuuu: reviewed(alter-routine-review): Restores the renamed 20261124114200 routine with its pinned search_path and the explicit ACL below.
alter function private.meet_ai_self_v1_settle_chunk(uuid, text, text, jsonb, numeric)
  security definer;
alter function private.meet_ai_self_v1_close_drained_unchecked(uuid)
  rename to meet_ai_self_v1_close_drained;
-- tuturuuu: reviewed(alter-routine-review): Restores the renamed 20261124114200 routine with its pinned search_path and the explicit ACL below.
alter function private.meet_ai_self_v1_close_drained(uuid) security definer;
revoke all on function private.meet_ai_self_v1_mark_dispatch(uuid, uuid, integer),
  private.meet_ai_self_v1_settle_chunk(uuid, text, text, jsonb, numeric),
  private.meet_ai_self_v1_release_undispatched(uuid),
  private.meet_ai_self_v1_close_drained(uuid) from public, anon, authenticated;
grant execute on function private.meet_ai_self_v1_mark_dispatch(uuid, uuid, integer),
  private.meet_ai_self_v1_settle_chunk(uuid, text, text, jsonb, numeric),
  private.meet_ai_self_v1_release_undispatched(uuid),
  private.meet_ai_self_v1_close_drained(uuid) to service_role;

notify pgrst, 'reload schema';
commit;
