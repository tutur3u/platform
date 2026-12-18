-- Offset pages over get_wallet_transactions_with_permissions need a total order.
-- Rows sharing taken_at/created_at or amount/taken_at otherwise move between pages.
-- wt.id is the final tiebreaker for every order; signature, effective grants and security mode are unchanged.
-- The query is static SQL: the production migration guard refuses EXECUTE of a
-- computed string.
begin;
CREATE OR REPLACE FUNCTION public.get_wallet_transactions_with_permissions(p_ws_id uuid, p_user_id uuid DEFAULT auth.uid(), p_transaction_ids uuid[] DEFAULT NULL::uuid[], p_wallet_ids uuid[] DEFAULT NULL::uuid[], p_category_ids uuid[] DEFAULT NULL::uuid[], p_creator_ids uuid[] DEFAULT NULL::uuid[], p_tag_ids uuid[] DEFAULT NULL::uuid[], p_transaction_type text DEFAULT NULL::text, p_search_query text DEFAULT NULL::text, p_start_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_order_by text DEFAULT 'taken_at'::text, p_order_direction text DEFAULT 'DESC'::text, p_limit integer DEFAULT NULL::integer, p_offset integer DEFAULT 0, p_cursor_taken_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_include_count boolean DEFAULT false, p_created_at_until timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(id uuid, amount numeric, category_id uuid, category_name text, category_icon text, category_color text, created_at timestamp with time zone, creator_id uuid, platform_creator_id uuid, description text, invoice_id uuid, report_opt_in boolean, taken_at timestamp with time zone, wallet_id uuid, wallet_name text, creator_full_name text, creator_email text, creator_avatar_url text, is_amount_confidential boolean, is_description_confidential boolean, is_category_confidential boolean, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  can_view_transactions boolean;
  can_view_expenses boolean;
  can_view_incomes boolean;
  can_view_amount boolean;
  can_view_description boolean;
  can_view_category boolean;
  has_manage_finance boolean;
  has_granular_permissions boolean;
  v_total_count bigint := NULL;
  v_ascending boolean;
  v_allowed_wallet_ids uuid[];
  v_wallet_windows JSONB := '{}';
BEGIN
  IF p_transaction_type NOT IN ('income', 'expense') THEN
    p_transaction_type := NULL;
  END IF;

  IF COALESCE(auth.role(), '') <> 'service_role'
    AND (auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid()) THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;

  can_view_transactions := public.has_workspace_permission(p_ws_id, p_user_id, 'view_transactions');
  can_view_expenses := public.has_workspace_permission(p_ws_id, p_user_id, 'view_expenses');
  can_view_incomes := public.has_workspace_permission(p_ws_id, p_user_id, 'view_incomes');
  can_view_amount := public.has_workspace_permission(p_ws_id, p_user_id, 'view_confidential_amount');
  can_view_description := public.has_workspace_permission(p_ws_id, p_user_id, 'view_confidential_description');
  can_view_category := public.has_workspace_permission(p_ws_id, p_user_id, 'view_confidential_category');
  has_manage_finance := public.has_workspace_permission(p_ws_id, p_user_id, 'manage_finance');
  has_granular_permissions := can_view_expenses OR can_view_incomes;

  IF NOT has_manage_finance THEN
    SELECT
      array_agg(ww.id),
      jsonb_object_agg(ww.id::text, access_data.window_start_date)
    INTO v_allowed_wallet_ids, v_wallet_windows
    FROM private.workspace_wallets ww
    JOIN (
      SELECT
        wrww.wallet_id,
        MIN(now() - (public.get_wallet_viewing_window_days(wrww.viewing_window, wrww.custom_days) || ' days')::interval) as window_start_date
      FROM public.workspace_roles wr
      JOIN public.workspace_role_members wrm ON wr.id = wrm.role_id
      JOIN public.workspace_role_wallet_whitelist wrww ON wr.id = wrww.role_id
      WHERE wr.ws_id = p_ws_id AND wrm.user_id = p_user_id
      GROUP BY wrww.wallet_id
    ) access_data ON ww.id = access_data.wallet_id
    WHERE ww.ws_id = p_ws_id;

    IF v_allowed_wallet_ids IS NULL THEN
      RETURN;
    END IF;

    IF p_wallet_ids IS NOT NULL THEN
      p_wallet_ids := (
        SELECT array_agg(u)
        FROM unnest(p_wallet_ids) AS u
        WHERE u = ANY(v_allowed_wallet_ids)
      );

      IF p_wallet_ids IS NULL OR array_length(p_wallet_ids, 1) IS NULL THEN
        RETURN;
      END IF;
    ELSE
      p_wallet_ids := v_allowed_wallet_ids;
    END IF;
  END IF;

  IF p_order_by IS NULL OR p_order_by NOT IN ('taken_at', 'created_at', 'amount') THEN
    p_order_by := 'taken_at';
  END IF;

  IF p_order_direction NOT IN ('ASC', 'DESC') THEN
    p_order_direction := 'DESC';
  END IF;

  -- A NULL direction sorted ascending before, so only 'DESC' descends.
  v_ascending := p_order_direction IS DISTINCT FROM 'DESC';

  IF p_include_count THEN
    WITH filtered_transactions AS (
      SELECT
        wt.id,
        wt.amount,
        wt.category_id,
        wt.created_at,
        wt.creator_id,
        wt.platform_creator_id,
        wt.description,
        wt.invoice_id,
        wt.report_opt_in,
        wt.taken_at,
        wt.wallet_id,
        wt.is_amount_confidential,
        wt.is_description_confidential,
        wt.is_category_confidential,
        ww.name as wallet_name,
        tc.name as category_name,
        tc.icon as category_icon,
        tc.color as category_color
      FROM public.wallet_transactions wt
      JOIN private.workspace_wallets ww ON wt.wallet_id = ww.id
      LEFT JOIN public.transaction_categories tc ON wt.category_id = tc.id AND tc.ws_id = ww.ws_id
      WHERE ww.ws_id = p_ws_id
        AND (has_manage_finance OR (wt.wallet_id = ANY(p_wallet_ids) AND wt.taken_at >= COALESCE((v_wallet_windows->>wt.wallet_id::text)::timestamptz, '-infinity'::timestamptz)))
        AND (
          (NOT has_granular_permissions AND can_view_transactions)
          OR (can_view_expenses AND wt.amount < 0)
          OR (can_view_incomes AND wt.amount > 0)
        )
        AND (p_transaction_ids::uuid[] IS NULL OR wt.id = ANY(p_transaction_ids))
        AND (p_wallet_ids::uuid[] IS NULL OR wt.wallet_id = ANY(p_wallet_ids))
        AND (p_category_ids::uuid[] IS NULL OR wt.category_id = ANY(p_category_ids))
        AND (p_creator_ids::uuid[] IS NULL OR (wt.creator_id = ANY(p_creator_ids) OR wt.platform_creator_id = ANY(p_creator_ids)))
        AND (p_start_date::timestamp with time zone IS NULL OR wt.taken_at >= p_start_date)
        AND (p_end_date::timestamp with time zone IS NULL OR wt.taken_at <= p_end_date)
        AND (p_created_at_until::timestamp with time zone IS NULL OR wt.created_at <= p_created_at_until)
        AND (
          p_search_query::text IS NULL
          OR wt.description ILIKE '%' || p_search_query || '%'
        )
        AND (p_tag_ids::uuid[] IS NULL OR EXISTS (
          SELECT 1 FROM public.wallet_transaction_tags wtt
          WHERE wtt.transaction_id = wt.id AND wtt.tag_id = ANY(p_tag_ids)
        ))
        AND (
          p_transaction_type::text IS NULL
          OR (
            (can_view_amount OR NOT wt.is_amount_confidential)
            AND (
              (p_transaction_type = 'income' AND wt.amount > 0)
              OR (p_transaction_type = 'expense' AND wt.amount < 0)
            )
          )
        )
        AND (
          p_order_by <> 'taken_at'
          OR p_cursor_taken_at::timestamp with time zone IS NULL
          OR p_cursor_created_at::timestamp with time zone IS NULL
          OR (
            wt.taken_at < p_cursor_taken_at
            OR (wt.taken_at = p_cursor_taken_at AND wt.created_at < p_cursor_created_at)
          )
        )
    )
    SELECT COUNT(*) INTO v_total_count FROM filtered_transactions;
  END IF;

  RETURN QUERY
    WITH filtered_transactions AS (
      SELECT
        wt.id,
        wt.amount,
        wt.category_id,
        wt.created_at,
        wt.creator_id,
        wt.platform_creator_id,
        wt.description,
        wt.invoice_id,
        wt.report_opt_in,
        wt.taken_at,
        wt.wallet_id,
        wt.is_amount_confidential,
        wt.is_description_confidential,
        wt.is_category_confidential,
        ww.name as wallet_name,
        tc.name as category_name,
        tc.icon as category_icon,
        tc.color as category_color
      FROM public.wallet_transactions wt
      JOIN private.workspace_wallets ww ON wt.wallet_id = ww.id
      LEFT JOIN public.transaction_categories tc ON wt.category_id = tc.id AND tc.ws_id = ww.ws_id
      WHERE ww.ws_id = p_ws_id
        AND (has_manage_finance OR (wt.wallet_id = ANY(p_wallet_ids) AND wt.taken_at >= COALESCE((v_wallet_windows->>wt.wallet_id::text)::timestamptz, '-infinity'::timestamptz)))
        AND (
          (NOT has_granular_permissions AND can_view_transactions)
          OR (can_view_expenses AND wt.amount < 0)
          OR (can_view_incomes AND wt.amount > 0)
        )
        AND (p_transaction_ids::uuid[] IS NULL OR wt.id = ANY(p_transaction_ids))
        AND (p_wallet_ids::uuid[] IS NULL OR wt.wallet_id = ANY(p_wallet_ids))
        AND (p_category_ids::uuid[] IS NULL OR wt.category_id = ANY(p_category_ids))
        AND (p_creator_ids::uuid[] IS NULL OR (wt.creator_id = ANY(p_creator_ids) OR wt.platform_creator_id = ANY(p_creator_ids)))
        AND (p_start_date::timestamp with time zone IS NULL OR wt.taken_at >= p_start_date)
        AND (p_end_date::timestamp with time zone IS NULL OR wt.taken_at <= p_end_date)
        AND (p_created_at_until::timestamp with time zone IS NULL OR wt.created_at <= p_created_at_until)
        AND (
          p_search_query::text IS NULL
          OR wt.description ILIKE '%' || p_search_query || '%'
        )
        AND (p_tag_ids::uuid[] IS NULL OR EXISTS (
          SELECT 1 FROM public.wallet_transaction_tags wtt
          WHERE wtt.transaction_id = wt.id AND wtt.tag_id = ANY(p_tag_ids)
        ))
        AND (
          p_transaction_type::text IS NULL
          OR (
            (can_view_amount OR NOT wt.is_amount_confidential)
            AND (
              (p_transaction_type = 'income' AND wt.amount > 0)
              OR (p_transaction_type = 'expense' AND wt.amount < 0)
            )
          )
        )
        AND (
          p_order_by <> 'taken_at'
          OR p_cursor_taken_at::timestamp with time zone IS NULL
          OR p_cursor_created_at::timestamp with time zone IS NULL
          OR (
            wt.taken_at < p_cursor_taken_at
            OR (wt.taken_at = p_cursor_taken_at AND wt.created_at < p_cursor_created_at)
          )
        )
    )
    SELECT
      wt.id,
      CASE
        WHEN wt.is_amount_confidential AND NOT can_view_amount THEN NULL
        ELSE wt.amount
      END AS amount,
      CASE
        WHEN wt.is_category_confidential AND NOT can_view_category THEN NULL
        ELSE wt.category_id
      END AS category_id,
      CASE
        WHEN wt.is_category_confidential AND NOT can_view_category THEN NULL
        ELSE wt.category_name
      END AS category_name,
      CASE
        WHEN wt.is_category_confidential AND NOT can_view_category THEN NULL
        ELSE wt.category_icon
      END AS category_icon,
      CASE
        WHEN wt.is_category_confidential AND NOT can_view_category THEN NULL
        ELSE wt.category_color
      END AS category_color,
      wt.created_at,
      wt.creator_id,
      wt.platform_creator_id,
      CASE
        WHEN wt.is_description_confidential AND NOT can_view_description THEN '[CONFIDENTIAL]'
        ELSE wt.description
      END AS description,
      wt.invoice_id,
      wt.report_opt_in,
      wt.taken_at,
      wt.wallet_id,
      wt.wallet_name,
      COALESCE(
        u.display_name,
        upd.full_name,
        upd.email,
        wu.full_name,
        wu.email,
        u_inv.display_name,
        upd_inv.full_name,
        upd_inv.email,
        wu_inv.full_name,
        wu_inv.email
      ) as creator_full_name,
      COALESCE(
        upd.email,
        wu.email,
        upd_inv.email,
        wu_inv.email
      ) as creator_email,
      COALESCE(
        u.avatar_url,
        wu.avatar_url,
        u_inv.avatar_url,
        wu_inv.avatar_url
      ) as creator_avatar_url,
      wt.is_amount_confidential,
      wt.is_description_confidential,
      wt.is_category_confidential,
      v_total_count::bigint AS total_count
    FROM filtered_transactions wt
    LEFT JOIN public.users u ON wt.platform_creator_id = u.id
    LEFT JOIN public.user_private_details upd ON wt.platform_creator_id = upd.user_id
    LEFT JOIN public.workspace_users wu ON wt.creator_id = wu.id
    LEFT JOIN public.finance_invoices fi ON wt.invoice_id = fi.id
    LEFT JOIN public.users u_inv ON fi.platform_creator_id = u_inv.id
    LEFT JOIN public.user_private_details upd_inv ON fi.platform_creator_id = upd_inv.user_id
    LEFT JOIN public.workspace_users wu_inv ON fi.creator_id = wu_inv.id
    -- One direction is active per call; the other keys are constant NULLs.
    ORDER BY
      CASE WHEN v_ascending AND p_order_by = 'amount' THEN wt.amount END ASC,
      CASE WHEN NOT v_ascending AND p_order_by = 'amount' THEN wt.amount END DESC,
      CASE WHEN v_ascending AND p_order_by IN ('taken_at', 'amount') THEN wt.taken_at END ASC,
      CASE WHEN NOT v_ascending AND p_order_by IN ('taken_at', 'amount') THEN wt.taken_at END DESC,
      CASE WHEN v_ascending AND p_order_by IN ('taken_at', 'created_at') THEN wt.created_at END ASC,
      CASE WHEN NOT v_ascending AND p_order_by IN ('taken_at', 'created_at') THEN wt.created_at END DESC,
      CASE WHEN v_ascending THEN wt.id END ASC,
      CASE WHEN NOT v_ascending THEN wt.id END DESC
    LIMIT p_limit
    OFFSET p_offset;
END;
$$;

-- CREATE OR REPLACE keeps the ACL, but the grant guard needs it stated here.
-- Same roles as today: revoked from PUBLIC and anon in 20261029030700, and
-- executable by authenticated (the finance RPC caller) and service_role.
REVOKE ALL ON FUNCTION public.get_wallet_transactions_with_permissions(uuid,uuid,uuid[],uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,text,text,integer,integer,timestamp with time zone,timestamp with time zone,boolean,timestamp with time zone)
  FROM PUBLIC, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_wallet_transactions_with_permissions(uuid,uuid,uuid[],uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,text,text,integer,integer,timestamp with time zone,timestamp with time zone,boolean,timestamp with time zone) review=DESK-E182-FINANCE-TIEBREAKER
GRANT EXECUTE ON FUNCTION public.get_wallet_transactions_with_permissions(uuid,uuid,uuid[],uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,text,text,integer,integer,timestamp with time zone,timestamp with time zone,boolean,timestamp with time zone) TO authenticated, service_role;
commit;
