-- The income and expense summary grouped transactions by UTC day, so in Vietnam
-- everything before 07:00 fell on the previous day, month or year. This version
-- takes calendar dates and groups by the workspace's own day. It has a new name
-- so a running application keeps calling the earlier one until it is replaced.
-- Rollback: drop this function; the application falls back to the earlier one.
set local lock_timeout = '5s';

create or replace function private.get_income_expense_chart_summary_v2(
  _ws_id uuid,
  _actor_id uuid,
  _start_date date default null,
  _end_date date default null,
  include_confidential boolean default true,
  _interval text default 'daily',
  -- Used only when the workspace follows each viewer's own time zone.
  _timezone text default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  zone_name text;
  unit text;
  step interval;
  first_period date;
  last_period date;
  starts_at timestamptz;
  ends_at timestamptz;
  can_amount boolean;
begin
  unit := case _interval when 'daily' then 'day' when 'monthly' then 'month' end;
  if unit is null then
    raise exception 'Invalid chart interval: %', _interval using errcode = '22023';
  end if;
  if _actor_id is null or _ws_id is null or not coalesce(
    public.has_workspace_permission(_ws_id, _actor_id, 'view_finance_stats'), false
  ) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  can_amount := include_confidential is true and public.has_workspace_permission(
    _ws_id, _actor_id, 'view_confidential_amount'
  );

  select coalesce(own.name, viewer.name, 'UTC') into strict zone_name
    from public.workspaces w
    left join pg_catalog.pg_timezone_names own on own.name = nullif(btrim(w.timezone), 'auto')
    left join pg_catalog.pg_timezone_names viewer on viewer.name = _timezone
    where w.id = _ws_id;

  step := ('1 ' || unit)::interval;
  last_period := date_trunc(
    unit, coalesce(_end_date, (now() at time zone zone_name)::date)::timestamp
  )::date;
  first_period := coalesce(
    date_trunc(unit, _start_date::timestamp),
    last_period::timestamp - step * (case unit when 'day' then 13 else 11 end)
  )::date;
  starts_at := first_period::timestamp at time zone zone_name;
  ends_at := (last_period + step) at time zone zone_name;

  return (
    with visible as (
      select t.id, t.taken_at, t.amount::numeric as amount
      from public.wallet_transactions t
      join private.workspace_wallets w on w.id = t.wallet_id and w.ws_id = _ws_id
      where t.taken_at < ends_at
        and (not t.is_amount_confidential or can_amount)
    ), totals as (
      select date_trunc(unit, t.taken_at at time zone zone_name)::date as period,
        sum(greatest(t.amount, 0)) as income,
        sum(greatest(-t.amount, 0)) as expense
      from visible t
      where t.taken_at >= starts_at
        -- Moving money between wallets is neither income nor spending.
        and not exists (
          select 1 from public.workspace_wallet_transfers l
          where l.from_transaction_id = t.id
        )
        and not exists (
          select 1 from public.workspace_wallet_transfers l
          where l.to_transaction_id = t.id
        )
      group by 1
    ), series as (
      select p.period::date as period,
        coalesce(t.income, 0) as total_income,
        coalesce(t.expense, 0) as total_expense
      from generate_series(first_period::timestamp, last_period::timestamp, step) as p(period)
      left join totals t on t.period = p.period::date
    )
    select jsonb_build_object(
      -- Balances keep transfers: they do move money in and out of a wallet.
      'opening_balance', (select coalesce(sum(amount), 0) from visible where taken_at < starts_at),
      'closing_balance', (select coalesce(sum(amount), 0) from visible),
      'total_income', coalesce(sum(total_income), 0),
      'total_expense', coalesce(sum(total_expense), 0),
      'net_total', coalesce(sum(total_income - total_expense), 0),
      'average_income', coalesce(avg(total_income), 0),
      'average_expense', coalesce(avg(total_expense), 0),
      'data', coalesce(jsonb_agg(to_jsonb(s) order by period), '[]'::jsonb)
    ) from series s
  );
end;
$$;

revoke all on function private.get_income_expense_chart_summary_v2(
  uuid, uuid, date, date, boolean, text, text
) from public, anon, authenticated;
grant execute on function private.get_income_expense_chart_summary_v2(
  uuid, uuid, date, date, boolean, text, text
) to service_role;
