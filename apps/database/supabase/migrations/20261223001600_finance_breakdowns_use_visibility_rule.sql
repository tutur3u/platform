-- Category breakdowns and spending trends read through
-- private.visible_finance_transactions, so they count only wallets the member
-- may open, rows inside their viewing window and amounts they may see.
--
-- Signatures and grants are unchanged. No table, row or policy changes.
--
-- Safe to apply again, but never after 20261223012200 or 20261223020100: those
-- replace functions of this set, and running this file would undo them. It
-- stops while they are live.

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
    raise exception 'Roll back 20261223020100 and 20261223012200 first: this migration would undo %', v_reader;
  end if;
end;
$$;

-- Finance statistics viewers keep workspace-wide totals, as on the overview.
-- Anyone else only gets the transactions they can open.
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
set search_path = pg_catalog, pg_temp
as $$
declare
  v_whole_workspace boolean;
  v_start_ts timestamp with time zone;
  v_end_ts timestamp with time zone;
  v_interval text;
  v_latest_ts timestamp with time zone;
begin
  v_whole_workspace := coalesce(
    public.has_workspace_permission(_ws_id, _actor_id, 'view_finance_stats'),
    false
  );

  if _actor_id is null or not (
    v_whole_workspace
    or coalesce(
      public.has_workspace_permission(_ws_id, _actor_id, 'view_transactions'),
      false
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
    from private.visible_finance_transactions(
      _ws_id, _actor_id, v_whole_workspace
    ) txn
    where (_wallet_ids is null or txn.wallet_id = any(_wallet_ids))
      and (
        (_transaction_type = 'expense' and txn.amount < 0)
        or (_transaction_type = 'income' and txn.amount > 0)
        or _transaction_type = 'all'
      )
      and not txn.amount_hidden
      and (include_confidential or not txn.is_amount_confidential);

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

  -- A hidden category counts as Uncategorized, so its name stays hidden.
  return query
  select
    (
      pg_catalog.date_trunc(
        v_interval,
        txn.taken_at at time zone _timezone
      )
    )::date as period,
    case when txn.category_name is not null then txn.category_id end,
    coalesce(txn.category_name, 'Uncategorized')::text,
    txn.category_icon,
    txn.category_color,
    coalesce(
      pg_catalog.sum(pg_catalog.abs(txn.amount)),
      0
    )::numeric as total
  from private.visible_finance_transactions(
    _ws_id, _actor_id, v_whole_workspace
  ) txn
  where (_wallet_ids is null or txn.wallet_id = any(_wallet_ids))
    and (
      (_transaction_type = 'expense' and txn.amount < 0)
      or (_transaction_type = 'income' and txn.amount > 0)
      or _transaction_type = 'all'
    )
    and txn.taken_at >= v_start_ts
    and txn.taken_at <= v_end_ts
    and not txn.amount_hidden
    and (include_confidential or not txn.is_amount_confidential)
  group by 1, 2, 3, 4, 5
  order by 1, 6 desc;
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

-- The public breakdowns without a time zone are callable by signed-in members
-- and share this query. They compare dates in the session time zone.
-- tuturuuu: no-grant (internal)
create or replace function private.get_category_breakdown_by_date(
  _ws_id uuid,
  _start_date date,
  _end_date date,
  _include_confidential boolean,
  _transaction_type text,
  _interval text,
  _anchor_to_latest boolean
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
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_whole_workspace boolean;
  v_start_date date;
  v_end_date date := _end_date;
  v_interval text;
begin
  v_whole_workspace := coalesce(
    public.has_workspace_permission(_ws_id, v_actor, 'view_finance_stats'),
    false
  );

  if coalesce(auth.role(), '') = 'service_role' then
    -- Server code authorizes first. Confidential amounts stay hidden unless
    -- the request also names a member who may view them.
    v_whole_workspace := true;
  elsif v_actor is null or not (
    v_whole_workspace
    or coalesce(
      public.has_workspace_permission(_ws_id, v_actor, 'view_transactions'),
      false
    )
  ) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;

  v_interval := case _interval
    when 'daily' then 'day'
    when 'weekly' then 'week'
    when 'monthly' then 'month'
    when 'yearly' then 'year'
    else 'month'
  end;

  if v_end_date is null and _anchor_to_latest then
    select max(txn.taken_at::date)
    into v_end_date
    from private.visible_finance_transactions(
      _ws_id, v_actor, v_whole_workspace
    ) txn
    where (
        (_transaction_type = 'expense' and txn.amount < 0)
        or (_transaction_type = 'income' and txn.amount > 0)
        or _transaction_type = 'all'
      )
      and not txn.amount_hidden
      and (_include_confidential or not txn.is_amount_confidential);
  end if;
  v_end_date := coalesce(v_end_date, current_date);

  v_start_date := coalesce(
    _start_date,
    (case v_interval
      when 'day' then v_end_date - interval '30 days'
      when 'week' then v_end_date - interval '12 weeks'
      when 'year' then v_end_date - interval '4 years'
      else v_end_date - interval '11 months'
    end)::date
  );

  return query
  select
    date_trunc(v_interval, txn.taken_at)::date,
    case when txn.category_name is not null then txn.category_id end,
    coalesce(txn.category_name, 'Uncategorized')::text,
    txn.category_icon,
    txn.category_color,
    coalesce(sum(abs(txn.amount)), 0)::numeric
  from private.visible_finance_transactions(
    _ws_id, v_actor, v_whole_workspace
  ) txn
  where (
      (_transaction_type = 'expense' and txn.amount < 0)
      or (_transaction_type = 'income' and txn.amount > 0)
      or _transaction_type = 'all'
    )
    and txn.taken_at::date >= v_start_date
    and txn.taken_at::date <= v_end_date
    and not txn.amount_hidden
    and (_include_confidential or not txn.is_amount_confidential)
  group by 1, 2, 3, 4, 5
  order by 1, 6 desc;
end;
$$;

revoke all on function private.get_category_breakdown_by_date(
  uuid, date, date, boolean, text, text, boolean
) from public, anon, authenticated, service_role;

create or replace function public.get_category_breakdown(
  _ws_id uuid,
  _start_date timestamp with time zone default null,
  _end_date timestamp with time zone default null,
  include_confidential boolean default true,
  _transaction_type text default 'expense',
  _interval text default 'monthly'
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
set search_path = pg_catalog, pg_temp
as $$
begin
  return query
  select * from private.get_category_breakdown_by_date(
    _ws_id, _start_date::date, _end_date::date, include_confidential,
    _transaction_type, _interval, false
  );
end;
$$;

revoke all on function public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text) to authenticated, service_role;

create or replace function public.get_category_breakdown(
  _ws_id uuid,
  _start_date timestamp with time zone default null,
  _end_date timestamp with time zone default null,
  include_confidential boolean default true,
  _transaction_type text default 'expense',
  _interval text default 'monthly',
  _anchor_to_latest boolean default false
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
set search_path = pg_catalog, pg_temp
as $$
begin
  return query
  select * from private.get_category_breakdown_by_date(
    _ws_id, _start_date::date, _end_date::date, include_confidential,
    _transaction_type, _interval, _anchor_to_latest
  );
end;
$$;

revoke all on function public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text,boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text,boolean) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean,text,text,boolean) to authenticated, service_role;

-- Whole months, so the end month is included to its last day.
create or replace function public.get_monthly_category_breakdown(
  _ws_id uuid,
  _start_date timestamp with time zone default null,
  _end_date timestamp with time zone default null,
  include_confidential boolean default true
)
returns table(
  month date,
  category_id uuid,
  category_name text,
  category_icon text,
  category_color text,
  total numeric
)
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_end_month date := date_trunc('month', coalesce(_end_date, current_date::timestamp with time zone))::date;
begin
  return query
  select * from private.get_category_breakdown_by_date(
    _ws_id,
    coalesce(
      date_trunc('month', _start_date)::date,
      (v_end_month - interval '11 months')::date
    ),
    (v_end_month + interval '1 month - 1 day')::date,
    include_confidential, 'expense', 'monthly', false
  );
end;
$$;

revoke all on function public.get_monthly_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_monthly_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_monthly_category_breakdown(uuid,timestamp with time zone,timestamp with time zone,boolean) to authenticated, service_role;

create or replace function public.get_spending_trends(
  _ws_id uuid,
  _days integer default 30,
  _timezone text default 'UTC'
)
returns table(
  date date,
  amount double precision
)
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_days integer;
  v_timezone text;
  v_start_date date;
  v_end_date date;
  v_start_at timestamp with time zone;
  v_end_at timestamp with time zone;
begin
  if auth.uid() is null or public.has_workspace_permission(
    _ws_id,
    auth.uid(),
    'view_transactions'
  ) is not true then
    raise exception 'Permission denied';
  end if;

  begin
    perform now() at time zone _timezone;
    v_timezone := _timezone;
  exception when others then
    v_timezone := 'UTC';
  end;

  v_days := least(greatest(coalesce(_days, 30), 1), 366);
  v_end_date := (now() at time zone v_timezone)::date;
  v_start_date := v_end_date - (v_days - 1);
  v_start_at := v_start_date::timestamp at time zone v_timezone;
  v_end_at := (v_end_date + 1)::timestamp at time zone v_timezone;

  return query
  with day_series as (
    select generate_series(
      v_start_date,
      v_end_date,
      interval '1 day'
    )::date as spending_date
  ),
  daily_spending as (
    select
      (txn.taken_at at time zone v_timezone)::date as spending_date,
      sum(-txn.amount)::double precision as spending_amount
    from private.visible_finance_transactions(_ws_id, auth.uid()) txn
    where txn.amount < 0
      and txn.taken_at >= v_start_at
      and txn.taken_at < v_end_at
    group by 1
  )
  select
    day_series.spending_date,
    coalesce(daily_spending.spending_amount, 0)::double precision
  from day_series
  left join daily_spending
    on daily_spending.spending_date = day_series.spending_date
  order by day_series.spending_date;
end;
$$;

revoke all on function public.get_spending_trends(uuid,integer,text)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_spending_trends(uuid,integer,text) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_spending_trends(uuid,integer,text) to authenticated;
