-- Persists Meet activity instances per workspace + meeting series (same room,
-- Upskii class, calendar invitation series, or linked Workspace Project) so
-- activities auto-create once, reuse across reopens and recurring sessions,
-- and let managers switch between existing instances or start fresh ones.
--
--   * Lives in private and is service-only for clients; RLS is enabled with a
--     workspace-membership policy for authenticated reads (defense in depth)
--     and a service_role policy. Direct client grants remain revoked.
--   * All reads and mutations go through actor-bound SECURITY DEFINER RPCs
--     that verify active workspace MEMBER status (and host/admin for writes).
--   * At most one active instance exists per (ws_id, series_key, activity_kind)
--     enforced by a partial unique index and serialized via advisory locks.
--   * First-party resources (workspace_whiteboards, learn_playgrounds,
--     workspace_documents) stay in their existing tables and are referenced by
--     external_resource_id; live-activity snapshots use bounded metadata jsonb.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.meet_activity_instances (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces (id) on delete cascade,
  series_key text not null,
  meeting_id uuid references public.workspace_meetings (id) on delete set null,
  activity_kind text not null,
  title text not null,
  external_resource_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  is_active boolean not null default false,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  constraint meet_activity_instances_series_key_check
    check (char_length(btrim(series_key)) between 1 and 280),
  constraint meet_activity_instances_kind_check
    check (
      activity_kind in (
        'board',
        'programming',
        'document',
        'polls',
        'quiz',
        'live-qa',
        'live-flashcards',
        'live-game',
        'live-icebreaker',
        'live-assessment',
        'upskii',
        'pen-whiteboard',
        'timers',
        'whiteboard',
        'breakouts'
      )
    ),
  constraint meet_activity_instances_title_check
    check (char_length(btrim(title)) between 1 and 120),
  constraint meet_activity_instances_metadata_check
    check (
      jsonb_typeof(metadata) = 'object'
      and octet_length(metadata::text) <= 65536
    )
);

comment on table private.meet_activity_instances is
  'Persists Meet activity instances per workspace and meeting series for create-once reuse, switching, and fresh instance creation.';

create index meet_activity_instances_scope_idx
  on private.meet_activity_instances (ws_id, series_key, activity_kind, last_used_at desc);

create index meet_activity_instances_ws_kind_idx
  on private.meet_activity_instances (ws_id, activity_kind, last_used_at desc);

create index meet_activity_instances_meeting_idx
  on private.meet_activity_instances (meeting_id)
  where meeting_id is not null;

create unique index meet_activity_instances_active_idx
  on private.meet_activity_instances (ws_id, series_key, activity_kind)
  where is_active = true;

create unique index meet_activity_instances_resource_idx
  on private.meet_activity_instances (ws_id, series_key, activity_kind, external_resource_id)
  where external_resource_id is not null;

alter table private.meet_activity_instances enable row level security;

revoke all on table private.meet_activity_instances from public, anon, authenticated;
grant select, insert, update, delete on table private.meet_activity_instances to service_role;

create policy meet_activity_instances_service
  on private.meet_activity_instances
  for all
  to service_role
  using (true)
  with check (true);

create policy meet_activity_instances_member_select
  on private.meet_activity_instances
  for select
  to authenticated
  using (public.is_org_member(auth.uid(), ws_id));

-- Keep every activity instance bound to its workspace and immutable scope.
-- tuturuuu: no-grant (trigger)
create function private.guard_meet_activity_instance_scope()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_meeting_ws_id uuid;
begin
  if tg_op = 'UPDATE' then
    if new.ws_id is distinct from old.ws_id
      or new.series_key is distinct from old.series_key
      or new.activity_kind is distinct from old.activity_kind
    then
      raise exception 'Activity instance scope is immutable'
        using errcode = '55000';
    end if;
    new.updated_at := pg_catalog.now();
  end if;

  if new.meeting_id is not null then
    select m.ws_id into v_meeting_ws_id
    from public.workspace_meetings m
    where m.id = new.meeting_id
    for share;

    if v_meeting_ws_id is distinct from new.ws_id then
      raise exception 'Activity instance meeting must match its workspace'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.guard_meet_activity_instance_scope()
  from public, anon, authenticated, service_role;

create trigger guard_meet_activity_instance_scope
  before insert or update on private.meet_activity_instances
  for each row
  execute function private.guard_meet_activity_instance_scope();

-- Reject moving a meeting across workspaces while referenced by instances.
-- tuturuuu: no-grant (trigger)
create function private.guard_meet_activity_instance_meeting_move()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.ws_id is distinct from old.ws_id then
    perform private.require_read_committed();

    if exists (
      select 1
      from private.meet_activity_instances i
      where i.meeting_id = old.id
    ) then
      raise exception 'A meeting referenced by Meet activity instances cannot change workspace'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.guard_meet_activity_instance_meeting_move()
  from public, anon, authenticated, service_role;

create trigger guard_meet_activity_instance_meeting_move
  before update of ws_id
  on public.workspace_meetings
  for each row
  execute function private.guard_meet_activity_instance_meeting_move();

-- True for the meeting host or a workspace admin who is an active MEMBER.
-- tuturuuu: no-grant (internal)
create function private.meet_activity_can_manage(
  p_actor_id uuid,
  p_meeting_id uuid
) returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(
    (
      select public.is_org_member(p_actor_id, m.ws_id)
        and (
          m.creator_id = p_actor_id
          or public.has_workspace_permission(m.ws_id, p_actor_id, 'admin')
        )
      from public.workspace_meetings m
      where m.id = p_meeting_id
    ),
    false
  );
$$;

revoke all on function private.meet_activity_can_manage(uuid, uuid)
  from public, anon, authenticated, service_role;

-- Resolves the deterministic meeting series key for a workspace meeting:
--   1. Upskii live class room (`class:<class_id>`)
--   2. Calendar invitation series (`calendar:<ical_uid>`)
--   3. Linked Workspace Project (`project:<project_id>`)
--   4. Same room fallback (`meeting:<meeting_id>`)
create function private.resolve_meet_series_key(
  p_meeting_id uuid
) returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ws_id uuid;
  v_key text;
begin
  if p_meeting_id is null then
    return null;
  end if;

  select m.ws_id into v_ws_id
  from public.workspace_meetings m
  where m.id = p_meeting_id;

  if v_ws_id is null then
    return null;
  end if;

  select 'class:' || r.class_id into v_key
  from private.upskii_live_class_rooms r
  where r.meeting_id = p_meeting_id
  limit 1;

  if v_key is not null then
    return v_key;
  end if;

  select 'calendar:' || s.ical_uid into v_key
  from private.calendar_event_invitation_settings s
  where s.meet_meeting_id = p_meeting_id
    and s.ws_id = v_ws_id
  order by s.created_at asc, s.event_id asc
  limit 1;

  if v_key is not null then
    return v_key;
  end if;

  select 'project:' || l.project_id::text into v_key
  from private.task_project_links l
  where l.ws_id = v_ws_id
    and l.entity_kind = 'meeting'
    and l.entity_id = p_meeting_id
  order by l.created_at asc, l.project_id asc
  limit 1;

  if v_key is not null then
    return v_key;
  end if;

  return 'meeting:' || p_meeting_id::text;
end;
$$;

-- Lists instances in a meeting's workspace + series for active workspace members.
create function private.list_meet_activity_instances(
  p_actor_id uuid,
  p_meeting_id uuid,
  p_activity_kind text default null
) returns setof private.meet_activity_instances
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ws_id uuid;
  v_series_key text;
begin
  if p_actor_id is null or p_meeting_id is null then
    raise exception 'Invalid activity instance query' using errcode = '22023';
  end if;

  select m.ws_id into v_ws_id
  from public.workspace_meetings m
  where m.id = p_meeting_id;

  if v_ws_id is null or public.is_org_member(p_actor_id, v_ws_id) is distinct from true then
    raise exception 'Workspace membership required' using errcode = '42501';
  end if;

  v_series_key := private.resolve_meet_series_key(p_meeting_id);

  return query
  select i.*
  from private.meet_activity_instances i
  where i.ws_id = v_ws_id
    and i.series_key = v_series_key
    and (p_activity_kind is null or i.activity_kind = p_activity_kind)
  order by i.is_active desc, i.last_used_at desc, i.created_at desc
  limit 50;
end;
$$;

-- Idempotently reuses, links, or creates a fresh activity instance for the
-- meeting's workspace + series. Serialized per (ws_id, series_key, kind).
create function private.upsert_meet_activity_instance(
  p_actor_id uuid,
  p_meeting_id uuid,
  p_activity_kind text,
  p_title text,
  p_external_resource_id uuid default null,
  p_metadata jsonb default '{}'::jsonb,
  p_mode text default 'reuse_or_create'
) returns private.meet_activity_instances
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ws_id uuid;
  v_host_id uuid;
  v_series_key text;
  v_clean_title text;
  v_meta jsonb;
  v_row private.meet_activity_instances;
  v_count integer;
begin
  v_clean_title := btrim(coalesce(p_title, ''));
  v_meta := coalesce(p_metadata, '{}'::jsonb);

  if p_actor_id is null
    or p_meeting_id is null
    or p_activity_kind is null
    or p_activity_kind not in (
      'board', 'programming', 'document', 'polls', 'quiz', 'live-qa',
      'live-flashcards', 'live-game', 'live-icebreaker', 'live-assessment',
      'upskii', 'pen-whiteboard', 'timers', 'whiteboard', 'breakouts'
    )
    or char_length(v_clean_title) not between 1 and 120
    or jsonb_typeof(v_meta) <> 'object'
    or octet_length(v_meta::text) > 65536
    or p_mode is null
    or p_mode not in ('reuse_or_create', 'create_fresh', 'link_or_activate')
    or (p_mode = 'link_or_activate' and p_external_resource_id is null)
  then
    raise exception 'Invalid activity instance request' using errcode = '22023';
  end if;

  select m.ws_id, m.creator_id into v_ws_id, v_host_id
  from public.workspace_meetings m
  where m.id = p_meeting_id
  for share;

  if private.meet_activity_can_manage(p_actor_id, p_meeting_id) is distinct from true then
    raise exception 'Only the meeting host or a workspace admin can manage activity instances'
      using errcode = '42501';
  end if;

  if p_external_resource_id is not null then
    if p_activity_kind = 'board' then
      perform 1 from public.workspace_whiteboards b
      where b.id = p_external_resource_id
        and b.ws_id = v_ws_id
        and b.archived_at is null
      for share;
    elsif p_activity_kind = 'programming' and p_actor_id = v_host_id then
      if v_meta->>'kind' = 'playground' then
        perform 1 from private.learn_playgrounds p
        where p.id = p_external_resource_id and p.actor_id = v_host_id
        for share;
      elsif v_meta->>'kind' = 'problem' then
        perform 1 from private.learn_programming_problems p
        where p.id = p_external_resource_id
          and (p.ws_id = v_ws_id or p.ws_id is null)
          and p.status = 'published'
        for share;
      else
        raise exception 'Invalid programming resource kind' using errcode = '22023';
      end if;
    else
      raise exception 'Activity cannot link this resource' using errcode = '22023';
    end if;
    if not found then
      raise exception 'Activity resource not found' using errcode = 'P0002';
    end if;
  end if;

  v_series_key := private.resolve_meet_series_key(p_meeting_id);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'meet_activity:' || v_ws_id::text || ':' || v_series_key || ':' || p_activity_kind,
      0
    )
  );

  if p_mode = 'reuse_or_create' then
    select * into v_row
    from private.meet_activity_instances i
    where i.ws_id = v_ws_id
      and i.series_key = v_series_key
      and i.activity_kind = p_activity_kind
    order by i.is_active desc, i.last_used_at desc, i.created_at desc
    limit 1
    for update;

    if v_row.id is not null then
      update private.meet_activity_instances i
      set is_active = false
      where i.ws_id = v_ws_id
        and i.series_key = v_series_key
        and i.activity_kind = p_activity_kind
        and i.is_active = true
        and i.id <> v_row.id;

      update private.meet_activity_instances i
      set is_active = true,
        meeting_id = p_meeting_id,
        last_used_at = pg_catalog.now()
      where i.id = v_row.id
      returning * into v_row;

      return v_row;
    end if;
  elsif p_mode = 'link_or_activate' and p_external_resource_id is not null then
    select * into v_row
    from private.meet_activity_instances i
    where i.ws_id = v_ws_id
      and i.series_key = v_series_key
      and i.activity_kind = p_activity_kind
      and i.external_resource_id = p_external_resource_id
    for update;

    if v_row.id is not null then
      update private.meet_activity_instances i
      set is_active = false
      where i.ws_id = v_ws_id
        and i.series_key = v_series_key
        and i.activity_kind = p_activity_kind
        and i.is_active = true
        and i.id <> v_row.id;

      update private.meet_activity_instances i
      set is_active = true,
        title = v_clean_title,
        metadata = v_meta,
        meeting_id = p_meeting_id,
        last_used_at = pg_catalog.now()
      where i.id = v_row.id
      returning * into v_row;

      return v_row;
    end if;
  end if;

  select count(*)::integer into v_count
  from private.meet_activity_instances i
  where i.ws_id = v_ws_id
    and i.series_key = v_series_key
    and i.activity_kind = p_activity_kind;

  if v_count >= 50 then
    raise exception 'Activity instance limit reached for this meeting series'
      using errcode = '54000';
  end if;

  update private.meet_activity_instances i
  set is_active = false
  where i.ws_id = v_ws_id
    and i.series_key = v_series_key
    and i.activity_kind = p_activity_kind
    and i.is_active = true;

  insert into private.meet_activity_instances (
    ws_id,
    series_key,
    meeting_id,
    activity_kind,
    title,
    external_resource_id,
    metadata,
    is_active,
    created_by
  ) values (
    v_ws_id,
    v_series_key,
    p_meeting_id,
    p_activity_kind,
    v_clean_title,
    p_external_resource_id,
    v_meta,
    true,
    p_actor_id
  )
  returning * into v_row;

  return v_row;
end;
$$;

-- Activates an existing instance belonging to the meeting's workspace + series.
create function private.activate_meet_activity_instance(
  p_actor_id uuid,
  p_meeting_id uuid,
  p_instance_id uuid
) returns private.meet_activity_instances
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ws_id uuid;
  v_series_key text;
  v_activity_kind text;
  v_row private.meet_activity_instances;
begin
  if p_actor_id is null or p_meeting_id is null or p_instance_id is null then
    raise exception 'Invalid activity instance activation' using errcode = '22023';
  end if;

  if private.meet_activity_can_manage(p_actor_id, p_meeting_id) is distinct from true then
    raise exception 'Only the meeting host or a workspace admin can switch activity instances'
      using errcode = '42501';
  end if;

  select m.ws_id into v_ws_id
  from public.workspace_meetings m
  where m.id = p_meeting_id
  for share;

  v_series_key := private.resolve_meet_series_key(p_meeting_id);

  -- Scope columns are immutable, so resolve activity_kind before taking the
  -- scope advisory lock to preserve the same lock order as upsert.
  select i.activity_kind into v_activity_kind
  from private.meet_activity_instances i
  where i.id = p_instance_id
    and i.ws_id = v_ws_id
    and i.series_key = v_series_key;

  if v_activity_kind is null then
    raise exception 'Activity instance missing' using errcode = 'P0002';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'meet_activity:' || v_ws_id::text || ':' || v_series_key || ':' || v_activity_kind,
      0
    )
  );

  select * into v_row
  from private.meet_activity_instances i
  where i.id = p_instance_id
    and i.ws_id = v_ws_id
    and i.series_key = v_series_key
  for update;

  if v_row.id is null then
    raise exception 'Activity instance missing' using errcode = 'P0002';
  end if;

  update private.meet_activity_instances i
  set is_active = false
  where i.ws_id = v_ws_id
    and i.series_key = v_series_key
    and i.activity_kind = v_row.activity_kind
    and i.is_active = true
    and i.id <> v_row.id;

  update private.meet_activity_instances i
  set is_active = true,
    meeting_id = p_meeting_id,
    last_used_at = pg_catalog.now()
  where i.id = v_row.id
  returning * into v_row;

  return v_row;
end;
$$;

-- Saves bounded metadata/title updates on an instance in the meeting's series.
create function private.update_meet_activity_instance_state(
  p_actor_id uuid,
  p_meeting_id uuid,
  p_instance_id uuid,
  p_title text default null,
  p_metadata jsonb default null
) returns private.meet_activity_instances
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ws_id uuid;
  v_series_key text;
  v_clean_title text;
  v_row private.meet_activity_instances;
begin
  if p_actor_id is null or p_meeting_id is null or p_instance_id is null then
    raise exception 'Invalid activity instance update' using errcode = '22023';
  end if;

  if p_title is not null then
    v_clean_title := btrim(p_title);
    if char_length(v_clean_title) not between 1 and 120 then
      raise exception 'Invalid activity instance title' using errcode = '22023';
    end if;
  end if;

  if p_metadata is not null and (
    jsonb_typeof(p_metadata) <> 'object'
    or octet_length(p_metadata::text) > 65536
  ) then
    raise exception 'Invalid activity instance metadata' using errcode = '22023';
  end if;

  if private.meet_activity_can_manage(p_actor_id, p_meeting_id) is distinct from true then
    raise exception 'Only the meeting host or a workspace admin can update activity instances'
      using errcode = '42501';
  end if;

  select m.ws_id into v_ws_id
  from public.workspace_meetings m
  where m.id = p_meeting_id
  for share;

  v_series_key := private.resolve_meet_series_key(p_meeting_id);

  update private.meet_activity_instances i
  set title = coalesce(v_clean_title, i.title),
    metadata = coalesce(p_metadata, i.metadata),
    meeting_id = p_meeting_id,
    last_used_at = pg_catalog.now(),
    updated_at = pg_catalog.now()
  where i.id = p_instance_id
    and i.ws_id = v_ws_id
    and i.series_key = v_series_key
  returning * into v_row;

  if v_row.id is null then
    raise exception 'Activity instance missing' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

revoke all on function private.resolve_meet_series_key(uuid)
  from public, anon, authenticated;
grant execute on function private.resolve_meet_series_key(uuid)
  to service_role;

revoke all on function private.list_meet_activity_instances(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function private.list_meet_activity_instances(uuid, uuid, text)
  to service_role;

revoke all on function private.upsert_meet_activity_instance(uuid, uuid, text, text, uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function private.upsert_meet_activity_instance(uuid, uuid, text, text, uuid, jsonb, text)
  to service_role;

revoke all on function private.activate_meet_activity_instance(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.activate_meet_activity_instance(uuid, uuid, uuid)
  to service_role;

revoke all on function private.update_meet_activity_instance_state(uuid, uuid, uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function private.update_meet_activity_instance_state(uuid, uuid, uuid, text, jsonb)
  to service_role;

commit;
