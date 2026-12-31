-- A merge is refused while both contacts have a mark in the same gradebook column,
-- and before that while they belong to different accounts. An empty cell without
-- feedback is no mark, on either side: it does not stop a merge, and the mark of
-- the other contact is kept. Clearing a mark leaves such a cell.
set local lock_timeout = '2s';
set local statement_timeout = '10s';

-- An account has one contact in a workspace, so two contacts with an account each
-- belong to different people. The caller holds both contacts, so no link can be
-- added, and the links that are there are held here until the merge step ends.
create function private.refuse_contact_merge_with_different_accounts(
  p_ws_id uuid, p_source_id uuid, p_target_id uuid
) returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  perform 1 from public.workspace_user_linked_users
  where ws_id = p_ws_id and virtual_user_id in (p_source_id, p_target_id)
  order by virtual_user_id
  for update;
  if (
    select count(distinct platform_user_id) from public.workspace_user_linked_users
    where ws_id = p_ws_id and virtual_user_id in (p_source_id, p_target_id)
  ) > 1 then
    raise exception 'CONTACT_MERGE_BLOCKED' using errcode = 'P0001',
      detail = 'different_accounts',
      hint = 'The contacts are linked to different platform accounts.';
  end if;
end;
$$;
revoke all on function private.refuse_contact_merge_with_different_accounts(uuid, uuid, uuid)
from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (internal)

create function private.refuse_contact_merge_with_double_marks(
  p_source_id uuid, p_target_id uuid
) returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select 1
    from public.user_indicators source
    join public.user_indicators target
      on target.indicator_id = source.indicator_id and target.user_id = p_target_id
    where source.user_id = p_source_id
      and (source.value is not null or exists (
        select 1 from private.teach_mark_feedback note
        where note.user_id = source.user_id and note.indicator_id = source.indicator_id
      ))
      and (target.value is not null or exists (
        select 1 from private.teach_mark_feedback note
        where note.user_id = target.user_id and note.indicator_id = target.indicator_id
      ))
  ) then
    raise exception 'CONTACT_MERGE_BLOCKED' using errcode = 'P0001',
      detail = 'double_marks',
      hint = 'Both contacts have a mark in the same gradebook column.';
  end if;
end;
$$;
revoke all on function private.refuse_contact_merge_with_double_marks(uuid, uuid)
from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (internal)

-- An empty cell of the kept contact gives way to the mark that belongs there. The
-- caller holds the marks of both contacts and has refused two marks in one column.
create function private.clear_empty_cells_for_contact_merge(
  p_source_id uuid, p_target_id uuid
) returns void
language sql
set search_path = pg_catalog, pg_temp
as $$
  delete from public.user_indicators target
  using public.user_indicators source
  where target.user_id = p_target_id and target.value is null
    and source.user_id = p_source_id and source.indicator_id = target.indicator_id
    and not exists (
      select 1 from private.teach_mark_feedback note
      where note.user_id = target.user_id and note.indicator_id = target.indicator_id
    )
    and (source.value is not null or exists (
      select 1 from private.teach_mark_feedback note
      where note.user_id = source.user_id and note.indicator_id = source.indicator_id
    ));
$$;
revoke all on function private.clear_empty_cells_for_contact_merge(uuid, uuid)
from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (internal)

-- A whole merge, and every step of a merge in steps that moves marks or the
-- account link, calls this before it changes a row. Holding both contacts stops
-- new marks, and holding their marks stops edits to the ones that are there.
create or replace function private.can_merge_teacher_contact(
  p_source_id uuid, p_target_id uuid, p_ws_id uuid, p_actor_id uuid
) returns boolean
language plpgsql set search_path = pg_catalog, pg_temp
as $$
begin
  perform 1 from public.workspace_users
  where ws_id = p_ws_id and id in (p_source_id, p_target_id)
  order by id
  for update;

  if not private.can_merge_teacher_contact(p_source_id, p_ws_id, p_actor_id) then
    return false;
  end if;

  if not (
    public.has_workspace_permission(p_ws_id, p_actor_id, 'manage_courses') is true
    or not private.contact_is_group_manager(p_ws_id, p_target_id)
    or not exists (
      select 1 from public.workspace_user_linked_users
      where ws_id = p_ws_id and virtual_user_id = p_source_id
    )
  ) then
    return false;
  end if;

  -- The accounts first: nobody should clear a mark for a merge that cannot happen.
  perform private.refuse_contact_merge_with_different_accounts(p_ws_id, p_source_id, p_target_id);
  perform 1 from public.user_indicators
  where user_id in (p_source_id, p_target_id)
  order by indicator_id, user_id
  for update;
  perform private.refuse_contact_merge_with_double_marks(p_source_id, p_target_id);
  perform private.clear_empty_cells_for_contact_merge(p_source_id, p_target_id);
  return true;
end;
$$;
revoke all on function private.can_merge_teacher_contact(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (internal)

-- A merge in several steps calls this first, before it moves any row.
create or replace function private.clear_phased_contact_merge_provenance(
  p_ws_id uuid, p_source_id uuid, p_target_id uuid, p_actor_id uuid
) returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_source_id is not distinct from p_target_id
    or not coalesce(public.has_workspace_permission(p_ws_id, p_actor_id, 'delete_users'), false)
    or not coalesce(public.has_workspace_permission(p_ws_id, p_actor_id, 'update_users'), false)
    or not exists (
      select 1 from public.workspace_users where ws_id = p_ws_id and id = p_source_id
    )
  then
    raise exception 'Invalid or unauthorized merge' using errcode = '42501';
  end if;

  -- Both contacts, in the order that every merge step takes them.
  perform 1 from public.workspace_users
  where ws_id = p_ws_id and id in (p_source_id, p_target_id)
  order by id
  for update;
  if not exists (
    select 1 from public.workspace_users where ws_id = p_ws_id and id = p_target_id
  ) then
    raise exception 'Invalid or unauthorized merge' using errcode = '42501';
  end if;

  perform private.refuse_contact_merge_with_different_accounts(p_ws_id, p_source_id, p_target_id);
  perform private.refuse_contact_merge_with_unmoved_data(p_source_id, false);
  perform private.refuse_contact_merge_with_double_marks(p_source_id, p_target_id);

  delete from private.contact_account_provisioned_profiles
  where ws_id = p_ws_id and profile_id = p_target_id;
end;
$$;
revoke all on function private.clear_phased_contact_merge_provenance(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.clear_phased_contact_merge_provenance(uuid,uuid,uuid,uuid) review=service-role-contact-merge
grant execute on function private.clear_phased_contact_merge_provenance(uuid, uuid, uuid, uuid)
to service_role;

-- The step that moves marks checks again: a mark or an account link can be added
-- after the first step.
CREATE OR REPLACE FUNCTION public.merge_workspace_users_phase2(_source_id uuid, _target_id uuid, _ws_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
 SET statement_timeout TO '30s'
AS $function$
DECLARE
  v_user_id UUID;
  v_migrated_tables TEXT[] := '{}';
  v_collision_tables TEXT[] := '{}';
  v_collision_details JSONB[] := '{}';
  v_collision_record_ids TEXT[];
  v_count_deleted INTEGER := 0;
  v_migrated_count INTEGER := 0;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL
    OR public.has_workspace_permission(_ws_id, v_user_id, 'delete_users') IS DISTINCT FROM TRUE
    OR public.has_workspace_permission(_ws_id, v_user_id, 'update_users') IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Insufficient permissions to merge workspace users' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _target_id AND ws_id = _ws_id)
    OR _source_id IS NOT DISTINCT FROM _target_id THEN
    RAISE EXCEPTION 'Invalid merge target' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _source_id AND ws_id = _ws_id) THEN
    RETURN jsonb_build_object('success', true, 'phase', 2, 'message', 'Source user already deleted (merge complete)', 'migrated_tables', v_migrated_tables, 'collision_details', v_collision_details);
  END IF;
  IF NOT private.can_merge_teacher_contact(_source_id, _target_id, _ws_id, v_user_id) THEN
    RAISE EXCEPTION 'Permission denied: manage_courses required' USING ERRCODE = '42501';
  END IF;

  SELECT ARRAY_AGG(indicator_id::text) INTO v_collision_record_ids
  FROM public.user_indicators
  WHERE user_id = _source_id
    AND indicator_id IN (SELECT indicator_id FROM public.user_indicators WHERE user_id = _target_id);
  DELETE FROM public.user_indicators
  WHERE user_id = _source_id
    AND indicator_id IN (SELECT indicator_id FROM public.user_indicators WHERE user_id = _target_id);
  GET DIAGNOSTICS v_count_deleted = ROW_COUNT;
  IF v_count_deleted > 0 THEN
    v_collision_tables := array_append(v_collision_tables, 'user_indicators');
    v_collision_details := array_append(v_collision_details, jsonb_build_object(
      'table', 'user_indicators',
      'deleted_count', v_count_deleted,
      'pk_column', 'indicator_id',
      'deleted_pk_values', COALESCE(v_collision_record_ids, ARRAY[]::TEXT[])
    ));
  END IF;
  UPDATE public.user_indicators SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_indicators.user_id'); v_migrated_count := v_migrated_count + 1; END IF;
  SELECT ARRAY_AGG(group_id::text) INTO v_collision_record_ids
  FROM public.workspace_user_groups_users
  WHERE user_id = _source_id
    AND group_id IN (SELECT group_id FROM public.workspace_user_groups_users WHERE user_id = _target_id);
  DELETE FROM public.workspace_user_groups_users
  WHERE user_id = _source_id
    AND group_id IN (SELECT group_id FROM public.workspace_user_groups_users WHERE user_id = _target_id);
  GET DIAGNOSTICS v_count_deleted = ROW_COUNT;
  IF v_count_deleted > 0 THEN
    v_collision_tables := array_append(v_collision_tables, 'workspace_user_groups_users');
    v_collision_details := array_append(v_collision_details, jsonb_build_object(
      'table', 'workspace_user_groups_users',
      'deleted_count', v_count_deleted,
      'pk_column', 'group_id',
      'deleted_pk_values', COALESCE(v_collision_record_ids, ARRAY[]::TEXT[])
    ));
  END IF;
  UPDATE public.workspace_user_groups_users SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'workspace_user_groups_users'); v_migrated_count := v_migrated_count + 1; END IF;
  SELECT ARRAY_AGG(date::text || '|' || group_id::text) INTO v_collision_record_ids
  FROM public.user_group_attendance
  WHERE user_id = _source_id
    AND (date, group_id) IN (SELECT date, group_id FROM public.user_group_attendance WHERE user_id = _target_id);
  DELETE FROM public.user_group_attendance
  WHERE user_id = _source_id
    AND (date, group_id) IN (SELECT date, group_id FROM public.user_group_attendance WHERE user_id = _target_id);
  GET DIAGNOSTICS v_count_deleted = ROW_COUNT;
  IF v_count_deleted > 0 THEN
    v_collision_tables := array_append(v_collision_tables, 'user_group_attendance');
    v_collision_details := array_append(v_collision_details, jsonb_build_object(
      'table', 'user_group_attendance',
      'deleted_count', v_count_deleted,
      'pk_column', 'date,group_id',
      'deleted_pk_values', COALESCE(v_collision_record_ids, ARRAY[]::TEXT[])
    ));
  END IF;
  UPDATE public.user_group_attendance SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_group_attendance'); v_migrated_count := v_migrated_count + 1; END IF;
  SELECT ARRAY_AGG(promo_id::text) INTO v_collision_record_ids
  FROM private.user_linked_promotions
  WHERE user_id = _source_id
    AND promo_id IN (SELECT promo_id FROM private.user_linked_promotions WHERE user_id = _target_id);
  DELETE FROM private.user_linked_promotions
  WHERE user_id = _source_id
    AND promo_id IN (SELECT promo_id FROM private.user_linked_promotions WHERE user_id = _target_id);
  GET DIAGNOSTICS v_count_deleted = ROW_COUNT;
  IF v_count_deleted > 0 THEN
    v_collision_tables := array_append(v_collision_tables, 'user_linked_promotions');
    v_collision_details := array_append(v_collision_details, jsonb_build_object(
      'table', 'user_linked_promotions',
      'deleted_count', v_count_deleted,
      'pk_column', 'promo_id',
      'deleted_pk_values', COALESCE(v_collision_record_ids, ARRAY[]::TEXT[])
    ));
  END IF;
  UPDATE private.user_linked_promotions SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_linked_promotions'); v_migrated_count := v_migrated_count + 1; END IF;
  SELECT ARRAY_AGG(event_id::text) INTO v_collision_record_ids
  FROM private.calendar_event_virtual_participants
  WHERE user_id = _source_id
    AND event_id IN (SELECT event_id FROM private.calendar_event_virtual_participants WHERE user_id = _target_id);
  DELETE FROM private.calendar_event_virtual_participants
  WHERE user_id = _source_id
    AND event_id IN (SELECT event_id FROM private.calendar_event_virtual_participants WHERE user_id = _target_id);
  GET DIAGNOSTICS v_count_deleted = ROW_COUNT;
  IF v_count_deleted > 0 THEN
    v_collision_tables := array_append(v_collision_tables, 'calendar_event_virtual_participants');
    v_collision_details := array_append(v_collision_details, jsonb_build_object(
      'table', 'calendar_event_virtual_participants',
      'deleted_count', v_count_deleted,
      'pk_column', 'event_id',
      'deleted_pk_values', COALESCE(v_collision_record_ids, ARRAY[]::TEXT[])
    ));
  END IF;
  UPDATE private.calendar_event_virtual_participants SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'calendar_event_virtual_participants'); v_migrated_count := v_migrated_count + 1; END IF;
  SELECT ARRAY_AGG(post_id::text) INTO v_collision_record_ids
  FROM private.user_group_post_checks
  WHERE user_id = _source_id
    AND post_id IN (SELECT post_id FROM private.user_group_post_checks WHERE user_id = _target_id);
  DELETE FROM private.user_group_post_checks
  WHERE user_id = _source_id
    AND post_id IN (SELECT post_id FROM private.user_group_post_checks WHERE user_id = _target_id);
  GET DIAGNOSTICS v_count_deleted = ROW_COUNT;
  IF v_count_deleted > 0 THEN
    v_collision_tables := array_append(v_collision_tables, 'user_group_post_checks');
    v_collision_details := array_append(v_collision_details, jsonb_build_object(
      'table', 'user_group_post_checks',
      'deleted_count', v_count_deleted,
      'pk_column', 'post_id',
      'deleted_pk_values', COALESCE(v_collision_record_ids, ARRAY[]::TEXT[])
    ));
  END IF;
  UPDATE private.user_group_post_checks SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_group_post_checks'); v_migrated_count := v_migrated_count + 1; END IF;
  RETURN jsonb_build_object(
    'success', true,
    'phase', 2,
    'migrated_tables', v_migrated_tables,
    'migrated_count', v_migrated_count,
    'collision_tables', v_collision_tables,
    'collision_details', v_collision_details
  );
END;
$function$;

revoke all on function public.merge_workspace_users_phase2(uuid, uuid, uuid)
from public, anon, authenticated, service_role;
-- The caller-scoped Contacts phase uses the existing authenticated grant.
-- tuturuuu: reviewed(function-grant): public.merge_workspace_users_phase2(uuid,uuid,uuid) review=https://github.com/tutur3u/platform/blob/6e46bf5c2dd64ffa1e544eb9a7e91149232952c3/apps/database/supabase/migrations/20261029050400_merge_phase_workspace_guards.sql#L315-L317
grant execute on function public.merge_workspace_users_phase2(uuid, uuid, uuid)
to authenticated, service_role;
