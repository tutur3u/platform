-- Reverses 20261223001600_finance_breakdowns_use_visibility_rule.sql: restores
-- the bodies and grants that category breakdowns and spending trends had just
-- before it. pg_catalog is named first in search_path, where PostgreSQL looks
-- first anyway.
-- Members without full finance access can again read totals, statistics and
-- filters that include rows and values hidden from them. Use only when the
-- forward migration breaks finance reads.
-- Run after the rollback of 20261223001700 and before that of 20261223001500.
-- Safe to run again, but never while 20261223012200 or 20261223020100 is live:
-- it would undo them. It stops then; roll those back first.
begin;
set local lock_timeout = '5s';

-- tuturuuu: reviewed(dynamic-sql-review): FIN-TXN-VISIBILITY-01 read-only check, no dynamic statement
do $$
declare
  v_reader text;
begin
  select p.oid::regprocedure::text
  into v_reader
  from pg_catalog.pg_proc p
  where p.prosrc ~ 'private\.visible_finance_flows\M'
  limit 1;

  if v_reader is not null then
    raise exception 'Roll back 20261223020100 and 20261223012200 first: this rollback would undo %', v_reader;
  end if;
end;
$$;

create or replace function private.get_category_breakdown(
  _ws_id uuid,
  _actor_id uuid,
  _start_date timestamp with time zone default null,
  _end_date timestamp with time zone default null,
  include_confidential boolean default true,
  _transaction_type text default 'expense',
  _interval text default 'monthly',
  _anchor_to_latest boolean default false,
  _timezone text default 'UTC',
  _wallet_ids uuid[] default null
)
returns table(
  period date,
  category_id uuid,
  category_name text,
  category_icon text,
  category_color text,
  total numeric
)
language plpgsql
security definer
stable
set search_path = pg_catalog, private, public, pg_temp
as $$
declare
  can_view_amount boolean;
  v_start_ts timestamp with time zone;
  v_end_ts timestamp with time zone;
  v_interval text;
  v_latest_ts timestamp with time zone;
begin
  if _actor_id is null or not (
    public.has_workspace_permission(
      _ws_id,
      _actor_id,
      'view_finance_stats'
    )
    or public.has_workspace_permission(
      _ws_id,
      _actor_id,
      'view_transactions'
    )
  ) then
    raise exception 'Permission denied';
  end if;

  perform private.assert_finance_chart_date_range(
    _start_date,
    _end_date,
    case pg_catalog.lower(coalesce(_interval, 'monthly'))
      when 'daily' then 366
      else 3660
    end
  );

  can_view_amount := public.has_workspace_permission(
    _ws_id,
    _actor_id,
    'view_confidential_amount'
  );

  v_interval := case _interval
    when 'daily' then 'day'
    when 'weekly' then 'week'
    when 'monthly' then 'month'
    when 'yearly' then 'year'
    else 'month'
  end;

  if _end_date is not null then
    v_end_ts := _end_date;
  elsif _anchor_to_latest then
    select pg_catalog.max(txn.taken_at)
    into v_latest_ts
    from public.wallet_transactions txn
    join private.workspace_wallets wallet
      on txn.wallet_id = wallet.id
    where wallet.ws_id = _ws_id
      and (_wallet_ids is null or txn.wallet_id = any(_wallet_ids))
      and (
        (_transaction_type = 'expense' and txn.amount < 0)
        or (_transaction_type = 'income' and txn.amount > 0)
        or _transaction_type = 'all'
      )
      and (
        (not include_confidential and not txn.is_amount_confidential)
        or (
          include_confidential
          and (not txn.is_amount_confidential or can_view_amount)
        )
      );

    v_end_ts := coalesce(
      v_latest_ts,
      (
        pg_catalog.date_trunc('day', pg_catalog.now() at time zone _timezone)
        + interval '1 day - 1 microsecond'
      ) at time zone _timezone
    );
  else
    v_end_ts := (
      pg_catalog.date_trunc('day', pg_catalog.now() at time zone _timezone)
      + interval '1 day - 1 microsecond'
    ) at time zone _timezone;
  end if;

  if _start_date is not null then
    v_start_ts := _start_date;
  else
    v_start_ts := case v_interval
      when 'day' then v_end_ts - interval '30 days'
      when 'week' then v_end_ts - interval '12 weeks'
      when 'month' then v_end_ts - interval '11 months'
      when 'year' then v_end_ts - interval '4 years'
      else v_end_ts - interval '11 months'
    end;
  end if;

  return query
  select
    (
      pg_catalog.date_trunc(
        v_interval,
        txn.taken_at at time zone _timezone
      )
    )::date as period,
    category.id as category_id,
    coalesce(category.name, 'Uncategorized')::text as category_name,
    category.icon::text as category_icon,
    category.color::text as category_color,
    coalesce(
      pg_catalog.sum(pg_catalog.abs(txn.amount)),
      0
    )::numeric as total
  from public.wallet_transactions txn
  join private.workspace_wallets wallet on txn.wallet_id = wallet.id
  left join public.transaction_categories category
    on txn.category_id = category.id
  where wallet.ws_id = _ws_id
    and (_wallet_ids is null or txn.wallet_id = any(_wallet_ids))
    and (
      (_transaction_type = 'expense' and txn.amount < 0)
      or (_transaction_type = 'income' and txn.amount > 0)
      or _transaction_type = 'all'
    )
    and txn.taken_at >= v_start_ts
    and txn.taken_at <= v_end_ts
    and (
      (not include_confidential and not txn.is_amount_confidential)
      or (
        include_confidential
        and (not txn.is_amount_confidential or can_view_amount)
      )
    )
  group by
    pg_catalog.date_trunc(
      v_interval,
      txn.taken_at at time zone _timezone
    ),
    category.id,
    category.name,
    category.icon,
    category.color
  order by period, total desc;
end;
$$;

revoke all on function private.get_category_breakdown(
  uuid, uuid, timestamp with time zone, timestamp with time zone, boolean,
  text, text, boolean, text, uuid[]
) from public, anon, authenticated;
grant execute on function private.get_category_breakdown(
  uuid, uuid, timestamp with time zone, timestamp with time zone, boolean,
  text, text, boolean, text, uuid[]
) to service_role;

CREATE OR REPLACE FUNCTION public.get_category_breakdown(
  _ws_id UUID,
  _start_date TIMESTAMPTZ DEFAULT NULL,
  _end_date TIMESTAMPTZ DEFAULT NULL,
  include_confidential BOOLEAN DEFAULT TRUE,
  _transaction_type TEXT DEFAULT 'expense',
  _interval TEXT DEFAULT 'monthly'
)
RETURNS TABLE (
  period DATE,
  category_id UUID,
  category_name TEXT,
  category_icon TEXT,
  category_color TEXT,
  total NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, private, public, pg_temp
AS $$
DECLARE
  can_view_amount boolean;
  v_start_date DATE;
  v_end_date DATE;
  v_interval TEXT;
BEGIN
  -- caller check (20261027151300)
  IF COALESCE(auth.role(), '') <> 'service_role'
    AND (
      auth.uid() IS NULL
      OR NOT (
        public.has_workspace_permission(_ws_id, auth.uid(), 'view_finance_stats') IS TRUE
        OR public.has_workspace_permission(_ws_id, auth.uid(), 'view_transactions') IS TRUE
      )
    )
  THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;
  -- end caller check
  -- Check if user has permission to view confidential amounts
  can_view_amount := public.has_workspace_permission(_ws_id, auth.uid(), 'view_confidential_amount');

  -- Validate and normalize interval
  v_interval := CASE _interval
    WHEN 'daily' THEN 'day'
    WHEN 'weekly' THEN 'week'
    WHEN 'monthly' THEN 'month'
    WHEN 'yearly' THEN 'year'
    ELSE 'month'  -- Default to month
  END;

  -- Default date range based on interval if not provided
  v_end_date := COALESCE(_end_date::DATE, CURRENT_DATE);
  v_start_date := COALESCE(_start_date::DATE,
    CASE v_interval
      WHEN 'day' THEN v_end_date - INTERVAL '30 days'
      WHEN 'week' THEN v_end_date - INTERVAL '12 weeks'
      WHEN 'month' THEN v_end_date - INTERVAL '11 months'
      WHEN 'year' THEN v_end_date - INTERVAL '4 years'
      ELSE v_end_date - INTERVAL '11 months'
    END
  );

  RETURN QUERY
  SELECT
    date_trunc(v_interval, wt.taken_at)::DATE AS period,
    tc.id AS category_id,
    COALESCE(tc.name, 'Uncategorized')::TEXT AS category_name,
    tc.icon::TEXT AS category_icon,
    tc.color::TEXT AS category_color,
    COALESCE(SUM(ABS(wt.amount)), 0)::NUMERIC AS total
  FROM wallet_transactions wt
  JOIN workspace_wallets ww ON wt.wallet_id = ww.id
  LEFT JOIN transaction_categories tc ON wt.category_id = tc.id
  WHERE ww.ws_id = _ws_id
    -- Transaction type filter
    AND (
      (_transaction_type = 'expense' AND wt.amount < 0)
      OR (_transaction_type = 'income' AND wt.amount > 0)
      OR (_transaction_type = 'all')
    )
    AND wt.taken_at::DATE >= v_start_date
    AND wt.taken_at::DATE <= v_end_date
    -- Confidential filtering
    AND (
      (NOT include_confidential AND NOT wt.is_amount_confidential)
      OR
      (include_confidential AND (NOT wt.is_amount_confidential OR can_view_amount))
    )
  GROUP BY date_trunc(v_interval, wt.taken_at), tc.id, tc.name, tc.icon, tc.color
  ORDER BY period, total DESC;
END;
$$;

revoke all on function public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_category_breakdown(
  _ws_id UUID,
  _start_date TIMESTAMPTZ DEFAULT NULL,
  _end_date TIMESTAMPTZ DEFAULT NULL,
  include_confidential BOOLEAN DEFAULT TRUE,
  _transaction_type TEXT DEFAULT 'expense',
  _interval TEXT DEFAULT 'monthly',
  _anchor_to_latest BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  period DATE,
  category_id UUID,
  category_name TEXT,
  category_icon TEXT,
  category_color TEXT,
  total NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, private, public, pg_temp
AS $$
DECLARE
  can_view_amount boolean;
  v_start_date DATE;
  v_end_date DATE;
  v_interval TEXT;
  v_latest_date DATE;
BEGIN
  -- caller check (20261027151300)
  IF COALESCE(auth.role(), '') <> 'service_role'
    AND (
      auth.uid() IS NULL
      OR NOT (
        public.has_workspace_permission(_ws_id, auth.uid(), 'view_finance_stats') IS TRUE
        OR public.has_workspace_permission(_ws_id, auth.uid(), 'view_transactions') IS TRUE
      )
    )
  THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;
  -- end caller check
  -- Check if user has permission to view confidential amounts
  can_view_amount := public.has_workspace_permission(_ws_id, auth.uid(), 'view_confidential_amount');

  -- Validate and normalize interval
  v_interval := CASE _interval
    WHEN 'daily' THEN 'day'
    WHEN 'weekly' THEN 'week'
    WHEN 'monthly' THEN 'month'
    WHEN 'yearly' THEN 'year'
    ELSE 'month'  -- Default to month
  END;

  -- Determine end date
  IF _end_date IS NOT NULL THEN
    v_end_date := _end_date::DATE;
  ELSIF _anchor_to_latest THEN
    -- Find the most recent transaction date for this workspace and transaction type
    SELECT MAX(wt.taken_at::DATE) INTO v_latest_date
    FROM wallet_transactions wt
    JOIN workspace_wallets ww ON wt.wallet_id = ww.id
    WHERE ww.ws_id = _ws_id
      AND (
        (_transaction_type = 'expense' AND wt.amount < 0)
        OR (_transaction_type = 'income' AND wt.amount > 0)
        OR (_transaction_type = 'all')
      )
      AND (
        (NOT include_confidential AND NOT wt.is_amount_confidential)
        OR
        (include_confidential AND (NOT wt.is_amount_confidential OR can_view_amount))
      );

    -- Use latest transaction date, or fall back to current date if no transactions
    v_end_date := COALESCE(v_latest_date, CURRENT_DATE);
  ELSE
    v_end_date := CURRENT_DATE;
  END IF;

  -- Calculate start date based on interval
  v_start_date := COALESCE(_start_date::DATE,
    CASE v_interval
      WHEN 'day' THEN v_end_date - INTERVAL '30 days'
      WHEN 'week' THEN v_end_date - INTERVAL '12 weeks'
      WHEN 'month' THEN v_end_date - INTERVAL '11 months'
      WHEN 'year' THEN v_end_date - INTERVAL '4 years'
      ELSE v_end_date - INTERVAL '11 months'
    END
  );

  RETURN QUERY
  SELECT
    date_trunc(v_interval, wt.taken_at)::DATE AS period,
    tc.id AS category_id,
    COALESCE(tc.name, 'Uncategorized')::TEXT AS category_name,
    tc.icon::TEXT AS category_icon,
    tc.color::TEXT AS category_color,
    COALESCE(SUM(ABS(wt.amount)), 0)::NUMERIC AS total
  FROM wallet_transactions wt
  JOIN workspace_wallets ww ON wt.wallet_id = ww.id
  LEFT JOIN transaction_categories tc ON wt.category_id = tc.id
  WHERE ww.ws_id = _ws_id
    -- Transaction type filter
    AND (
      (_transaction_type = 'expense' AND wt.amount < 0)
      OR (_transaction_type = 'income' AND wt.amount > 0)
      OR (_transaction_type = 'all')
    )
    AND wt.taken_at::DATE >= v_start_date
    AND wt.taken_at::DATE <= v_end_date
    -- Confidential filtering
    AND (
      (NOT include_confidential AND NOT wt.is_amount_confidential)
      OR
      (include_confidential AND (NOT wt.is_amount_confidential OR can_view_amount))
    )
  GROUP BY date_trunc(v_interval, wt.taken_at), tc.id, tc.name, tc.icon, tc.color
  ORDER BY period, total DESC;
END;
$$;

revoke all on function public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text,boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text,boolean) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text,boolean) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_monthly_category_breakdown(
  _ws_id UUID,
  _start_date TIMESTAMPTZ DEFAULT NULL,
  _end_date TIMESTAMPTZ DEFAULT NULL,
  include_confidential BOOLEAN DEFAULT TRUE
)
RETURNS TABLE (
  month DATE,
  category_id UUID,
  category_name TEXT,
  category_icon TEXT,
  category_color TEXT,
  total NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, private, public, pg_temp
AS $$
DECLARE
  can_view_amount boolean;
  v_start_date DATE;
  v_end_date DATE;
BEGIN
  -- caller check (20261027151300)
  IF COALESCE(auth.role(), '') <> 'service_role'
    AND (
      auth.uid() IS NULL
      OR NOT (
        public.has_workspace_permission(_ws_id, auth.uid(), 'view_finance_stats') IS TRUE
        OR public.has_workspace_permission(_ws_id, auth.uid(), 'view_transactions') IS TRUE
      )
    )
  THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;
  -- end caller check
  -- Check if user has permission to view confidential amounts
  can_view_amount := public.has_workspace_permission(_ws_id, auth.uid(), 'view_confidential_amount');

  -- Default to last 12 months if no dates provided
  v_end_date := COALESCE(date_trunc('month', _end_date)::DATE, date_trunc('month', CURRENT_DATE)::DATE);
  v_start_date := COALESCE(date_trunc('month', _start_date)::DATE, v_end_date - INTERVAL '11 months');

  RETURN QUERY
  SELECT
    date_trunc('month', wt.taken_at)::DATE AS month,
    tc.id AS category_id,
    COALESCE(tc.name, 'Uncategorized')::TEXT AS category_name,
    tc.icon::TEXT AS category_icon,
    tc.color::TEXT AS category_color,
    COALESCE(SUM(ABS(wt.amount)), 0)::NUMERIC AS total
  FROM wallet_transactions wt
  JOIN workspace_wallets ww ON wt.wallet_id = ww.id
  LEFT JOIN transaction_categories tc ON wt.category_id = tc.id
  WHERE ww.ws_id = _ws_id
    AND wt.amount < 0  -- Only expenses
    AND date_trunc('month', wt.taken_at)::DATE >= v_start_date
    AND date_trunc('month', wt.taken_at)::DATE <= v_end_date
    -- Confidential filtering
    AND (
      (NOT include_confidential AND NOT wt.is_amount_confidential)
      OR
      (include_confidential AND (NOT wt.is_amount_confidential OR can_view_amount))
    )
  GROUP BY date_trunc('month', wt.taken_at), tc.id, tc.name, tc.icon, tc.color
  ORDER BY month, total DESC;
END;
$$;

revoke all on function public.get_monthly_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_monthly_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_monthly_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_spending_trends(
  _ws_id uuid,
  _days integer DEFAULT 30,
  _timezone text DEFAULT 'UTC'
)
RETURNS TABLE(
  date date,
  amount double precision
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, private, public, pg_temp
AS $$
DECLARE
  v_days integer;
  v_timezone text;
  v_start_date date;
  v_end_date date;
  v_start_at timestamp with time zone;
  v_end_at timestamp with time zone;
  v_can_view_amount boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_workspace_permission(
    _ws_id,
    auth.uid(),
    'view_transactions'
  ) THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;

  BEGIN
    PERFORM now() AT TIME ZONE _timezone;
    v_timezone := _timezone;
  EXCEPTION WHEN OTHERS THEN
    v_timezone := 'UTC';
  END;

  v_days := LEAST(GREATEST(COALESCE(_days, 30), 1), 366);
  v_end_date := (now() AT TIME ZONE v_timezone)::date;
  v_start_date := v_end_date - (v_days - 1);
  v_start_at := v_start_date::timestamp AT TIME ZONE v_timezone;
  v_end_at := (v_end_date + 1)::timestamp AT TIME ZONE v_timezone;
  v_can_view_amount := public.has_workspace_permission(
    _ws_id,
    auth.uid(),
    'view_confidential_amount'
  );

  RETURN QUERY
  WITH day_series AS (
    SELECT generate_series(
      v_start_date,
      v_end_date,
      interval '1 day'
    )::date AS spending_date
  ),
  daily_spending AS (
    SELECT
      (wt.taken_at AT TIME ZONE v_timezone)::date AS spending_date,
      COALESCE(SUM(ABS(wt.amount)), 0)::double precision AS spending_amount
    FROM public.wallet_transactions wt
    JOIN private.workspace_wallets ww
      ON ww.id = wt.wallet_id
    WHERE ww.ws_id = _ws_id
      AND COALESCE(wt.amount, 0) < 0
      AND wt.taken_at >= v_start_at
      AND wt.taken_at < v_end_at
      AND (NOT wt.is_amount_confidential OR v_can_view_amount)
    GROUP BY (wt.taken_at AT TIME ZONE v_timezone)::date
  )
  SELECT
    ds.spending_date AS date,
    COALESCE(daily_spending.spending_amount, 0)::double precision AS amount
  FROM day_series ds
  LEFT JOIN daily_spending
    ON daily_spending.spending_date = ds.spending_date
  ORDER BY ds.spending_date;
END;
$$;

revoke all on function public.get_spending_trends(uuid,integer,text)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_spending_trends(uuid,integer,text) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_spending_trends(uuid,integer,text) to authenticated;

drop function if exists private.get_category_breakdown_by_date(
  uuid, date, date, boolean, text, text, boolean
);

notify pgrst, 'reload schema';
commit;
