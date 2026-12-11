set local lock_timeout = '2s';
set local statement_timeout = '10s';

-- Hold both contacts before reading and transferring account links.
-- tuturuuu: no-grant (internal)
create function private.can_merge_teacher_contact(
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

  return public.has_workspace_permission(p_ws_id, p_actor_id, 'manage_courses') is true
    or not private.contact_is_group_manager(p_ws_id, p_target_id)
    or not exists (
      select 1 from public.workspace_user_linked_users
      where ws_id = p_ws_id and virtual_user_id = p_source_id
    );
end;
$$;
revoke all on function private.can_merge_teacher_contact(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;

-- tuturuuu: no-grant (internal)
CREATE OR REPLACE FUNCTION private.merge_workspace_users_for_actor(_source_id uuid, _target_id uuid, _ws_id uuid, _actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
 SET statement_timeout TO '30s'
AS $function$
DECLARE
  v_user_id UUID;
  v_source_record public.workspace_users%ROWTYPE;
  v_target_record public.workspace_users%ROWTYPE;
  v_source_linked BOOLEAN := FALSE;
  v_target_linked BOOLEAN := FALSE;
  v_source_platform_user_id UUID;
  v_target_platform_user_id UUID;
  v_count_migrated INTEGER := 0;
  v_count_deleted INTEGER := 0;
  v_migrated_tables TEXT[] := '{}';
  v_collision_tables TEXT[] := '{}';
  v_collision_details JSONB[] := '{}';
  v_collision_record_ids TEXT[];
  v_custom_fields_merged INTEGER := 0;
  v_result JSONB;
  v_previous_actor text := current_setting('audit.override_auth_uid', true);
BEGIN
  -- ============================================
  -- SECTION 1: AUTHENTICATION & AUTHORIZATION
  -- ============================================

  -- The entry point supplies the verified actor.
  v_user_id := _actor_id;

  -- Check if user is authenticated
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Authentication required'
    );
  END IF;

  -- Check if user has permission to delete users (merging deletes the source)
  IF public.has_workspace_permission(_ws_id, v_user_id, 'delete_users') IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Permission denied: delete_users required'
    );
  END IF;

  -- Check if user has permission to update users (merging updates the target)
  IF public.has_workspace_permission(_ws_id, v_user_id, 'update_users') IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Permission denied: update_users required'
    );
  END IF;

  -- ============================================
  -- SECTION 2: VALIDATION
  -- ============================================

  -- Validate source and target exist and belong to the workspace
  SELECT * INTO v_source_record
  FROM public.workspace_users
  WHERE id = _source_id AND ws_id = _ws_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Source user not found in workspace'
    );
  END IF;

  SELECT * INTO v_target_record
  FROM public.workspace_users
  WHERE id = _target_id AND ws_id = _ws_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Target user not found in workspace'
    );
  END IF;

  -- Prevent self-merge
  IF _source_id = _target_id THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Cannot merge user with itself'
    );
  END IF;

  IF NOT private.can_merge_teacher_contact(_source_id, _target_id, _ws_id, v_user_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied: manage_courses required');
  END IF;

  -- Check if both users are linked to platform users
  SELECT
    platform_user_id IS NOT NULL,
    platform_user_id
  INTO v_source_linked, v_source_platform_user_id
  FROM public.workspace_user_linked_users
  WHERE virtual_user_id = _source_id AND ws_id = _ws_id;

  SELECT
    platform_user_id IS NOT NULL,
    platform_user_id
  INTO v_target_linked, v_target_platform_user_id
  FROM public.workspace_user_linked_users
  WHERE virtual_user_id = _target_id AND ws_id = _ws_id;

  -- Handle NULL from no rows found
  v_source_linked := COALESCE(v_source_linked, FALSE);
  v_target_linked := COALESCE(v_target_linked, FALSE);

  -- If both are linked to DIFFERENT platform users, reject the merge
  IF v_source_linked AND v_target_linked AND v_source_platform_user_id != v_target_platform_user_id THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Cannot merge: Both users are linked to different platform accounts. Merging would cause one platform user to lose their workspace association.',
      'source_platform_user_id', v_source_platform_user_id,
      'target_platform_user_id', v_target_platform_user_id
    );
  END IF;

  -- ============================================
  -- SECTION 3: FK MIGRATION (OPTIMIZED - EXPLICIT TABLES)
  -- ============================================
  -- This section replaces the slow information_schema loop with direct statements.
  -- Tables are organized by: Simple FKs (just UPDATE) vs Composite PK FKs (collision detection needed)

  -- ========== SIMPLE FK TABLES (just UPDATE, no collision detection) ==========
  -- These tables have single-column PKs or the FK column is not part of the PK

  -- product_stock_changes (beneficiary_id, creator_id)
  UPDATE public.product_stock_changes SET beneficiary_id = _target_id WHERE beneficiary_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'product_stock_changes.beneficiary_id'); END IF;
  UPDATE public.product_stock_changes SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'product_stock_changes.creator_id'); END IF;

  -- user_feedbacks (user_id, creator_id)
  UPDATE public.user_feedbacks SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_feedbacks.user_id'); END IF;
  UPDATE public.user_feedbacks SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_feedbacks.creator_id'); END IF;

  -- finance_invoices (customer_id, creator_id)
  UPDATE public.finance_invoices SET customer_id = _target_id WHERE customer_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'finance_invoices.customer_id'); END IF;
  UPDATE public.finance_invoices SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'finance_invoices.creator_id'); END IF;

  -- wallet_transactions (creator_id)
  UPDATE public.wallet_transactions SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'wallet_transactions'); END IF;

  -- workspace_user_status_changes (user_id, creator_id)
  UPDATE public.workspace_user_status_changes SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'workspace_user_status_changes.user_id'); END IF;
  UPDATE public.workspace_user_status_changes SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'workspace_user_status_changes.creator_id'); END IF;

  -- external_user_monthly_report_logs (user_id, creator_id)
  UPDATE private.external_user_monthly_report_logs SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'external_user_monthly_report_logs.user_id'); END IF;
  UPDATE private.external_user_monthly_report_logs SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'external_user_monthly_report_logs.creator_id'); END IF;

  -- workspace_products (creator_id)
  UPDATE public.workspace_products SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'workspace_products'); END IF;

  -- workspace_promotions (creator_id, owner_id)
  UPDATE private.workspace_promotions SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'workspace_promotions.creator_id'); END IF;
  UPDATE private.workspace_promotions SET owner_id = _target_id WHERE owner_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'workspace_promotions.owner_id'); END IF;

  -- healthcare_checkups (patient_id)
  UPDATE private.healthcare_checkups SET patient_id = _target_id WHERE patient_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'healthcare_checkups'); END IF;

  -- guest_users_lead_generation (user_id)
  UPDATE public.guest_users_lead_generation SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'guest_users_lead_generation'); END IF;

  -- sent_emails (receiver_id - sender_id references platform users, not workspace_users)
  UPDATE public.sent_emails SET receiver_id = _target_id WHERE receiver_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'sent_emails'); END IF;

  -- user_group_post_logs (creator_id)
  UPDATE private.user_group_post_logs SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_group_post_logs'); END IF;

  -- user_group_posts (creator_id, updated_by)
  UPDATE private.user_group_posts SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_group_posts.creator_id'); END IF;
  UPDATE private.user_group_posts SET updated_by = _target_id WHERE updated_by = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_group_posts.updated_by'); END IF;

  -- payroll_run_items (user_id)
  UPDATE private.payroll_run_items SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'payroll_run_items'); END IF;

  -- workforce_contracts (user_id)
  UPDATE public.workforce_contracts SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'workforce_contracts'); END IF;

  -- user_indicators (creator_id - not part of composite PK)
  UPDATE public.user_indicators SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_indicators.creator_id'); END IF;

  -- external_user_monthly_reports (user_id, creator_id, updated_by - table has simple id PK)
  UPDATE private.external_user_monthly_reports SET user_id = _target_id WHERE user_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'external_user_monthly_reports.user_id'); END IF;
  UPDATE private.external_user_monthly_reports SET creator_id = _target_id WHERE creator_id = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'external_user_monthly_reports.creator_id'); END IF;
  UPDATE private.external_user_monthly_reports SET updated_by = _target_id WHERE updated_by = _source_id;
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'external_user_monthly_reports.updated_by'); END IF;

  -- ========== COMPOSITE PK TABLES (collision detection needed) ==========
  -- For these tables, user_id is part of a composite primary key.
  -- We must delete source records that would collide with existing target records.

  -- user_indicators: PK = (user_id, indicator_id)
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
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_indicators.user_id'); END IF;

  -- workspace_user_groups_users: PK = (user_id, group_id)
  -- Note: FK constraint is named workspace_user_roles_users_user_id_fkey (legacy naming)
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
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'workspace_user_groups_users'); END IF;

  -- user_group_attendance: PK = (user_id, date, group_id)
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
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_group_attendance'); END IF;

  -- user_linked_promotions: PK = (user_id, promo_id)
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
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_linked_promotions'); END IF;

  -- calendar_event_virtual_participants: PK = (user_id, event_id)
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
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'calendar_event_virtual_participants'); END IF;

  -- user_group_post_checks: PK = (user_id, post_id)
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
  IF FOUND THEN v_migrated_tables := array_append(v_migrated_tables, 'user_group_post_checks'); END IF;

  -- ============================================
  -- SECTION 4: PLATFORM LINK TRANSFER
  -- ============================================

  -- Transfer link if source is linked and target is not
  IF v_source_linked AND NOT v_target_linked THEN
    -- A confirmed replacement is attributed to the accepting account. The
    -- verified inviter remains the appointer for the merge permission check.
    PERFORM set_config('audit.override_auth_uid', CASE
      WHEN nullif(current_setting('app.contact_group_manager_link_appointer', true), '') = v_user_id::text
        THEN coalesce(nullif(v_previous_actor, ''), v_user_id::text)
      ELSE v_user_id::text
    END, true);
    UPDATE public.workspace_user_linked_users
    SET virtual_user_id = _target_id
    WHERE virtual_user_id = _source_id AND ws_id = _ws_id;
    PERFORM set_config('audit.override_auth_uid', coalesce(v_previous_actor, ''), true);

    v_migrated_tables := array_append(v_migrated_tables, 'workspace_user_linked_users (link transferred)');
  END IF;

  -- ============================================
  -- SECTION 5: CUSTOM FIELD MERGE
  -- ============================================

  -- Merge custom field values (source fills NULL gaps only)
  -- Note: This table may not exist in all deployments
  BEGIN
    UPDATE public.workspace_user_fields_values dst
    SET value = src.value
    FROM public.workspace_user_fields_values src
    WHERE dst.user_id = _target_id
      AND src.user_id = _source_id
      AND dst.field_id = src.field_id
      AND (dst.value IS NULL OR dst.value = '')
      AND src.value IS NOT NULL
      AND src.value != '';

    GET DIAGNOSTICS v_custom_fields_merged = ROW_COUNT;

    -- Delete source's field values
    DELETE FROM public.workspace_user_fields_values
    WHERE user_id = _source_id;
  EXCEPTION
    WHEN undefined_table THEN
      -- Table doesn't exist, skip
      v_custom_fields_merged := 0;
  END;

  -- ============================================
  -- SECTION 6: USER DATA MERGE
  -- ============================================

  -- Merge user data (source fills NULL gaps in target)
  UPDATE public.workspace_users
  SET
    full_name = COALESCE(full_name, v_source_record.full_name),
    display_name = COALESCE(display_name, v_source_record.display_name),
    email = COALESCE(email, v_source_record.email),
    phone = COALESCE(phone, v_source_record.phone),
    gender = COALESCE(gender, v_source_record.gender),
    birthday = COALESCE(birthday, v_source_record.birthday),
    ethnicity = COALESCE(ethnicity, v_source_record.ethnicity),
    guardian = COALESCE(guardian, v_source_record.guardian),
    national_id = COALESCE(national_id, v_source_record.national_id),
    address = COALESCE(address, v_source_record.address),
    avatar_url = COALESCE(avatar_url, v_source_record.avatar_url),
    note = CASE
      WHEN note IS NULL OR note = '' THEN v_source_record.note
      WHEN v_source_record.note IS NOT NULL AND v_source_record.note != ''
        THEN note || chr(10) || chr(10) || '[Merged from user ' || _source_id || ']:' || chr(92) || 'n' || v_source_record.note
      ELSE note
    END,
    -- Preserve higher balance
    balance = GREATEST(COALESCE(balance, 0), COALESCE(v_source_record.balance, 0))
  WHERE id = _target_id;

  -- ============================================
  -- SECTION 7: DELETE SOURCE & RETURN RESULT
  -- ============================================

  PERFORM private.fee_lock_merge_students(_source_id, _target_id, _ws_id);
  -- Delete source user
  DELETE FROM public.workspace_users
  WHERE id = _source_id AND ws_id = _ws_id;

  -- Build result with collision details
  v_result := jsonb_build_object(
    'success', true,
    'source_user_id', _source_id,
    'target_user_id', _target_id,
    'migrated_tables', v_migrated_tables,
    'collision_tables', v_collision_tables,
    'collision_details', v_collision_details,
    'custom_fields_merged', v_custom_fields_merged
  );

  RETURN v_result;
END;
$function$;

revoke all on function private.merge_workspace_users_for_actor(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.merge_workspace_users_phase4(_source_id uuid, _target_id uuid, _ws_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
 SET statement_timeout TO '30s'
AS $function$
DECLARE
  v_user_id UUID;
  v_source_linked BOOLEAN := FALSE;
  v_target_linked BOOLEAN := FALSE;
  v_source_platform_user_id UUID;
  v_target_platform_user_id UUID;
  v_link_transferred BOOLEAN := FALSE;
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
    RETURN jsonb_build_object('success', true, 'phase', 4, 'message', 'Source user already deleted (merge complete)', 'link_transferred', false);
  END IF;
  IF NOT private.can_merge_teacher_contact(_source_id, _target_id, _ws_id, v_user_id) THEN
    RAISE EXCEPTION 'Permission denied: manage_courses required' USING ERRCODE = '42501';
  END IF;
  -- Hold both link rows so the link check and transfer see one snapshot.
  PERFORM 1 FROM public.workspace_user_linked_users
  WHERE ws_id = _ws_id AND virtual_user_id IN (_source_id, _target_id)
  ORDER BY virtual_user_id
  FOR UPDATE;
  SELECT
    platform_user_id IS NOT NULL,
    platform_user_id
  INTO v_source_linked, v_source_platform_user_id
  FROM public.workspace_user_linked_users
  WHERE virtual_user_id = _source_id AND ws_id = _ws_id;
  SELECT
    platform_user_id IS NOT NULL,
    platform_user_id
  INTO v_target_linked, v_target_platform_user_id
  FROM public.workspace_user_linked_users
  WHERE virtual_user_id = _target_id AND ws_id = _ws_id;
  v_source_linked := COALESCE(v_source_linked, FALSE);
  v_target_linked := COALESCE(v_target_linked, FALSE);
  IF v_source_linked AND v_target_linked AND v_source_platform_user_id != v_target_platform_user_id THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Cannot merge: Both users are linked to different platform accounts. Merging would cause one platform user to lose their workspace association.',
      'phase', 4,
      'source_platform_user_id', v_source_platform_user_id,
      'target_platform_user_id', v_target_platform_user_id
    );
  END IF;
  IF v_source_linked AND NOT v_target_linked THEN
    UPDATE public.workspace_user_linked_users
    SET virtual_user_id = _target_id
    WHERE virtual_user_id = _source_id AND ws_id = _ws_id;
    v_link_transferred := TRUE;
  END IF;
  RETURN jsonb_build_object(
    'success', true,
    'phase', 4,
    'link_transferred', v_link_transferred,
    'source_platform_user_id', v_source_platform_user_id,
    'target_platform_user_id', v_target_platform_user_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.merge_workspace_users_phase4(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- tuturuuu: reviewed(function-grant): public.merge_workspace_users_phase4(uuid,uuid,uuid) review=caller-bound-merge-phase
GRANT EXECUTE ON FUNCTION public.merge_workspace_users_phase4(uuid, uuid, uuid) TO authenticated, service_role;

-- The manual link UI can transfer a manager membership to the already-linked
-- contact. Keep both writes together and use the roster writers for attribution.
create function private.admin_move_group_manager_to_linked_contact(
  p_ws_id uuid, p_group_id uuid, p_source_id uuid, p_account_id uuid, p_actor_id uuid
) returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  v_target_id uuid;
begin
  if p_actor_id is null
    or not public.is_org_member(p_actor_id, p_ws_id)
    or public.has_workspace_permission(p_ws_id, p_actor_id, 'manage_courses') is distinct from true
    or public.has_workspace_permission(p_ws_id, p_actor_id, 'update_users') is distinct from true
  then
    raise exception 'manager consolidation requires manage_courses and update_users' using errcode = '42501';
  end if;

  perform 1 from public.workspace_user_groups
  where id = p_group_id and ws_id = p_ws_id for update;
  if not found then
    raise exception 'manager_assignment_unavailable' using errcode = 'P0002';
  end if;

  select virtual_user_id into v_target_id
  from public.workspace_user_linked_users
  where ws_id = p_ws_id and platform_user_id = p_account_id;

  perform 1 from public.workspace_users
  where ws_id = p_ws_id and id in (p_source_id, v_target_id)
  order by id for update;
  if v_target_id is null or v_target_id = p_source_id
    or not exists (
      select 1 from public.workspace_members
      where ws_id = p_ws_id and user_id = p_account_id
    ) or not exists (
      select 1 from public.workspace_user_linked_users
      where ws_id = p_ws_id and platform_user_id = p_account_id and virtual_user_id = v_target_id
    ) or exists (
      select 1 from public.workspace_user_linked_users
      where ws_id = p_ws_id and virtual_user_id = p_source_id
    )
  then
    raise exception 'manager_assignment_unavailable' using errcode = 'P0002';
  end if;

  perform 1
  from public.workspace_user_groups_users as membership
  join public.workspace_users as contact on contact.id = membership.user_id
  where membership.group_id = p_group_id and membership.user_id = p_source_id
    and membership.role = 'TEACHER' and contact.ws_id = p_ws_id for update of membership;
  if not found then
    raise exception 'manager_assignment_unavailable' using errcode = 'P0002';
  end if;

  perform private.admin_upsert_workspace_user_group_members_with_audit_actor(
    p_ws_id, p_group_id, array[v_target_id], 'TEACHER', p_actor_id
  );
  perform private.admin_delete_workspace_user_group_member_with_audit_actor(
    p_ws_id, p_group_id, p_source_id, p_actor_id
  );
  return v_target_id;
end;
$$;
revoke all on function private.admin_move_group_manager_to_linked_contact(uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.admin_move_group_manager_to_linked_contact(uuid,uuid,uuid,uuid,uuid) review=service-role-audited-contacts-roster
grant execute on function private.admin_move_group_manager_to_linked_contact(uuid, uuid, uuid, uuid, uuid)
to service_role;
