-- Monthly and yearly budgets restart with every calendar month or year, so
-- their spending depends on the day it is read. finance_budgets.spent is
-- refreshed only when a transaction or the budget changes and covers the whole
-- range since start_date, so readers go through these functions.
-- Budgets are entered, shown and added up in one currency, so spending from a
-- wallet in another currency is converted into the report currency, for a
-- budget of a single wallet too. An amount without a rate is left out.
-- Requires 20261223011900_finance_report_currency.sql.
-- Rollback, after that of 20261223020500_finance_budget_currency.sql: restore
-- public.get_budget_status from 20251005000001, then drop
-- private.get_finance_budget_periods, and only then the functions of
-- 20261223011900, which it calls. No row changes here, and the application works
-- with either version.
set local lock_timeout = '5s';

create or replace function private.get_finance_budget_periods(
  _ws_id uuid,
  _now timestamptz default now()
) returns table (
  budget_id uuid,
  period_start date,
  period_end date,
  spent numeric
)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  with zone as (
    select private.finance_workspace_zone(_ws_id) as name
  ), wallets as materialized (
    select * from private.finance_report_wallets(_ws_id)
  ), rates as materialized (
    select * from private.finance_day_rates(_ws_id)
  ), budgets as (
    select fb.*, zone.name as zone_name,
      -- Outside its own dates a budget shows its first or its last period.
      least(
        greatest((_now at time zone zone.name)::date, fb.start_date),
        fb.end_date
      ) as day
    from public.finance_budgets fb
    cross join zone
    where fb.ws_id = _ws_id and fb.is_active
  ), windows as (
    select b.id, b.zone_name, b.category_id, b.wallet_id,
      greatest(b.start_date, case b.period
        when 'monthly' then date_trunc('month', b.day::timestamp)::date
        when 'yearly' then date_trunc('year', b.day::timestamp)::date
      end) as first_day,
      least(b.end_date, case b.period
        when 'monthly' then (date_trunc('month', b.day::timestamp) + interval '1 month - 1 day')::date
        when 'yearly' then (date_trunc('year', b.day::timestamp) + interval '1 year - 1 day')::date
      end) as last_day
    from budgets b
  )
  select w.id, w.first_day, w.last_day, coalesce(s.total, 0)
  from windows w
  left join lateral (
    select sum(-t.amount::numeric * case
        when ww.foreign_currency is null then 1 else rates.rate
      end) as total
    from public.wallet_transactions t
    join wallets ww on ww.wallet_id = t.wallet_id
    left join rates
      on rates.currency = ww.foreign_currency
      and rates.day = least(
        greatest((t.taken_at at time zone ww.zone_name)::date, ww.first_rate_day),
        ww.last_rate_day
      )
    where t.amount < 0
      and t.taken_at >= w.first_day::timestamp at time zone w.zone_name
      and (w.last_day is null
        or t.taken_at < (w.last_day + 1)::timestamp at time zone w.zone_name)
      and (w.category_id is null or t.category_id = w.category_id)
      and (w.wallet_id is null or t.wallet_id = w.wallet_id)
      -- Moving money between wallets spends nothing.
      and not exists (
        select 1 from public.workspace_wallet_transfers l
        where l.from_transaction_id = t.id
      )
      and not exists (
        select 1 from public.workspace_wallet_transfers l
        where l.to_transaction_id = t.id
      )
  ) s on true;
$$;

revoke all on function private.get_finance_budget_periods(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function private.get_finance_budget_periods(uuid, timestamptz)
  to service_role;

create or replace function public.get_budget_status(_ws_id uuid)
returns table (
  budget_id uuid,
  budget_name text,
  amount numeric,
  spent numeric,
  remaining numeric,
  percentage_used numeric,
  is_over_budget boolean,
  is_near_threshold boolean
)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select fb.id, fb.name, fb.amount, p.spent, fb.amount - p.spent,
    case when fb.amount > 0 then round(p.spent / fb.amount * 100, 2) else 0 end,
    p.spent > fb.amount,
    fb.amount > 0 and p.spent / nullif(fb.amount, 0) * 100 >= fb.alert_threshold
  from public.finance_budgets fb
  join private.get_finance_budget_periods(_ws_id) p on p.budget_id = fb.id
  where fb.ws_id = _ws_id and fb.is_active
  order by fb.created_at desc;
$$;

-- The table is closed to member roles, so only the Finance API can use this.
revoke all on function public.get_budget_status(uuid)
  from public, anon, authenticated;
grant execute on function public.get_budget_status(uuid) to service_role;

comment on column public.finance_budgets.spent is
  'Cached spending since start_date. Read current-period spending through get_budget_status.';
