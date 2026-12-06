-- Batched workspace-user merge: the target must belong to the merge workspace.
--
-- public.merge_workspace_users_phase1b_batch, _phase1c_batch, _phase1d_batch,
-- the service_role-only helper public.merge_workspace_users_batch_update and
-- public.merge_workspace_users_table_batch refuse, with SQLSTATE 42501 and the
-- single message 'Invalid merge target', any call whose _target_id is not a
-- workspace_users row of _ws_id, is NULL, or equals _source_id. The check is
-- the one the non-batch phases carry (20261029050400) and runs after the
-- authentication and delete_users/update_users checks, before the "source
-- already deleted" early return and before any write. A foreign target and a
-- missing target are indistinguishable to the caller.
--
-- Everything else is unchanged from the latest bodies (phases from
-- 20261029050430, helpers from 20261030041500): signatures, defaults, return
-- shapes, the (schema, table, column) allowlist and its 22023 refusal,
-- search_path = pg_catalog, pg_temp, statement_timeout and grants. The
-- unreachable soft "Target user not found in workspace" return in
-- merge_workspace_users_table_batch is removed because the guard precedes it.
--
-- Phase 1a_batch already refuses a foreign or NULL target before any write;
-- phases 2 and 3 already carry this exact guard on their latest bodies.
--
-- Same-file ACLs: phases keep EXECUTE for authenticated and service_role only
-- (REVOKE ALL from PUBLIC, anon, authenticated, then a signature-reviewed
-- grant to authenticated and service_role); both helpers keep
-- service_role-only EXECUTE. The resulting ACLs equal the prior ones.
-- Destructiveness: none (function bodies only, no data or schema change).

BEGIN;

-- tuturuuu: reviewed(dynamic-sql-review): SR-108 merge helper; %I.%I identifiers come only from the fixed phase 1a-1d allowlist
CREATE OR REPLACE FUNCTION public.merge_workspace_users_batch_update(_source_id uuid, _target_id uuid, _ws_id uuid, _table_name text, _column_name text, _batch_size integer DEFAULT 5000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
 SET statement_timeout TO '25s'
AS $function$
DECLARE
  v_schema_name TEXT;
  v_user_id UUID;
  v_rows_updated INTEGER := 0;
  v_has_more BOOLEAN := FALSE;
  v_remaining INTEGER := 0;
BEGIN
  -- Only the fixed phase 1a-1d merge references; anything else is refused before any check or write.
  -- The owning schema comes from this list, so no relation depends on the search path.
  SELECT m.schema_name INTO v_schema_name
  FROM (VALUES
      ('private', 'external_user_monthly_report_logs', 'creator_id'),
      ('private', 'external_user_monthly_report_logs', 'user_id'),
      ('private', 'external_user_monthly_reports', 'creator_id'),
      ('private', 'external_user_monthly_reports', 'updated_by'),
      ('private', 'external_user_monthly_reports', 'user_id'),
      ('public', 'finance_invoices', 'creator_id'),
      ('public', 'finance_invoices', 'customer_id'),
      ('public', 'guest_users_lead_generation', 'user_id'),
      ('private', 'healthcare_checkups', 'patient_id'),
      ('private', 'payroll_run_items', 'user_id'),
      ('public', 'product_stock_changes', 'beneficiary_id'),
      ('public', 'product_stock_changes', 'creator_id'),
      ('public', 'sent_emails', 'receiver_id'),
      ('public', 'user_feedbacks', 'creator_id'),
      ('public', 'user_feedbacks', 'user_id'),
      ('private', 'user_group_post_logs', 'creator_id'),
      ('private', 'user_group_posts', 'creator_id'),
      ('private', 'user_group_posts', 'updated_by'),
      ('public', 'user_indicators', 'creator_id'),
      ('public', 'wallet_transactions', 'creator_id'),
      ('public', 'workforce_contracts', 'user_id'),
      ('public', 'workspace_products', 'creator_id'),
      ('private', 'workspace_promotions', 'creator_id'),
      ('private', 'workspace_promotions', 'owner_id'),
      ('public', 'workspace_user_status_changes', 'creator_id'),
      ('public', 'workspace_user_status_changes', 'user_id')
  ) AS m(schema_name, table_name, column_name)
  WHERE m.table_name = _table_name AND m.column_name = _column_name;

  IF v_schema_name IS NULL THEN
    RAISE EXCEPTION 'Unsupported merge reference %.%', _table_name, _column_name
      USING ERRCODE = '22023';
  END IF;

  -- Validate authentication
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  -- Validate permissions
  IF public.has_workspace_permission(_ws_id, v_user_id, 'delete_users') IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied: delete_users required');
  END IF;
  IF public.has_workspace_permission(_ws_id, v_user_id, 'update_users') IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied: update_users required');
  END IF;

  -- Refuse a target outside this workspace, a NULL target and a self-merge
  -- before the early return and before any write.
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _target_id AND ws_id = _ws_id)
    OR _source_id IS NOT DISTINCT FROM _target_id THEN
    RAISE EXCEPTION 'Invalid merge target' USING ERRCODE = '42501';
  END IF;

  -- Validate source exists
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _source_id AND ws_id = _ws_id) THEN
    RETURN jsonb_build_object(
      'success', true,
      'rows_updated', 0,
      'has_more', false,
      'message', 'Source user already deleted'
    );
  END IF;

  -- Perform batched update using a subquery with LIMIT
  -- This updates only _batch_size rows at a time
  EXECUTE format(
    'WITH batch AS (
      SELECT ctid FROM %I.%I
      WHERE %I = $1
      LIMIT $3
    )
    UPDATE %I.%I t
    SET %I = $2
    FROM batch
    WHERE t.ctid = batch.ctid',
    v_schema_name, _table_name, _column_name,
    v_schema_name, _table_name, _column_name
  ) USING _source_id, _target_id, _batch_size;

  GET DIAGNOSTICS v_rows_updated = ROW_COUNT;

  -- Check if there are more rows to process
  EXECUTE format(
    'SELECT COUNT(*) FROM %I.%I WHERE %I = $1 LIMIT 1',
    v_schema_name, _table_name, _column_name
  ) INTO v_remaining USING _source_id;

  v_has_more := v_remaining > 0;

  RETURN jsonb_build_object(
    'success', true,
    'table', _table_name,
    'column', _column_name,
    'rows_updated', v_rows_updated,
    'has_more', v_has_more,
    'remaining', v_remaining
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.merge_workspace_users_batch_update(uuid, uuid, uuid, text, text, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.merge_workspace_users_batch_update(uuid, uuid, uuid, text, text, integer) TO service_role;

-- tuturuuu: reviewed(dynamic-sql-review): SR-108 merge helper; %I.%I identifiers come only from the fixed phase 1a-1d allowlist
CREATE OR REPLACE FUNCTION public.merge_workspace_users_table_batch(_source_id uuid, _target_id uuid, _ws_id uuid, _table_name text, _column_name text, _batch_size integer DEFAULT 1000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
 SET statement_timeout TO '25s'
AS $function$
DECLARE
  v_schema_name TEXT;
  v_user_id UUID;
  v_rows_updated INT := 0;
  v_has_more BOOLEAN := false;
  v_count_before INT;
  v_count_after INT;
BEGIN
  -- Only the fixed phase 1a-1d merge references; anything else is refused before any check or write.
  -- The owning schema comes from this list, so no relation depends on the search path.
  SELECT m.schema_name INTO v_schema_name
  FROM (VALUES
      ('private', 'external_user_monthly_report_logs', 'creator_id'),
      ('private', 'external_user_monthly_report_logs', 'user_id'),
      ('private', 'external_user_monthly_reports', 'creator_id'),
      ('private', 'external_user_monthly_reports', 'updated_by'),
      ('private', 'external_user_monthly_reports', 'user_id'),
      ('public', 'finance_invoices', 'creator_id'),
      ('public', 'finance_invoices', 'customer_id'),
      ('public', 'guest_users_lead_generation', 'user_id'),
      ('private', 'healthcare_checkups', 'patient_id'),
      ('private', 'payroll_run_items', 'user_id'),
      ('public', 'product_stock_changes', 'beneficiary_id'),
      ('public', 'product_stock_changes', 'creator_id'),
      ('public', 'sent_emails', 'receiver_id'),
      ('public', 'user_feedbacks', 'creator_id'),
      ('public', 'user_feedbacks', 'user_id'),
      ('private', 'user_group_post_logs', 'creator_id'),
      ('private', 'user_group_posts', 'creator_id'),
      ('private', 'user_group_posts', 'updated_by'),
      ('public', 'user_indicators', 'creator_id'),
      ('public', 'wallet_transactions', 'creator_id'),
      ('public', 'workforce_contracts', 'user_id'),
      ('public', 'workspace_products', 'creator_id'),
      ('private', 'workspace_promotions', 'creator_id'),
      ('private', 'workspace_promotions', 'owner_id'),
      ('public', 'workspace_user_status_changes', 'creator_id'),
      ('public', 'workspace_user_status_changes', 'user_id')
  ) AS m(schema_name, table_name, column_name)
  WHERE m.table_name = _table_name AND m.column_name = _column_name;

  IF v_schema_name IS NULL THEN
    RAISE EXCEPTION 'Unsupported merge reference %.%', _table_name, _column_name
      USING ERRCODE = '22023';
  END IF;

  -- Validate authentication
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Authentication required',
      'table', _table_name,
      'column', _column_name
    );
  END IF;

  -- Validate permissions
  IF public.has_workspace_permission(_ws_id, v_user_id, 'delete_users') IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Permission denied: delete_users required',
      'table', _table_name,
      'column', _column_name
    );
  END IF;
  IF public.has_workspace_permission(_ws_id, v_user_id, 'update_users') IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Permission denied: update_users required',
      'table', _table_name,
      'column', _column_name
    );
  END IF;

  -- Refuse a target outside this workspace, a NULL target and a self-merge
  -- before the early return and before any write.
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _target_id AND ws_id = _ws_id)
    OR _source_id IS NOT DISTINCT FROM _target_id THEN
    RAISE EXCEPTION 'Invalid merge target' USING ERRCODE = '42501';
  END IF;

  -- Validate source exists (may already be deleted if merge complete)
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _source_id AND ws_id = _ws_id) THEN
    RETURN jsonb_build_object(
      'success', true,
      'table', _table_name,
      'column', _column_name,
      'rows_updated', 0,
      'has_more', false,
      'message', 'Source user already deleted'
    );
  END IF;

  -- Count rows before update to check if there are more
  EXECUTE format(
    'SELECT COUNT(*) FROM %I.%I WHERE %I = $1',
    v_schema_name, _table_name, _column_name
  ) INTO v_count_before USING _source_id;

  -- Perform batched update using ctid for efficiency
  IF v_count_before > 0 THEN
    EXECUTE format(
      'WITH batch AS (
        SELECT ctid FROM %I.%I
        WHERE %I = $1
        LIMIT $3
      )
      UPDATE %I.%I t
      SET %I = $2
      FROM batch
      WHERE t.ctid = batch.ctid',
      v_schema_name, _table_name, _column_name,
      v_schema_name, _table_name, _column_name
    ) USING _source_id, _target_id, _batch_size;

    GET DIAGNOSTICS v_rows_updated = ROW_COUNT;

    -- Check if there are more rows to process
    EXECUTE format(
      'SELECT COUNT(*) FROM %I.%I WHERE %I = $1',
      v_schema_name, _table_name, _column_name
    ) INTO v_count_after USING _source_id;

    v_has_more := v_count_after > 0;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'table', _table_name,
    'column', _column_name,
    'rows_updated', v_rows_updated,
    'has_more', v_has_more,
    'remaining', COALESCE(v_count_after, 0)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.merge_workspace_users_table_batch(uuid, uuid, uuid, text, text, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.merge_workspace_users_table_batch(uuid, uuid, uuid, text, text, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.merge_workspace_users_phase1b_batch(_source_id uuid, _target_id uuid, _ws_id uuid, _batch_size integer DEFAULT 5000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
 SET statement_timeout TO '28s'
AS $function$
DECLARE
  v_user_id UUID;
  v_result JSONB;
  v_total_updated INTEGER := 0;
  v_has_more BOOLEAN := FALSE;
  v_table_results JSONB[] := '{}';
BEGIN
  -- Validate authentication
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required', 'phase', '1b');
  END IF;

  -- Validate permissions
  IF public.has_workspace_permission(_ws_id, v_user_id, 'delete_users') IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied: delete_users required', 'phase', '1b');
  END IF;
  IF public.has_workspace_permission(_ws_id, v_user_id, 'update_users') IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied: update_users required', 'phase', '1b');
  END IF;

  -- Refuse a target outside this workspace, a NULL target and a self-merge
  -- before the early return and before any write.
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _target_id AND ws_id = _ws_id)
    OR _source_id IS NOT DISTINCT FROM _target_id THEN
    RAISE EXCEPTION 'Invalid merge target' USING ERRCODE = '42501';
  END IF;

  -- Validate source still exists
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _source_id AND ws_id = _ws_id) THEN
    RETURN jsonb_build_object('success', true, 'phase', '1b', 'message', 'Source user already deleted', 'has_more', false);
  END IF;

  -- workspace_user_status_changes (user_id, creator_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'workspace_user_status_changes', 'user_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'workspace_user_status_changes', 'creator_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- external_user_monthly_report_logs (user_id, creator_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'external_user_monthly_report_logs', 'user_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'external_user_monthly_report_logs', 'creator_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- external_user_monthly_reports (user_id, creator_id, updated_by)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'external_user_monthly_reports', 'user_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'external_user_monthly_reports', 'creator_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'external_user_monthly_reports', 'updated_by', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- user_feedbacks (user_id, creator_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'user_feedbacks', 'user_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'user_feedbacks', 'creator_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  RETURN jsonb_build_object(
    'success', true,
    'phase', '1b',
    'rows_updated', v_total_updated,
    'has_more', v_has_more,
    'table_results', v_table_results
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.merge_workspace_users_phase1b_batch(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;

-- tuturuuu: reviewed(function-grant): public.merge_workspace_users_phase1b_batch(uuid,uuid,uuid,integer) review=DESK-H-MERGEBATCH-TARGET-20261206
GRANT EXECUTE ON FUNCTION public.merge_workspace_users_phase1b_batch(uuid, uuid, uuid, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.merge_workspace_users_phase1c_batch(_source_id uuid, _target_id uuid, _ws_id uuid, _batch_size integer DEFAULT 5000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
 SET statement_timeout TO '28s'
AS $function$
DECLARE
  v_user_id UUID;
  v_result JSONB;
  v_total_updated INTEGER := 0;
  v_has_more BOOLEAN := FALSE;
  v_table_results JSONB[] := '{}';
BEGIN
  -- Validate authentication
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required', 'phase', '1c');
  END IF;

  -- Validate permissions
  IF public.has_workspace_permission(_ws_id, v_user_id, 'delete_users') IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied: delete_users required', 'phase', '1c');
  END IF;
  IF public.has_workspace_permission(_ws_id, v_user_id, 'update_users') IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied: update_users required', 'phase', '1c');
  END IF;

  -- Refuse a target outside this workspace, a NULL target and a self-merge
  -- before the early return and before any write.
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _target_id AND ws_id = _ws_id)
    OR _source_id IS NOT DISTINCT FROM _target_id THEN
    RAISE EXCEPTION 'Invalid merge target' USING ERRCODE = '42501';
  END IF;

  -- Validate source still exists
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _source_id AND ws_id = _ws_id) THEN
    RETURN jsonb_build_object('success', true, 'phase', '1c', 'message', 'Source user already deleted', 'has_more', false);
  END IF;

  -- workspace_products (creator_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'workspace_products', 'creator_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- workspace_promotions (creator_id, owner_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'workspace_promotions', 'creator_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'workspace_promotions', 'owner_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- healthcare_checkups (patient_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'healthcare_checkups', 'patient_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- guest_users_lead_generation (user_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'guest_users_lead_generation', 'user_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- sent_emails (receiver_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'sent_emails', 'receiver_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  RETURN jsonb_build_object(
    'success', true,
    'phase', '1c',
    'rows_updated', v_total_updated,
    'has_more', v_has_more,
    'table_results', v_table_results
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.merge_workspace_users_phase1c_batch(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;

-- tuturuuu: reviewed(function-grant): public.merge_workspace_users_phase1c_batch(uuid,uuid,uuid,integer) review=DESK-H-MERGEBATCH-TARGET-20261206
GRANT EXECUTE ON FUNCTION public.merge_workspace_users_phase1c_batch(uuid, uuid, uuid, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.merge_workspace_users_phase1d_batch(_source_id uuid, _target_id uuid, _ws_id uuid, _batch_size integer DEFAULT 5000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
 SET statement_timeout TO '28s'
AS $function$
DECLARE
  v_user_id UUID;
  v_result JSONB;
  v_total_updated INTEGER := 0;
  v_has_more BOOLEAN := FALSE;
  v_table_results JSONB[] := '{}';
BEGIN
  -- Validate authentication
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required', 'phase', '1d');
  END IF;

  -- Validate permissions
  IF public.has_workspace_permission(_ws_id, v_user_id, 'delete_users') IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied: delete_users required', 'phase', '1d');
  END IF;
  IF public.has_workspace_permission(_ws_id, v_user_id, 'update_users') IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied: update_users required', 'phase', '1d');
  END IF;

  -- Refuse a target outside this workspace, a NULL target and a self-merge
  -- before the early return and before any write.
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _target_id AND ws_id = _ws_id)
    OR _source_id IS NOT DISTINCT FROM _target_id THEN
    RAISE EXCEPTION 'Invalid merge target' USING ERRCODE = '42501';
  END IF;

  -- Validate source still exists
  IF NOT EXISTS (SELECT 1 FROM public.workspace_users WHERE id = _source_id AND ws_id = _ws_id) THEN
    RETURN jsonb_build_object('success', true, 'phase', '1d', 'message', 'Source user already deleted', 'has_more', false);
  END IF;

  -- user_group_post_logs (creator_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'user_group_post_logs', 'creator_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- user_group_posts (creator_id, updated_by)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'user_group_posts', 'creator_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'user_group_posts', 'updated_by', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- payroll_run_items (user_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'payroll_run_items', 'user_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- workforce_contracts (user_id)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'workforce_contracts', 'user_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  -- user_indicators (creator_id - not part of composite PK)
  v_result := public.merge_workspace_users_batch_update(_source_id, _target_id, _ws_id, 'user_indicators', 'creator_id', _batch_size);
  v_total_updated := v_total_updated + COALESCE((v_result->>'rows_updated')::integer, 0);
  v_has_more := v_has_more OR COALESCE((v_result->>'has_more')::boolean, false);
  v_table_results := array_append(v_table_results, v_result);

  RETURN jsonb_build_object(
    'success', true,
    'phase', '1d',
    'rows_updated', v_total_updated,
    'has_more', v_has_more,
    'table_results', v_table_results
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.merge_workspace_users_phase1d_batch(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;

-- tuturuuu: reviewed(function-grant): public.merge_workspace_users_phase1d_batch(uuid,uuid,uuid,integer) review=DESK-H-MERGEBATCH-TARGET-20261206
GRANT EXECUTE ON FUNCTION public.merge_workspace_users_phase1d_batch(uuid, uuid, uuid, integer) TO authenticated, service_role;

COMMIT;
