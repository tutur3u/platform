begin;

alter table public.workspace_meetings
  add column is_event_room boolean not null default false;

create function private.guard_meet_event_room_marker()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_user not in ('postgres', 'supabase_admin') and
    ((tg_op = 'INSERT' and new.is_event_room)
      or (tg_op = 'UPDATE' and new.is_event_room is distinct from old.is_event_room))
  then
    raise exception 'Event room classification is managed by Meet' using errcode = '42501';
  end if;
  return new;
end;
$$;
-- tuturuuu: no-grant (trigger)
revoke all on function private.guard_meet_event_room_marker() from public, anon, authenticated, service_role;

create trigger guard_meet_event_room_marker
before insert or update of is_event_room on public.workspace_meetings
for each row execute function private.guard_meet_event_room_marker();

create policy meet_event_room_meeting_update on public.workspace_meetings
as restrictive for update to authenticated
using (not is_event_room) with check (not is_event_room);

create table private.meet_event_rooms (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (
    length(slug) between 3 and 64 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    and slug not in ('admin','api','auth','e','help','login','meet','new','r','settings','support')
  ),
  title text not null check (length(btrim(title)) between 1 and 160),
  ws_id uuid not null references public.workspaces(id) on delete restrict,
  meeting_id uuid not null unique references public.workspace_meetings(id) on delete restrict,
  short_link_id uuid not null unique references public.shortened_links(id) on delete restrict,
  short_slug text not null unique check (
    length(short_slug) between 3 and 32 and short_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    and short_slug not in ('admin','api','auth','e','edufest','help','login','meet','new','r','settings','support')
  ),
  host_ids uuid[] not null check (cardinality(host_ids) between 1 and 20),
  co_host_ids uuid[] not null default '{}' check (cardinality(co_host_ids) <= 20),
  access_mode text not null default 'signed_in' check (access_mode in ('link', 'signed_in', 'allowlist')),
  allowlist_user_ids uuid[] not null default '{}' check (cardinality(allowlist_user_ids) <= 100),
  waiting_room boolean not null default true,
  recording boolean not null default false,
  transcription boolean not null default false,
  mira boolean not null default false,
  pinned_qr boolean not null default false,
  default_activities text[] not null default '{}'
    check (cardinality(default_activities) <= 4 and default_activities <@ array['polls', 'forms', 'timer', 'whiteboard']),
  capacity integer not null default 100 check (capacity between 1 and 100),
  enabled boolean not null default true,
  archived_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null,
  updated_by uuid not null
);

create table private.meet_event_room_calls (
  meeting_id uuid primary key references public.workspace_meetings(id) on delete restrict,
  event_room_id uuid not null references private.meet_event_rooms(id) on delete restrict
);

create table private.meet_event_room_audit (
  id bigint generated always as identity primary key,
  event_room_id uuid not null references private.meet_event_rooms(id) on delete restrict,
  actor_id uuid not null,
  action text not null check (action in ('create', 'update', 'archive', 'delete')),
  happened_at timestamptz not null default now()
);

alter table private.meet_event_rooms enable row level security;
alter table private.meet_event_room_calls enable row level security;
alter table private.meet_event_room_audit enable row level security;
revoke all on private.meet_event_rooms, private.meet_event_room_calls, private.meet_event_room_audit
  from public, anon, authenticated, service_role;

create function private.guard_meet_event_short_link()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if (new.slug, new.link, new.expires_at, new.password_hash, new.meet_meeting_id, new.ws_id, new.domain)
      is distinct from (old.slug, old.link, old.expires_at, old.password_hash, old.meet_meeting_id, old.ws_id, old.domain)
    and exists (select 1 from private.meet_event_rooms where short_link_id = old.id)
  then
    raise exception 'Event room alias is managed by Meet' using errcode = '42501';
  end if;
  return new;
end;
$$;
-- tuturuuu: no-grant (trigger)
revoke all on function private.guard_meet_event_short_link() from public, anon, authenticated, service_role;

create trigger guard_meet_event_short_link
before update of slug, link, expires_at, password_hash, meet_meeting_id, ws_id, domain on public.shortened_links
for each row execute function private.guard_meet_event_short_link();

create function private.meet_event_rooms_read(
  p_slug text default null, p_meeting_id uuid default null, p_after uuid default null
)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select case
    when p_meeting_id is not null then (
      select to_jsonb(room)
      from private.meet_event_room_calls call
      join private.meet_event_rooms room on room.id = call.event_room_id
      where call.meeting_id = p_meeting_id
    )
    when p_slug is not null then (
      select to_jsonb(room) from private.meet_event_rooms room where slug = p_slug
    )
    else (
      select coalesce(jsonb_agg(to_jsonb(room) order by room.id), '[]'::jsonb)
      from (
        select * from private.meet_event_rooms
        where deleted_at is null and (p_after is null or id > p_after)
        order by id limit 51
      ) room
    )
  end;
$$;
revoke all on function private.meet_event_rooms_read(text, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.meet_event_rooms_read(text, uuid, uuid) to service_role;

create function private.meet_event_rooms_write(
  p_actor_id uuid, p_action text, p_slug text, p_fields jsonb, p_adopt boolean, p_dry_run boolean
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  root_id constant uuid := '00000000-0000-0000-0000-000000000000';
  destination constant text := 'https://tuturuuu.com/meet/e/' || p_slug;
  current_room private.meet_event_rooms;
  proposed private.meet_event_rooms;
  link_row public.shortened_links;
  alias_id uuid;
  active_call_id uuid;
begin
  if not public.is_org_member(p_actor_id, root_id)
    or not public.has_workspace_permission(root_id, p_actor_id, 'admin')
  then
    return jsonb_build_object('error', 'forbidden');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('meet:event-room:' || p_slug, 0));
  select * into current_room from private.meet_event_rooms where slug = p_slug for update;

  if p_action = 'create' then
    if current_room.id is not null then
      if current_room.deleted_at is null and current_room.archived_at is null
        and (to_jsonb(current_room) - array[
          'id', 'slug', 'meeting_id', 'short_link_id', 'archived_at', 'deleted_at',
          'created_at', 'updated_at', 'created_by', 'updated_by'
        ]) = p_fields then
        return case when p_dry_run then jsonb_build_object('dryRun', true)
          else jsonb_build_object('room', to_jsonb(current_room)) end;
      end if;
      return jsonb_build_object('error', 'slug_taken');
    end if;
  elsif p_action not in ('update', 'archive', 'delete') then
    return jsonb_build_object('error', 'invalid_input');
  elsif current_room.id is null or current_room.deleted_at is not null then
    return jsonb_build_object('error', 'not_found');
  elsif p_action = 'update' and current_room.archived_at is not null then
    return jsonb_build_object('error', 'room_archived');
  end if;

  if p_action = 'update' and p_fields ? 'ws_id' then
    return jsonb_build_object('error', 'invalid_input');
  end if;
  proposed := jsonb_populate_record(current_room, p_fields);
  if p_action in ('create', 'update') and exists (
    select 1 from unnest(proposed.host_ids || proposed.co_host_ids || proposed.allowlist_user_ids) as attendee(user_id)
    where not exists (select 1 from public.users u where u.id = attendee.user_id)
  ) then
    return jsonb_build_object('error', 'invalid_input');
  end if;

  if p_action = 'create' then
    perform 1 from public.workspaces where id = proposed.ws_id for key share;
    if not found then
      return jsonb_build_object('error', 'invalid_input');
    end if;
    if proposed.short_slug is null or proposed.short_slug = 'edufest' then
      return jsonb_build_object('error', 'invalid_input');
    end if;
    select * into link_row from public.shortened_links where slug = proposed.short_slug for update;
    if link_row.id is null and p_adopt then
      return jsonb_build_object('error', 'alias_not_found');
    end if;
    if link_row.id is null and not p_dry_run then
      insert into public.shortened_links (slug, link, domain, ws_id, creator_id)
      values (proposed.short_slug, destination, 'tuturuuu.com', root_id, p_actor_id)
      on conflict (slug) do nothing;
      select * into strict link_row from public.shortened_links where slug = proposed.short_slug for update;
    end if;
    if link_row.id is not null and (
      link_row.ws_id is distinct from root_id or link_row.domain is distinct from 'tuturuuu.com'
      or link_row.link <> destination or link_row.expires_at is not null
      or link_row.password_hash is not null or link_row.meet_meeting_id is not null
      or exists (select 1 from private.meet_event_rooms where short_link_id = link_row.id)
    ) then
      return jsonb_build_object('error', 'alias_conflict');
    end if;
    alias_id := link_row.id;
  end if;

  if p_dry_run then return jsonb_build_object('dryRun', true); end if;
  if p_action = 'update' and proposed is not distinct from current_room
    or p_action = 'archive' and current_room.archived_at is not null then
    return jsonb_build_object('room', to_jsonb(current_room));
  end if;

  if p_action = 'create' or (p_action = 'update' and proposed.enabled) then
    insert into public.workspace_meetings (creator_id, name, ws_id, is_event_room)
    values (p_actor_id, proposed.title, proposed.ws_id, true) returning id into active_call_id;
  end if;

  if p_action = 'create' then
    insert into private.meet_event_rooms (
      slug, title, ws_id, meeting_id, short_link_id, short_slug, host_ids, co_host_ids, access_mode,
      allowlist_user_ids, waiting_room, recording, transcription, mira, pinned_qr, default_activities,
      capacity, enabled, created_by, updated_by
    ) values (
      p_slug, proposed.title, proposed.ws_id, active_call_id, alias_id, proposed.short_slug, proposed.host_ids,
      proposed.co_host_ids, proposed.access_mode, proposed.allowlist_user_ids, proposed.waiting_room,
      proposed.recording, proposed.transcription, proposed.mira, proposed.pinned_qr, proposed.default_activities,
      proposed.capacity, proposed.enabled, p_actor_id, p_actor_id
    ) returning * into current_room;
  elsif p_action = 'update' then
    update private.meet_event_rooms
    set title = proposed.title, meeting_id = coalesce(active_call_id, meeting_id),
      host_ids = proposed.host_ids, co_host_ids = proposed.co_host_ids,
      access_mode = proposed.access_mode, allowlist_user_ids = proposed.allowlist_user_ids,
      waiting_room = proposed.waiting_room, recording = proposed.recording,
      transcription = proposed.transcription, mira = proposed.mira, pinned_qr = proposed.pinned_qr,
      default_activities = proposed.default_activities, capacity = proposed.capacity,
      enabled = proposed.enabled, updated_at = now(), updated_by = p_actor_id
    where id = current_room.id returning * into current_room;
  else
    update private.meet_event_rooms set
      enabled = false, archived_at = coalesce(archived_at, now()),
      deleted_at = case when p_action = 'delete' then now() else null end,
      updated_at = now(), updated_by = p_actor_id
    where id = current_room.id returning * into current_room;
  end if;

  if active_call_id is not null then
    insert into private.meet_event_room_calls (meeting_id, event_room_id)
    values (active_call_id, current_room.id);
  end if;
  insert into private.meet_event_room_audit (event_room_id, actor_id, action)
  values (current_room.id, p_actor_id, p_action);
  return jsonb_build_object('room', to_jsonb(current_room));
end;
$$;
revoke all on function private.meet_event_rooms_write(uuid, text, text, jsonb, boolean, boolean) from public, anon, authenticated, service_role;
grant execute on function private.meet_event_rooms_write(uuid, text, text, jsonb, boolean, boolean) to service_role;

commit;
