-- Finance charts counted both legs of a wallet transfer: the debit leg as
-- expense and the credit leg as income, so moving money between two of the
-- workspace's own wallets inflated both series. GH-1689.
--
-- The daily and monthly chart RPCs and the private income/expense chart
-- summary now leave out any wallet_transactions row linked in
-- public.workspace_wallet_transfers (either leg) from the income and expense
-- totals. Opening and closing balances in the summary still include
-- transfers, because a transfer really moves the balance of each wallet.
--
-- Nothing else changes: SECURITY DEFINER, the caller permission guards, the
-- date-range guards in the public wrappers, the confidential-amount rules and
-- the EXECUTE grants are as before. The daily and monthly bodies are the
-- 20261118112152 bodies plus the transfer filter. The private summary body is
-- the 20260531181717 body as rewritten by 20260601002502 (private wallets),
-- plus the transfer filter, now with every reference qualified and a pinned
-- search_path.

set local lock_timeout = '5s';

create or replace function public.get_daily_income_expense_range(
  _ws_id uuid,
  _start_date timestamp with time zone default null,
  _end_date timestamp with time zone default null,
  include_confidential boolean default true
)
returns table (
  day date,
  total_income numeric,
  total_expense numeric
)
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  can_view_amount boolean;
  v_start_date date;
  v_end_date date;
begin
  if auth.uid() is null or not public.has_workspace_permission(
    _ws_id,
    auth.uid(),
    'view_finance_stats'
  ) then
    raise exception 'Permission denied';
  end if;

  perform private.assert_finance_chart_date_range(_start_date, _end_date, 366);

  can_view_amount := public.has_workspace_permission(
    _ws_id,
    auth.uid(),
    'view_confidential_amount'
  );

  v_end_date := coalesce(_end_date::date, current_date);
  v_start_date := coalesce(_start_date::date, v_end_date - interval '13 days');

  return query
  with date_series as (
    select generate_series(v_start_date, v_end_date, '1 day'::interval)::date as day
  ),
  daily_transactions as (
    select
      date_trunc('day', wt.taken_at::timestamp)::date as day,
      sum(case when wt.amount > 0 then wt.amount else 0 end)::numeric as income,
      sum(case when wt.amount < 0 then wt.amount else 0 end)::numeric as expense
    from public.wallet_transactions wt
    inner join private.workspace_wallets ww
      on wt.wallet_id = ww.id
    where wt.taken_at::date >= v_start_date
      and wt.taken_at::date <= v_end_date
      and ww.ws_id = _ws_id
      and (
        (not include_confidential and not wt.is_amount_confidential)
        or (
          include_confidential
          and (not wt.is_amount_confidential or can_view_amount)
        )
      )
      and not exists (
        select 1
        from public.workspace_wallet_transfers wwt
        where wwt.from_transaction_id = wt.id
      )
      and not exists (
        select 1
        from public.workspace_wallet_transfers wwt
        where wwt.to_transaction_id = wt.id
      )
    group by date_trunc('day', wt.taken_at::timestamp)::date
  )
  select
    ds.day,
    coalesce(dt.income, 0)::numeric as total_income,
    abs(coalesce(dt.expense, 0))::numeric as total_expense
  from date_series ds
  left join daily_transactions dt
    on ds.day = dt.day
  order by ds.day;
end;
$$;

create or replace function public.get_monthly_income_expense_range(
  _ws_id uuid,
  _start_date timestamp with time zone default null,
  _end_date timestamp with time zone default null,
  include_confidential boolean default true
)
returns table (
  month date,
  total_income numeric,
  total_expense numeric
)
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  can_view_amount boolean;
  v_start_date date;
  v_end_date date;
begin
  if auth.uid() is null or not public.has_workspace_permission(
    _ws_id,
    auth.uid(),
    'view_finance_stats'
  ) then
    raise exception 'Permission denied';
  end if;

  perform private.assert_finance_chart_date_range(_start_date, _end_date, 3660);

  can_view_amount := public.has_workspace_permission(
    _ws_id,
    auth.uid(),
    'view_confidential_amount'
  );

  v_end_date := coalesce(
    date_trunc('month', _end_date)::date,
    date_trunc('month', current_date)::date
  );
  v_start_date := coalesce(
    date_trunc('month', _start_date)::date,
    v_end_date - interval '11 months'
  );

  return query
  with month_series as (
    select generate_series(v_start_date, v_end_date, '1 month'::interval)::date as month
  ),
  monthly_transactions as (
    select
      date_trunc('month', wt.taken_at::timestamp)::date as month,
      sum(case when wt.amount > 0 then wt.amount else 0 end)::numeric as income,
      sum(case when wt.amount < 0 then wt.amount else 0 end)::numeric as expense
    from public.wallet_transactions wt
    inner join private.workspace_wallets ww
      on wt.wallet_id = ww.id
    where date_trunc('month', wt.taken_at::timestamp)::date >= v_start_date
      and date_trunc('month', wt.taken_at::timestamp)::date <= v_end_date
      and ww.ws_id = _ws_id
      and (
        (not include_confidential and not wt.is_amount_confidential)
        or (
          include_confidential
          and (not wt.is_amount_confidential or can_view_amount)
        )
      )
      and not exists (
        select 1
        from public.workspace_wallet_transfers wwt
        where wwt.from_transaction_id = wt.id
      )
      and not exists (
        select 1
        from public.workspace_wallet_transfers wwt
        where wwt.to_transaction_id = wt.id
      )
    group by date_trunc('month', wt.taken_at::timestamp)::date
  )
  select
    ms.month,
    coalesce(mt.income, 0)::numeric as total_income,
    abs(coalesce(mt.expense, 0))::numeric as total_expense
  from month_series ms
  left join monthly_transactions mt
    on ms.month = mt.month
  order by ms.month;
end;
$$;

-- CREATE OR REPLACE keeps existing grants; restate the execute boundary the
-- chart RPCs had before this migration so it is explicit in this file.
revoke all on function public.get_daily_income_expense_range(
  uuid, timestamp with time zone, timestamp with time zone, boolean
) from public, anon, authenticated;
grant execute on function public.get_daily_income_expense_range(
  uuid, timestamp with time zone, timestamp with time zone, boolean
) to service_role;
-- tuturuuu: reviewed(function-grant): public.get_daily_income_expense_range(uuid,timestamp with time zone,timestamp with time zone,boolean) review=FIN-WALLET-RPC-01
grant execute on function public.get_daily_income_expense_range(
  uuid, timestamp with time zone, timestamp with time zone, boolean
) to authenticated;

revoke all on function public.get_monthly_income_expense_range(
  uuid, timestamp with time zone, timestamp with time zone, boolean
) from public, anon, authenticated;
grant execute on function public.get_monthly_income_expense_range(
  uuid, timestamp with time zone, timestamp with time zone, boolean
) to service_role;
-- tuturuuu: reviewed(function-grant): public.get_monthly_income_expense_range(uuid,timestamp with time zone,timestamp with time zone,boolean) review=FIN-WALLET-RPC-01
grant execute on function public.get_monthly_income_expense_range(
  uuid, timestamp with time zone, timestamp with time zone, boolean
) to authenticated;

create or replace function private.get_income_expense_chart_summary(
  _ws_id uuid,
  _actor_id uuid,
  _start_date timestamp with time zone default null,
  _end_date timestamp with time zone default null,
  include_confidential boolean default true,
  _interval text default 'daily'
)
returns jsonb
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_interval text;
  v_start_date date;
  v_end_date date;
  v_start_at timestamp with time zone;
  v_end_at timestamp with time zone;
  v_can_view_amount boolean;
begin
  v_interval := lower(coalesce(_interval, 'daily'));

  if v_interval not in ('daily', 'monthly') then
    raise exception 'Invalid chart interval: %', _interval;
  end if;

  if _actor_id is null or not public.has_workspace_permission(
    _ws_id,
    _actor_id,
    'view_finance_stats'
  ) then
    raise exception 'Permission denied';
  end if;

  v_can_view_amount := public.has_workspace_permission(
    _ws_id,
    _actor_id,
    'view_confidential_amount'
  );

  if v_interval = 'daily' then
    v_end_date := coalesce(_end_date::date, current_date);
    v_start_date := coalesce(_start_date::date, v_end_date - 13);
    v_start_at := v_start_date::timestamp with time zone;
    v_end_at := (v_end_date + 1)::timestamp with time zone;

    return (
      with period_series as (
        select generate_series(
          v_start_date,
          v_end_date,
          interval '1 day'
        )::date as period_date
      ),
      opening_balance as (
        select coalesce(sum(wt.amount), 0)::numeric as amount
        from public.wallet_transactions wt
        join private.workspace_wallets ww
          on ww.id = wt.wallet_id
        where ww.ws_id = _ws_id
          and wt.taken_at < v_start_at
          and (
            (not include_confidential and not wt.is_amount_confidential)
            or (
              include_confidential
              and (not wt.is_amount_confidential or v_can_view_amount)
            )
          )
      ),
      closing_balance as (
        select coalesce(sum(wt.amount), 0)::numeric as amount
        from public.wallet_transactions wt
        join private.workspace_wallets ww
          on ww.id = wt.wallet_id
        where ww.ws_id = _ws_id
          and wt.taken_at < v_end_at
          and (
            (not include_confidential and not wt.is_amount_confidential)
            or (
              include_confidential
              and (not wt.is_amount_confidential or v_can_view_amount)
            )
          )
      ),
      period_totals as (
        select
          wt.taken_at::date as period_date,
          coalesce(sum(case when wt.amount > 0 then wt.amount else 0 end), 0)::numeric as total_income,
          abs(coalesce(sum(case when wt.amount < 0 then wt.amount else 0 end), 0))::numeric as total_expense
        from public.wallet_transactions wt
        join private.workspace_wallets ww
          on ww.id = wt.wallet_id
        where ww.ws_id = _ws_id
          and wt.taken_at >= v_start_at
          and wt.taken_at < v_end_at
          and (
            (not include_confidential and not wt.is_amount_confidential)
            or (
              include_confidential
              and (not wt.is_amount_confidential or v_can_view_amount)
            )
          )
          and not exists (
            select 1
            from public.workspace_wallet_transfers wwt
            where wwt.from_transaction_id = wt.id
          )
          and not exists (
            select 1
            from public.workspace_wallet_transfers wwt
            where wwt.to_transaction_id = wt.id
          )
        group by wt.taken_at::date
      ),
      series as (
        select
          ps.period_date,
          coalesce(pt.total_income, 0)::numeric as total_income,
          coalesce(pt.total_expense, 0)::numeric as total_expense
        from period_series ps
        left join period_totals pt
          on pt.period_date = ps.period_date
        order by ps.period_date
      ),
      summary as (
        select
          coalesce(sum(total_income), 0)::numeric as total_income,
          coalesce(sum(total_expense), 0)::numeric as total_expense,
          coalesce(sum(total_income - total_expense), 0)::numeric as net_total,
          coalesce(avg(total_income), 0)::numeric as average_income,
          coalesce(avg(total_expense), 0)::numeric as average_expense
        from series
      )
      select jsonb_build_object(
        'opening_balance', (select amount from opening_balance),
        'closing_balance', (select amount from closing_balance),
        'total_income', (select total_income from summary),
        'total_expense', (select total_expense from summary),
        'net_total', (select net_total from summary),
        'average_income', (select average_income from summary),
        'average_expense', (select average_expense from summary),
        'data', coalesce(
          (
            select jsonb_agg(
              jsonb_build_object(
                'period', s.period_date,
                'total_income', s.total_income,
                'total_expense', s.total_expense
              )
              order by s.period_date
            )
            from series s
          ),
          '[]'::jsonb
        )
      )
    );
  end if;

  v_end_date := coalesce(
    date_trunc('month', _end_date)::date,
    date_trunc('month', current_date)::date
  );
  v_start_date := coalesce(
    date_trunc('month', _start_date)::date,
    (v_end_date - interval '11 months')::date
  );
  v_start_at := v_start_date::timestamp with time zone;
  v_end_at := (v_end_date + interval '1 month')::timestamp with time zone;

  return (
    with period_series as (
      select generate_series(
        v_start_date,
        v_end_date,
        interval '1 month'
      )::date as period_date
    ),
    opening_balance as (
      select coalesce(sum(wt.amount), 0)::numeric as amount
      from public.wallet_transactions wt
      join private.workspace_wallets ww
        on ww.id = wt.wallet_id
      where ww.ws_id = _ws_id
        and wt.taken_at < v_start_at
        and (
          (not include_confidential and not wt.is_amount_confidential)
          or (
            include_confidential
            and (not wt.is_amount_confidential or v_can_view_amount)
          )
        )
    ),
    closing_balance as (
      select coalesce(sum(wt.amount), 0)::numeric as amount
      from public.wallet_transactions wt
      join private.workspace_wallets ww
        on ww.id = wt.wallet_id
      where ww.ws_id = _ws_id
        and wt.taken_at < v_end_at
        and (
          (not include_confidential and not wt.is_amount_confidential)
          or (
            include_confidential
            and (not wt.is_amount_confidential or v_can_view_amount)
          )
        )
    ),
    period_totals as (
      select
        date_trunc('month', wt.taken_at)::date as period_date,
        coalesce(sum(case when wt.amount > 0 then wt.amount else 0 end), 0)::numeric as total_income,
        abs(coalesce(sum(case when wt.amount < 0 then wt.amount else 0 end), 0))::numeric as total_expense
      from public.wallet_transactions wt
      join private.workspace_wallets ww
        on ww.id = wt.wallet_id
      where ww.ws_id = _ws_id
        and wt.taken_at >= v_start_at
        and wt.taken_at < v_end_at
        and (
          (not include_confidential and not wt.is_amount_confidential)
          or (
            include_confidential
            and (not wt.is_amount_confidential or v_can_view_amount)
          )
        )
        and not exists (
          select 1
          from public.workspace_wallet_transfers wwt
          where wwt.from_transaction_id = wt.id
        )
        and not exists (
          select 1
          from public.workspace_wallet_transfers wwt
          where wwt.to_transaction_id = wt.id
        )
      group by date_trunc('month', wt.taken_at)::date
    ),
    series as (
      select
        ps.period_date,
        coalesce(pt.total_income, 0)::numeric as total_income,
        coalesce(pt.total_expense, 0)::numeric as total_expense
      from period_series ps
      left join period_totals pt
        on pt.period_date = ps.period_date
      order by ps.period_date
    ),
    summary as (
      select
        coalesce(sum(total_income), 0)::numeric as total_income,
        coalesce(sum(total_expense), 0)::numeric as total_expense,
        coalesce(sum(total_income - total_expense), 0)::numeric as net_total,
        coalesce(avg(total_income), 0)::numeric as average_income,
        coalesce(avg(total_expense), 0)::numeric as average_expense
      from series
    )
    select jsonb_build_object(
      'opening_balance', (select amount from opening_balance),
      'closing_balance', (select amount from closing_balance),
      'total_income', (select total_income from summary),
      'total_expense', (select total_expense from summary),
      'net_total', (select net_total from summary),
      'average_income', (select average_income from summary),
      'average_expense', (select average_expense from summary),
      'data', coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'period', s.period_date,
              'total_income', s.total_income,
              'total_expense', s.total_expense
            )
            order by s.period_date
          )
          from series s
        ),
        '[]'::jsonb
      )
    )
  );
end;
$$;

-- CREATE OR REPLACE keeps existing grants; restate the private boundary.
revoke all on function private.get_income_expense_chart_summary(
  uuid,
  uuid,
  timestamp with time zone,
  timestamp with time zone,
  boolean,
  text
) from public, anon, authenticated;
grant execute on function private.get_income_expense_chart_summary(
  uuid,
  uuid,
  timestamp with time zone,
  timestamp with time zone,
  boolean,
  text
) to service_role;
