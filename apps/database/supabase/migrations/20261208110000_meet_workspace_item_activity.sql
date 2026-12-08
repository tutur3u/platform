-- Adds the 'workspace-item' Meet activity kind: a manager shares a reference
-- to a workspace Doc, Sheet, Slide deck, Task or Calendar event/agenda.
--
--   * Allowlist only: the kind joins the existing CHECK and the upsert RPC's
--     kind list. No new table, grant to a client role, policy or backfill;
--     RLS is unchanged.
--   * The instance stores only the reference { app, itemKind, wsId, itemId }
--     (exact keys, fixed app/kind pairs, lowercase uuids, <= 512 bytes) with
--     external_resource_id = itemId. No URL or title is accepted in metadata;
--     the Meet server stores a fixed title and resolves the real title and
--     link per viewer, after checking that viewer can open the item.
--   * A table CHECK enforces the reference on every write path (upsert and
--     state updates), so a later update cannot add keys or repoint the item.
--   * The upsert RPC accepts the kind only in link_or_activate mode. The Meet
--     server verifies the sharer can open the item before it calls the RPC.
--   * Idempotent: the helper and RPC are create-or-replace and the
--     constraints are dropped if present before they are added.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- True when p_metadata is exactly a valid workspace item reference whose
-- itemId equals p_external_resource_id. Mirrors workspaceItemRefSchema in
-- packages/meet-core/src/features/call/lib/workspace-item.ts.
create or replace function private.meet_workspace_item_metadata_is_valid(
  p_metadata jsonb,
  p_external_resource_id uuid
) returns boolean
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_uuid constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_keys text[];
  v_app text;
  v_kind text;
  v_ws_id text;
  v_item_id text;
begin
  if p_metadata is null
    or jsonb_typeof(p_metadata) <> 'object'
    or octet_length(p_metadata::text) > 512
    or p_external_resource_id is null
  then
    return false;
  end if;

  select array_agg(k order by k collate "C") into v_keys
  from jsonb_object_keys(p_metadata) as k;

  if v_keys is distinct from array['app', 'itemId', 'itemKind', 'wsId']::text[] then
    return false;
  end if;

  if jsonb_typeof(p_metadata -> 'app') <> 'string'
    or jsonb_typeof(p_metadata -> 'itemKind') <> 'string'
    or jsonb_typeof(p_metadata -> 'wsId') <> 'string'
    or jsonb_typeof(p_metadata -> 'itemId') <> 'string'
  then
    return false;
  end if;

  v_app := p_metadata ->> 'app';
  v_kind := p_metadata ->> 'itemKind';
  v_ws_id := p_metadata ->> 'wsId';
  v_item_id := p_metadata ->> 'itemId';

  if (v_app, v_kind) not in (
    ('docs', 'doc'),
    ('sheets', 'sheet'),
    ('slides', 'deck'),
    ('tasks', 'task'),
    ('calendar', 'event'),
    ('calendar', 'agenda')
  ) then
    return false;
  end if;

  if v_ws_id !~ v_uuid or v_item_id !~ v_uuid then
    return false;
  end if;

  if v_item_id::uuid <> p_external_resource_id then
    return false;
  end if;

  -- An agenda has no item of its own; it references its workspace.
  if v_kind = 'agenda' and v_item_id <> v_ws_id then
    return false;
  end if;

  return true;
end;
$$;

revoke all on function private.meet_workspace_item_metadata_is_valid(jsonb, uuid)
  from public, anon, authenticated;
grant execute on function private.meet_workspace_item_metadata_is_valid(jsonb, uuid)
  to service_role;

alter table private.meet_activity_instances
  drop constraint if exists meet_activity_instances_kind_check;
alter table private.meet_activity_instances
  add constraint meet_activity_instances_kind_check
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
        'breakouts',
        'workspace-item'
      )
    );

alter table private.meet_activity_instances
  drop constraint if exists meet_activity_instances_workspace_item_check;
alter table private.meet_activity_instances
  add constraint meet_activity_instances_workspace_item_check
    check (
      activity_kind <> 'workspace-item'
      or private.meet_workspace_item_metadata_is_valid(metadata, external_resource_id)
    );

-- Same signature, body and grants as 20261130050103, plus the
-- 'workspace-item' kind (link_or_activate only, validated reference).
create or replace function private.upsert_meet_activity_instance(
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
      'upskii', 'pen-whiteboard', 'timers', 'whiteboard', 'breakouts',
      'workspace-item'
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

  if p_activity_kind = 'workspace-item' and (
    p_mode <> 'link_or_activate'
    or private.meet_workspace_item_metadata_is_valid(v_meta, p_external_resource_id)
      is distinct from true
  ) then
    raise exception 'Invalid workspace item reference' using errcode = '22023';
  end if;

  select m.ws_id, m.creator_id into v_ws_id, v_host_id
  from public.workspace_meetings m
  where m.id = p_meeting_id
  for share;

  if private.meet_activity_can_manage(p_actor_id, p_meeting_id) is distinct from true then
    raise exception 'Only the meeting host or a workspace admin can manage activity instances'
      using errcode = '42501';
  end if;

  -- A shared workspace item must belong to the meeting's workspace (v1).
  if p_activity_kind = 'workspace-item'
    and (v_meta->>'wsId') is distinct from v_ws_id::text then
    raise exception 'Invalid workspace item reference' using errcode = '22023';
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
    elsif p_activity_kind = 'workspace-item' then
      -- The reference was validated above. Whether the actor can open the
      -- item is the owning app's rule, checked by the Meet server before
      -- this call; sets FOUND for the shared check below.
      perform 1;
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

revoke all on function private.upsert_meet_activity_instance(uuid, uuid, text, text, uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function private.upsert_meet_activity_instance(uuid, uuid, text, text, uuid, jsonb, text)
  to service_role;

commit;
