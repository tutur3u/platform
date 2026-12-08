-- Roll back 20261208110000_meet_workspace_item_activity.
--
-- Run only together with (or after) reverting the Meet server code that
-- redacts 'workspace-item' instances: older code serializes rows as stored,
-- so the shared references are deleted first. Restores the original kind
-- CHECK and upsert RPC (body as in 20261130050103) and drops the validator.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

delete from private.meet_activity_instances
where activity_kind = 'workspace-item';

alter table private.meet_activity_instances
  drop constraint if exists meet_activity_instances_workspace_item_check;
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
        'breakouts'
      )
    );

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

revoke all on function private.upsert_meet_activity_instance(uuid, uuid, text, text, uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function private.upsert_meet_activity_instance(uuid, uuid, text, text, uuid, jsonb, text)
  to service_role;

drop function if exists private.meet_workspace_item_metadata_is_valid(jsonb, uuid);

commit;
