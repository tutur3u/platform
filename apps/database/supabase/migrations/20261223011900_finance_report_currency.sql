-- The currency of a Finance total, and the rate that converts an amount into it.
-- Budgets, the analytics summary, statistics, breakdowns and lists all use the
-- functions below, so they agree.
--
-- A closed month must not change when rates move. Each amount is converted at
-- the rate of its own day in the workspace's time zone, or the last rate before
-- it. A day before the first stored rate uses the first one. Rates are worked
-- out once per day and currency, never per transaction.
--
-- Only new functions: no table, row or policy changes, and no locks on them.
-- Safe to apply again. Rollback: drop the five functions, after the later
-- migrations that call them have been rolled back.

-- The workspace's own time zone. When it follows each viewer or names a zone
-- that does not exist: the viewer's zone if the caller gives one, else UTC.
create or replace function private.finance_workspace_zone(
  _ws_id uuid,
  _viewer_zone text default null
)
returns text
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  candidate text;
begin
  foreach candidate in array array[
    (select nullif(btrim(timezone), 'auto') from public.workspaces where id = _ws_id),
    _viewer_zone
  ] loop
    -- Any other name with digits, such as UTC+7, would be read as an offset
    -- with its sign reversed.
    if candidate ~ '^([A-Za-z_]+([/-][A-Za-z_]+)*|Etc/GMT[+-]?1?[0-9]|EST5EDT|CST6CDT|MST7MDT|PST8PDT)$' then
      begin
        perform now() at time zone candidate;
        return candidate;
      exception when invalid_parameter_value then
        null;
      end;
    end if;
  end loop;
  return 'UTC';
end;
$$;

revoke all on function private.finance_workspace_zone(uuid, text)
  from public, anon, authenticated;
grant execute on function private.finance_workspace_zone(uuid, text) to service_role;

-- A wallet without transactions adds nothing to a total, so it does not decide
-- the currency. The branches run in order, and the count only when nothing
-- before it gave an answer.
create or replace function private.finance_report_currency(
  _ws_id uuid,
  _wallet_ids uuid[] default null
)
returns text
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  with wallets as (
    select wallet.id, upper(wallet.currency) as currency
    from private.workspace_wallets wallet
    where wallet.ws_id = _ws_id
      and wallet.currency is not null
      and (_wallet_ids is null or wallet.id = any(_wallet_ids))
  ),
  used as (
    select distinct wallets.currency
    from wallets
    where exists (
      select 1 from public.wallet_transactions txn
      where txn.wallet_id = wallets.id
    )
  )
  select coalesce(
    (select min(used.currency) from used having count(*) = 1),
    (
      select min(wallets.currency) from wallets
      having count(distinct wallets.currency) = 1
    ),
    (
      select upper(btrim(config.value))
      from public.workspace_configs config
      where config.ws_id = _ws_id
        and config.id = 'DEFAULT_CURRENCY'
        and upper(btrim(config.value)) ~ '^[A-Z]{3}$'
    ),
    (
      select wallets.currency
      from wallets
      join public.wallet_transactions txn on txn.wallet_id = wallets.id
      group by wallets.currency
      order by count(*) desc, wallets.currency
      limit 1
    ),
    'USD'
  )
$$;

revoke all on function private.finance_report_currency(uuid, uuid[])
  from public, anon, authenticated;
grant execute on function private.finance_report_currency(uuid, uuid[])
  to service_role;

comment on function private.finance_report_currency(uuid, uuid[]) is
  'The currency of a Finance total over these wallets, or over the whole workspace: the one shared by the wallets that have transactions, otherwise the workspace currency, otherwise the one with the most transactions.';

-- What a caller needs to look up the rate of a transaction. foreign_currency is
-- NULL for a wallet that already uses the report currency.
create or replace function private.finance_report_wallets(
  _ws_id uuid,
  _wallet_ids uuid[] default null
)
returns table (
  wallet_id uuid,
  report_currency text,
  foreign_currency text,
  zone_name text,
  first_rate_day date,
  last_rate_day date
)
language sql
stable
security invoker
rows 20
set search_path = pg_catalog, pg_temp
as $$
  with report as materialized (
    select private.finance_report_currency(_ws_id, _wallet_ids) as currency,
      private.finance_workspace_zone(_ws_id) as zone_name,
      (select min(date) from public.currency_exchange_rates) as first_day,
      (select max(date) from public.currency_exchange_rates) as last_day
  )
  select wallet.id, report.currency,
    nullif(upper(wallet.currency), report.currency),
    report.zone_name, report.first_day, report.last_day
  from private.workspace_wallets wallet
  cross join report
  where wallet.ws_id = _ws_id
    and (_wallet_ids is null or wallet.id = any(_wallet_ids))
$$;

revoke all on function private.finance_report_wallets(uuid, uuid[])
  from public, anon, authenticated;
grant execute on function private.finance_report_wallets(uuid, uuid[])
  to service_role;

-- One row per foreign currency and day, from the first to the last stored day.
-- Stored rates are units per USD. Each side keeps its last rate when a day has
-- none, which happens when the daily job failed. A currency without any rate
-- has no rows, so its amounts have no rate.
create or replace function private.finance_day_rates(
  _ws_id uuid,
  _wallet_ids uuid[] default null
)
returns table (currency text, day date, rate numeric)
language sql
stable
security invoker
rows 400
set search_path = pg_catalog, pg_temp
as $$
  with wallets as materialized (
    select * from private.finance_report_wallets(_ws_id, _wallet_ids)
  ),
  needed as (
    select wallets.foreign_currency as currency from wallets
    where wallets.foreign_currency is not null
    union
    select wallets.report_currency from wallets
    where wallets.foreign_currency is not null
  ),
  days as (
    select needed.currency, series.day::date as day
    from needed
    cross join (
      select min(wallets.first_rate_day) as first_day, max(wallets.last_rate_day) as last_day
      from wallets
    ) span
    cross join lateral generate_series(
      span.first_day::timestamp, span.last_day::timestamp, interval '1 day'
    ) as series(day)
  ),
  stored as (
    select days.currency, days.day,
      case when days.currency = 'USD' then 1 else known.rate end as rate
    from days
    left join public.currency_exchange_rates known
      on known.base_currency = 'USD'
      and known.target_currency = days.currency
      and known.date = days.day
      and known.rate > 0
  ),
  grouped as (
    select stored.*,
      count(stored.rate) over (
        partition by stored.currency order by stored.day
      ) as filled
    from stored
  ),
  legs as materialized (
    select grouped.currency, grouped.day,
      -- Days before the first rate have nothing to carry forward.
      coalesce(
        max(grouped.rate) over (partition by grouped.currency, grouped.filled),
        first_known.rate
      ) as rate
    from grouped
    left join (
      select distinct on (stored.currency) stored.currency, stored.rate
      from stored
      where stored.rate is not null
      order by stored.currency, stored.day
    ) first_known on first_known.currency = grouped.currency
  )
  select source.currency, source.day, target.rate / source.rate
  from legs source
  join legs target on target.day = source.day
  where source.rate is not null
    and target.rate is not null
    and source.currency <> target.currency
    and target.currency = (select min(wallets.report_currency) from wallets)
$$;

revoke all on function private.finance_day_rates(uuid, uuid[])
  from public, anon, authenticated;
grant execute on function private.finance_day_rates(uuid, uuid[])
  to service_role;

comment on function private.finance_day_rates(uuid, uuid[]) is
  'Rates into the report currency, one row per day. Join on the day of the transaction in the workspace time zone, kept between first_rate_day and last_rate_day of private.finance_report_wallets.';

-- For the rows of a list: the rate of every listed transaction in these
-- wallets. It is 1 for a wallet in the report currency and NULL when no rate is
-- stored. It says nothing about the amount, so the caller decides which amounts
-- the member may see.
create or replace function private.finance_transaction_rates(
  _ws_id uuid,
  _transaction_ids uuid[],
  _wallet_ids uuid[] default null
)
returns table (transaction_id uuid, report_currency text, rate numeric)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select txn.id, wallet.report_currency,
    case when wallet.foreign_currency is null then 1 else rates.rate end
  from private.finance_report_wallets(_ws_id, _wallet_ids) wallet
  join public.wallet_transactions txn
    on txn.wallet_id = wallet.wallet_id
    and txn.id = any(_transaction_ids)
  left join private.finance_day_rates(_ws_id, _wallet_ids) rates
    on rates.currency = wallet.foreign_currency
    and rates.day = least(
      greatest((txn.taken_at at time zone wallet.zone_name)::date, wallet.first_rate_day),
      wallet.last_rate_day
    )
$$;

revoke all on function private.finance_transaction_rates(uuid, uuid[], uuid[])
  from public, anon, authenticated;
grant execute on function private.finance_transaction_rates(uuid, uuid[], uuid[])
  to service_role;

notify pgrst, 'reload schema';
