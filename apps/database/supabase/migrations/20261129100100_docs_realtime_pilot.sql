set local lock_timeout = '3s';

create table private.docs_realtime_rooms (
  document_id uuid primary key references public.workspace_documents(id) on delete cascade,
  workspace_id uuid not null,
  epoch uuid not null default gen_random_uuid(),
  expires_at timestamptz not null,
  stopped boolean not null default false,
  seed text not null,
  joins integer not null default 1,
  cursor integer not null default 0,
  hash text
);
alter table private.docs_realtime_rooms enable row level security;
revoke all on private.docs_realtime_rooms from public, anon, authenticated;

create table private.docs_realtime_releases (
  document_id uuid primary key references public.workspace_documents(id) on delete cascade,
  epoch uuid not null
);
alter table private.docs_realtime_releases enable row level security;
revoke all on private.docs_realtime_releases from public, anon, authenticated;
grant select on private.docs_realtime_releases to service_role;

create function private.docs_realtime_available(p_document uuid)
returns boolean
language sql stable set search_path = pg_catalog, pg_temp
as $$
  select not exists (select 1 from private.docs_realtime_releases where document_id = p_document)
$$;
revoke all on function private.docs_realtime_available(uuid) from public, anon, authenticated;
grant execute on function private.docs_realtime_available(uuid) to service_role;

-- tuturuuu: no-grant (trigger)
create function private.docs_realtime_guard()
returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if (tg_op = 'DELETE'
      or current_setting('role', true) is distinct from 'service_role'
      or current_setting('tuturuuu.docs_publish', true) is distinct from old.id::text)
    and exists (select 1 from private.docs_realtime_rooms where document_id = old.id)
  then
    raise exception 'Live document content is owned by its room' using errcode = 'TD001';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function private.docs_realtime_guard() from public, anon, authenticated;
create trigger docs_realtime_guard
before update of content, ws_id, id or delete on public.workspace_documents
for each row execute function private.docs_realtime_guard();

-- tuturuuu: no-grant (trigger)
create function private.docs_realtime_guard_meet()
returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  perform 1 from public.workspace_documents where id = new.document_id for update;
  if exists (select 1 from private.docs_realtime_rooms where document_id = new.document_id) then
    raise exception 'Live document content is owned by its room' using errcode = 'TD001';
  end if;
  return new;
end;
$$;
revoke all on function private.docs_realtime_guard_meet() from public, anon, authenticated;
create trigger docs_realtime_guard_meet
before insert or update of document_id on private.meeting_documents
for each row execute function private.docs_realtime_guard_meet();

create function private.docs_realtime_claim(
  p_workspace uuid, p_document uuid, p_expected jsonb, p_seed text, p_expires timestamptz, p_renew_epoch uuid default null
)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  v_content jsonb;
  v_room private.docs_realtime_rooms;
begin
  select content into strict v_content from public.workspace_documents
    where id = p_document and ws_id = p_workspace for update;
  select * into v_room from private.docs_realtime_rooms where document_id = p_document;
  if p_renew_epoch is not null then
    if not found or v_room.epoch is distinct from p_renew_epoch
      or v_room.stopped or v_room.expires_at <= clock_timestamp() then
      raise exception 'Room renewal closed' using errcode = '40001';
    end if;
    return jsonb_build_object('epoch', v_room.epoch, 'expiresAt', v_room.expires_at);
  end if;
  if found then
    if v_room.stopped or v_room.expires_at <= clock_timestamp() or v_room.joins >= 240 then
      raise exception 'Room admission closed' using errcode = '40001';
    end if;
    update private.docs_realtime_rooms set joins = joins + 1 where document_id = p_document;
  else
    if not private.docs_realtime_available(p_document) then
      raise exception 'Room returned to REST' using errcode = '40001';
    end if;
    if exists (select 1 from private.meeting_documents where document_id = p_document) then
      raise exception 'Meet owns this document' using errcode = '40001';
    end if;
    if v_content is distinct from p_expected then
      raise exception 'Seed revision changed' using errcode = '40001';
    end if;
    if p_seed is null or length(p_seed) > 699052
      or p_expires is null or p_expires <= clock_timestamp()
      or p_expires > clock_timestamp() + interval '24 hours'
    then
      raise exception 'Invalid room seed or lease' using errcode = '22023';
    end if;
    insert into private.docs_realtime_rooms (document_id, workspace_id, seed, expires_at)
      values (p_document, p_workspace, p_seed, p_expires) returning * into v_room;
  end if;
  return jsonb_build_object('epoch', v_room.epoch, 'seed', v_room.seed, 'expiresAt', v_room.expires_at);
end;
$$;

create function private.docs_realtime_publish(
  p_workspace uuid, p_document uuid, p_epoch uuid, p_cursor integer, p_hash text, p_content jsonb
)
returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare v_room private.docs_realtime_rooms;
begin
  perform 1 from public.workspace_documents where id = p_document and ws_id = p_workspace for update;
  if not found then raise exception 'Document missing' using errcode = 'P0002'; end if;
  select * into v_room from private.docs_realtime_rooms
    where document_id = p_document and workspace_id = p_workspace;
  if not found or v_room.epoch is distinct from p_epoch or v_room.stopped
    or v_room.expires_at <= clock_timestamp()
    or p_cursor is null or p_cursor < 1 or p_hash is null or p_hash !~ '^[a-f0-9]{64}$'
    or (p_cursor <= v_room.cursor and (p_cursor <> v_room.cursor or p_hash is distinct from v_room.hash))
  then
    raise exception 'Stale room checkpoint' using errcode = '40001';
  end if;
  if p_cursor = v_room.cursor then return v_room.cursor; end if;
  perform set_config('tuturuuu.docs_publish', p_document::text, true);
  update public.workspace_documents set content = p_content where id = p_document;
  perform set_config('tuturuuu.docs_publish', '', true);
  update private.docs_realtime_rooms set cursor = p_cursor, hash = p_hash where document_id = p_document;
  return p_cursor;
end;
$$;

create function private.docs_realtime_stop(
  p_workspace uuid, p_document uuid, p_epoch uuid,
  p_cursor integer default null, p_hash text default null, p_content jsonb default null
)
returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare v_room private.docs_realtime_rooms;
begin
  perform 1 from public.workspace_documents where id = p_document and ws_id = p_workspace for update;
  if not found then raise exception 'Document missing' using errcode = 'P0002'; end if;
  select * into v_room from private.docs_realtime_rooms where document_id = p_document;
  if not found and exists (select 1 from private.docs_realtime_releases
      where document_id = p_document and epoch = p_epoch) then
    return true;
  end if;
  if not found or v_room.epoch is distinct from p_epoch then
    raise exception 'Room epoch changed' using errcode = '40001';
  end if;
  if p_cursor is null then
    update private.docs_realtime_rooms set stopped = true where document_id = p_document;
  else
    if not v_room.stopped or (p_cursor = -1 and v_room.cursor <> 0)
      or (p_cursor <> -1 and (p_cursor < v_room.cursor or p_cursor > 12000
      or p_hash is null or p_hash !~ '^[a-f0-9]{64}$' or p_content is null
      or (p_cursor = v_room.cursor and v_room.hash is not null and p_hash is distinct from v_room.hash)))
    then
      raise exception 'Invalid room recovery' using errcode = '40001';
    end if;
    if p_cursor <> -1 then
      perform set_config('tuturuuu.docs_publish', p_document::text, true);
      update public.workspace_documents set content = p_content where id = p_document;
      perform set_config('tuturuuu.docs_publish', '', true);
    end if;
    insert into private.docs_realtime_releases (document_id, epoch) values (p_document, p_epoch);
    delete from private.docs_realtime_rooms where document_id = p_document;
  end if;
  return true;
end;
$$;

revoke all on function private.docs_realtime_claim(uuid, uuid, jsonb, text, timestamptz, uuid) from public, anon, authenticated;
revoke all on function private.docs_realtime_publish(uuid, uuid, uuid, integer, text, jsonb) from public, anon, authenticated;
revoke all on function private.docs_realtime_stop(uuid, uuid, uuid, integer, text, jsonb) from public, anon, authenticated;
grant execute on function private.docs_realtime_claim(uuid, uuid, jsonb, text, timestamptz, uuid) to service_role;
grant execute on function private.docs_realtime_publish(uuid, uuid, uuid, integer, text, jsonb) to service_role;
grant execute on function private.docs_realtime_stop(uuid, uuid, uuid, integer, text, jsonb) to service_role;
