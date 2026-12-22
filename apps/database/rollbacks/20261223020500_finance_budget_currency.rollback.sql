-- Reverses 20261223020500_finance_budget_currency.sql.
--
-- Budget limits are again read in the report currency of the workspace. The
-- stored currencies are removed with the column. Any that differ from the report
-- currency are lost, so save budget ids and currencies first:
--   select id, currency from public.finance_budgets;
-- If the migration is applied again later, put these currencies back with an
-- update by id. It works them out anew, and a budget from an application that sent
-- no currency can then get another one.
-- Order: this file first, then the rollback of 20261223012000, as described in its
-- header. The application works before and after. Safe to run again until
-- the rollback of 20261223012000 has run.
begin;
set local lock_timeout = '5s';

-- The earlier versions have fewer columns, which needs a new function.
drop function if exists public.get_budget_status(uuid);
drop function if exists private.get_finance_budget_periods(uuid, timestamptz);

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

drop trigger if exists set_finance_budget_currency on public.finance_budgets;
drop function if exists private.set_finance_budget_currency();
alter table public.finance_budgets
  drop constraint if exists finance_budgets_currency_check,
  drop column if exists currency;

notify pgrst, 'reload schema';
commit;
