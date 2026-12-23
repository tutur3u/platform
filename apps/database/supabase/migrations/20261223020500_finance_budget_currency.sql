-- A budget limit keeps the currency it was entered in. The report currency
-- can change with the next transaction, and a limit without its own currency
-- would then be read in another one and stop warning.
--
-- Until now a limit was compared with the plain wallet amounts. An existing budget
-- therefore takes the currency of its wallet, or the one that all wallets of the
-- workspace share. Only where several currencies were added up, or no wallet names
-- one, does it take the report currency. Spending is converted into the currency
-- of each budget at the rate of its own day, by the rules of
-- 20261223011900_finance_report_currency.sql. An amount without a rate cannot be
-- added, so the budget is then marked as incomplete.
-- Requires 20261223012000_finance_budget_current_period.sql.
--
-- An application that does not send a currency keeps working: a new budget takes
-- the workspace currency, which those applications show next to the limit, or the
-- report currency when the workspace sets none. Safe to apply again: a stored
-- currency stays.
-- Rollback: apps/database/rollbacks/20261223020500_finance_budget_currency.rollback.sql
set local lock_timeout = '5s';

alter table public.finance_budgets add column if not exists currency text;

-- tuturuuu: reviewed(dynamic-sql-review): fills finance_budgets.currency, no dynamic statement
do $$
declare
  filled bigint;
  by_wallet bigint;
  unnamed bigint;
begin
  -- A budget whose used wallets, or else all its wallets, share a currency gets
  -- that one. The others get the report currency, which is USD when nothing names
  -- one. The notice counts each kind, so that somebody can check them. Budgets with
  -- the same wallet are looked up once.
  select coalesce(sum(budget.budgets), 0),
    coalesce(sum(budget.budgets) filter (where covered.used = 1 or covered.named = 1), 0),
    coalesce(sum(budget.budgets) filter (
      where covered.used = 0 and covered.named <> 1 and not exists (
        select 1 from public.workspace_configs config
        where config.ws_id = budget.ws_id
          and config.id = 'DEFAULT_CURRENCY'
          and upper(btrim(config.value)) ~ '^[A-Z]{3}$'
      )
    ), 0)
  into filled, by_wallet, unnamed
  from (
    select ws_id, wallet_id, count(*) as budgets
    from public.finance_budgets
    where currency is null
    group by ws_id, wallet_id
  ) budget
  cross join lateral (
    select count(distinct upper(wallet.currency)) as named,
      count(distinct upper(wallet.currency)) filter (
        where exists (
          select 1 from public.wallet_transactions txn
          where txn.wallet_id = wallet.id
        )
      ) as used
    from private.workspace_wallets wallet
    where wallet.ws_id = budget.ws_id
      and (budget.wallet_id is null or wallet.id = budget.wallet_id)
  ) covered;

  -- With one wallet given, the report currency is the currency of that wallet.
  -- Materialized, so that it is worked out once per wallet and not per budget.
  with report as materialized (
    select missing.ws_id, missing.wallet_id,
      private.finance_report_currency(
        missing.ws_id,
        case when missing.wallet_id is not null then array[missing.wallet_id] end
      ) as currency
    from (
      select distinct ws_id, wallet_id
      from public.finance_budgets where currency is null
    ) missing
  )
  update public.finance_budgets budget
  set currency = report.currency
  from report
  where report.ws_id = budget.ws_id
    and report.wallet_id is not distinct from budget.wallet_id
    and budget.currency is null;

  raise notice 'finance_budgets.currency: % wallet currency, % report currency, % USD because nothing names one',
    by_wallet, filled - by_wallet - unnamed, unnamed;
end;
$$;

alter table public.finance_budgets
  alter column currency set not null,
  drop constraint if exists finance_budgets_currency_check,
  add constraint finance_budgets_currency_check
    check (currency <> '' and currency = upper(currency)),
  drop constraint if exists currency_strict_length_check,
  add constraint currency_strict_length_check check (char_length(currency) <= 10),
  drop constraint if exists currency_strict_bytes_check,
  add constraint currency_strict_bytes_check check (octet_length(currency) <= 40);

comment on column public.finance_budgets.currency is
  'Currency of amount, and of the spending that private.get_finance_budget_periods compares with it. Set once, when the budget is created.';

-- The workspace currency is what an application without this column shows next to
-- the limit. Without one, the limit is in the currency of the Finance totals.
create or replace function private.set_finance_budget_currency()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  new.currency := coalesce(
    (
      select upper(btrim(config.value))
      from public.workspace_configs config
      where config.ws_id = new.ws_id
        and config.id = 'DEFAULT_CURRENCY'
        and upper(btrim(config.value)) ~ '^[A-Z]{3}$'
    ),
    private.finance_report_currency(new.ws_id)
  );
  return new;
end;
$$;

revoke all on function private.set_finance_budget_currency()
  from public, anon, authenticated;
-- tuturuuu: no-grant (trigger)

drop trigger if exists set_finance_budget_currency on public.finance_budgets;
create trigger set_finance_budget_currency
  before insert on public.finance_budgets
  for each row
  when (new.currency is null)
  execute function private.set_finance_budget_currency();

-- Both functions get new columns at the end, which needs a new function.
drop function if exists public.get_budget_status(uuid);
drop function if exists private.get_finance_budget_periods(uuid, timestamptz);

create function private.get_finance_budget_periods(
  _ws_id uuid,
  _now timestamptz default now()
) returns table (
  budget_id uuid,
  period_start date,
  period_end date,
  spent numeric,
  is_incomplete boolean
)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  with zone as (
    select private.finance_workspace_zone(_ws_id) as name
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
  ), windows as materialized (
    select b.id, b.zone_name, b.category_id, b.wallet_id, b.currency,
      greatest(b.start_date, case b.period
        when 'monthly' then date_trunc('month', b.day::timestamp)::date
        when 'yearly' then date_trunc('year', b.day::timestamp)::date
      end) as first_day,
      least(b.end_date, case b.period
        when 'monthly' then (date_trunc('month', b.day::timestamp) + interval '1 month - 1 day')::date
        when 'yearly' then (date_trunc('year', b.day::timestamp) + interval '1 year - 1 day')::date
      end) as last_day
    from budgets b
  ), spending as materialized (
    select w.id as budget_id, w.currency as budget_currency,
      coalesce(upper(ww.currency), w.currency) as currency,
      (t.taken_at at time zone w.zone_name)::date as day,
      sum(-t.amount::numeric) as total
    from windows w
    join private.workspace_wallets ww
      on ww.ws_id = _ws_id
      and (w.wallet_id is null or ww.id = w.wallet_id)
    join public.wallet_transactions t on t.wallet_id = ww.id
    where t.amount < 0
      and t.taken_at >= w.first_day::timestamp at time zone w.zone_name
      and (w.last_day is null
        or t.taken_at < (w.last_day + 1)::timestamp at time zone w.zone_name)
      and (w.category_id is null or t.category_id = w.category_id)
      -- Moving money between wallets spends nothing.
      and not exists (
        select 1 from public.workspace_wallet_transfers l
        where l.from_transaction_id = t.id
      )
      and not exists (
        select 1 from public.workspace_wallet_transfers l
        where l.to_transaction_id = t.id
      )
    group by 1, 2, 3, 4
  ), needed as (
    select s.currency, s.day from spending s
    where s.currency <> s.budget_currency
    union
    select s.budget_currency, s.day from spending s
    where s.currency <> s.budget_currency
  ), rates as materialized (
    -- Units per USD, once per currency and day: the rate of that day, else the
    -- last one before it, else the first one stored.
    select needed.currency, needed.day,
      case when needed.currency = 'USD' then 1 else coalesce(
        (
          select known.rate from public.currency_exchange_rates known
          where known.base_currency = 'USD'
            and known.target_currency = needed.currency
            and known.rate > 0
            and known.date <= needed.day
          order by known.date desc
          limit 1
        ),
        (
          select known.rate from public.currency_exchange_rates known
          where known.base_currency = 'USD'
            and known.target_currency = needed.currency
            and known.rate > 0
          order by known.date
          limit 1
        )
      ) end as per_usd
    from needed
  )
  select w.id, w.first_day, w.last_day, coalesce(s.total, 0),
    coalesce(s.is_incomplete, false)
  from windows w
  left join (
    select spending.budget_id,
      sum(spending.total * case
        when spending.currency = spending.budget_currency then 1
        else target.per_usd / source.per_usd
      end) as total,
      bool_or(
        spending.currency <> spending.budget_currency
        and (source.per_usd is null or target.per_usd is null)
      ) as is_incomplete
    from spending
    left join rates source
      on source.currency = spending.currency and source.day = spending.day
    left join rates target
      on target.currency = spending.budget_currency
      and target.day = spending.day
    group by spending.budget_id
  ) s on s.budget_id = w.id;
$$;

revoke all on function private.get_finance_budget_periods(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function private.get_finance_budget_periods(uuid, timestamptz)
  to service_role;

create function public.get_budget_status(_ws_id uuid)
returns table (
  budget_id uuid,
  budget_name text,
  amount numeric,
  spent numeric,
  remaining numeric,
  percentage_used numeric,
  is_over_budget boolean,
  is_near_threshold boolean,
  currency text,
  is_incomplete boolean
)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select fb.id, fb.name, fb.amount, p.spent, fb.amount - p.spent,
    case when fb.amount > 0 then round(p.spent / fb.amount * 100, 2) else 0 end,
    p.spent > fb.amount,
    fb.amount > 0 and p.spent / nullif(fb.amount, 0) * 100 >= fb.alert_threshold,
    fb.currency, p.is_incomplete
  from public.finance_budgets fb
  join private.get_finance_budget_periods(_ws_id) p on p.budget_id = fb.id
  where fb.ws_id = _ws_id and fb.is_active
  order by fb.created_at desc;
$$;

-- The table is closed to member roles, so only the Finance API can use this.
revoke all on function public.get_budget_status(uuid)
  from public, anon, authenticated;
grant execute on function public.get_budget_status(uuid) to service_role;

comment on function public.get_budget_status(uuid) is
  'Every active budget in its current period, in its own currency. is_incomplete means that some spending has no exchange rate and is not in spent.';

notify pgrst, 'reload schema';
