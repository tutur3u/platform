-- Income, spending and net totals leave out transfers between wallets, and
-- convert each wallet's currency before adding.
--
-- private.visible_finance_flows adds the amount that counts towards a total to
-- the rows of private.visible_finance_transactions. A total over wallets that
-- share one currency stays in that currency. A total over several currencies
-- converts each amount at the rate of its day, and is marked as estimated. An
-- amount without a rate is left out of the total and marks it as estimated.
-- The currency and the rates come from 20261223011900_finance_report_currency.sql.
--
-- Requires 20261223001500_finance_transaction_visibility_rule.sql. Signatures
-- and grants of the public functions are unchanged. Safe to apply again. No
-- row or policy changes. Rollback: the file with this name in
-- apps/database/rollbacks, after the one of 20261223020100.

set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- The rule
-- ---------------------------------------------------------------------------

-- Like the function it reads, this one has no SET clause so that it can be
-- planned as part of its caller. Every name is qualified.
create or replace function private.visible_finance_flows(
  _ws_id uuid,
  _actor_id uuid,
  _whole_workspace boolean default false,
  _wallet_ids uuid[] default null
)
returns table (
  id uuid,
  wallet_id uuid,
  wallet_name text,
  amount numeric,
  amount_hidden boolean,
  category_id uuid,
  category_hidden boolean,
  category_name text,
  category_icon text,
  category_color text,
  description text,
  description_hidden boolean,
  taken_at timestamp with time zone,
  created_at timestamp with time zone,
  creator_id uuid,
  platform_creator_id uuid,
  invoice_id uuid,
  report_opt_in boolean,
  is_amount_confidential boolean,
  is_category_confidential boolean,
  is_description_confidential boolean,
  is_transfer boolean,
  flow_amount numeric,
  flow_estimated boolean
)
language sql
stable
security invoker
as $$
  select
    txn.*,
    linked.is_transfer,
    case
      when linked.is_transfer then null
      when wallet.foreign_currency is null then txn.amount
      else txn.amount * rates.rate
    end,
    not linked.is_transfer
      and (txn.amount_hidden or wallet.foreign_currency is not null)
  from private.visible_finance_transactions(
    _ws_id, _actor_id, _whole_workspace
  ) txn
  left join private.finance_report_wallets(_ws_id, _wallet_ids) wallet
    on wallet.wallet_id = txn.wallet_id
  left join private.finance_day_rates(_ws_id, _wallet_ids) rates
    on rates.currency = wallet.foreign_currency
    and rates.day = least(
      greatest((txn.taken_at at time zone wallet.zone_name)::date, wallet.first_rate_day),
      wallet.last_rate_day
    )
  cross join lateral (
    select
      exists (
        select 1 from public.workspace_wallet_transfers link
        where link.from_transaction_id = txn.id
      )
      or exists (
        select 1 from public.workspace_wallet_transfers link
        where link.to_transaction_id = txn.id
      ) as is_transfer
  ) linked
  where _wallet_ids is null or txn.wallet_id = any(_wallet_ids)
$$;

revoke all on function private.visible_finance_flows(uuid, uuid, boolean, uuid[])
  from public, anon, authenticated;
grant execute on function private.visible_finance_flows(uuid, uuid, boolean, uuid[])
  to service_role;

comment on function private.visible_finance_flows(uuid, uuid, boolean, uuid[]) is
  'Visible finance transactions with flow_amount, the amount that counts as income or spending in the report currency. It is NULL for a transfer, a hidden amount or a currency without a rate.';

-- ---------------------------------------------------------------------------
-- Statistics and periods
-- ---------------------------------------------------------------------------

create or replace function public.get_transaction_stats(
  p_ws_id uuid,
  p_user_id uuid default auth.uid(),
  p_wallet_ids uuid[] default null,
  p_category_ids uuid[] default null,
  p_creator_ids uuid[] default null,
  p_tag_ids uuid[] default null,
  p_transaction_type text default null,
  p_search_query text default null,
  p_start_date timestamp with time zone default null,
  p_end_date timestamp with time zone default null
)
returns table (
  total_transactions bigint,
  total_income numeric,
  total_expense numeric,
  net_total numeric,
  has_redacted_amounts boolean
)
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and (auth.uid() is null or auth.uid() is distinct from p_user_id) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  if p_user_id is null or (
    public.has_workspace_permission(p_ws_id, p_user_id, 'view_transactions') or
    public.has_workspace_permission(p_ws_id, p_user_id, 'view_incomes') or
    public.has_workspace_permission(p_ws_id, p_user_id, 'view_expenses') or
    public.has_workspace_permission(p_ws_id, p_user_id, 'manage_finance')
  ) is not true then
    raise exception 'Permission denied' using errcode = '42501';
  end if;
  if p_transaction_type not in ('income', 'expense') then
    p_transaction_type := null;
  end if;

  return query
  select
    count(*) filter (where typed.matches),
    coalesce(sum(txn.flow_amount) filter (where typed.matches and txn.flow_amount > 0), 0),
    coalesce(sum(txn.flow_amount) filter (where typed.matches and txn.flow_amount < 0), 0),
    coalesce(sum(txn.flow_amount) filter (where typed.matches), 0),
    -- The type of a hidden amount is not known to the member, so it always
    -- counts here. A converted amount counts only when it is in the total.
    coalesce(bool_or(txn.flow_estimated and (txn.amount_hidden or typed.matches)), false)
  from private.visible_finance_flows(
    p_ws_id, p_user_id, false, p_wallet_ids
  ) txn
  cross join lateral (
    select p_transaction_type is null
      or (p_transaction_type = 'income' and txn.amount > 0)
      or (p_transaction_type = 'expense' and txn.amount < 0) as matches
  ) typed
  where (p_wallet_ids is null or txn.wallet_id = any(p_wallet_ids))
    and (p_category_ids is null or txn.category_id = any(p_category_ids))
    and (p_creator_ids is null
      or txn.creator_id = any(p_creator_ids)
      or txn.platform_creator_id = any(p_creator_ids))
    and (p_start_date is null or txn.taken_at >= p_start_date)
    and (p_end_date is null or txn.taken_at <= p_end_date)
    and (p_search_query is null
      or txn.description ilike '%' || p_search_query || '%')
    and (p_tag_ids is null or exists (
      select 1 from public.wallet_transaction_tags tagged
      where tagged.transaction_id = txn.id and tagged.tag_id = any(p_tag_ids)
    ));
end;
$$;

revoke all on function public.get_transaction_stats(uuid,uuid,uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_transaction_stats(uuid,uuid,uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone) review=FIN-TOTALS-01
grant execute on function public.get_transaction_stats(uuid,uuid,uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone) to authenticated, service_role;

create or replace function public.get_transactions_by_period(
  p_ws_id uuid,
  p_interval text default 'daily',
  p_user_id uuid default auth.uid(),
  p_wallet_ids uuid[] default null,
  p_category_ids uuid[] default null,
  p_creator_ids uuid[] default null,
  p_tag_ids uuid[] default null,
  p_transaction_type text default null,
  p_search_query text default null,
  p_start_date timestamp with time zone default null,
  p_end_date timestamp with time zone default null,
  p_cursor_period_start timestamp with time zone default null,
  p_limit integer default 10,
  p_timezone text default 'UTC'
)
returns table (
  period_start timestamp with time zone,
  period_end timestamp with time zone,
  total_income numeric,
  total_expense numeric,
  net_total numeric,
  transaction_count bigint,
  has_redacted_amounts boolean,
  transactions jsonb,
  has_more boolean
)
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_unit text;
  v_length interval;
  v_timezone text;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and (auth.uid() is null or p_user_id is distinct from auth.uid()) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;

  if p_transaction_type not in ('income', 'expense') then
    p_transaction_type := null;
  end if;

  begin
    perform now() at time zone p_timezone;
    v_timezone := p_timezone;
  exception when others then
    v_timezone := 'UTC';
  end;

  v_unit := case p_interval
    when 'weekly' then 'week'
    when 'monthly' then 'month'
    when 'yearly' then 'year'
    else 'day'
  end;
  v_length := case p_interval
    when 'weekly' then interval '1 week'
    when 'monthly' then interval '1 month'
    when 'yearly' then interval '1 year'
    else interval '1 day'
  end;

  return query
  with filtered as (
    select
      txn.*,
      date_trunc(v_unit, txn.taken_at at time zone v_timezone) as period_bucket,
      p_transaction_type is null
        or (p_transaction_type = 'income' and txn.amount > 0)
        or (p_transaction_type = 'expense' and txn.amount < 0) as matches_type
    from private.visible_finance_flows(
      p_ws_id, p_user_id, false, p_wallet_ids
    ) txn
    where (p_wallet_ids is null or txn.wallet_id = any(p_wallet_ids))
      and (p_category_ids is null or txn.category_id = any(p_category_ids))
      and (p_creator_ids is null
        or txn.creator_id = any(p_creator_ids)
        or txn.platform_creator_id = any(p_creator_ids))
      and (p_start_date is null or txn.taken_at >= p_start_date)
      and (p_end_date is null or txn.taken_at <= p_end_date)
      and (p_search_query is null
        or txn.description ilike '%' || p_search_query || '%')
      and (p_tag_ids is null or exists (
        select 1 from public.wallet_transaction_tags tagged
        where tagged.transaction_id = txn.id and tagged.tag_id = any(p_tag_ids)
      ))
  ),
  periods as (
    select
      txn.period_bucket,
      count(*) filter (where txn.matches_type) as tx_count,
      coalesce(sum(txn.flow_amount) filter (where txn.matches_type and txn.flow_amount > 0), 0) as income,
      coalesce(sum(txn.flow_amount) filter (where txn.matches_type and txn.flow_amount < 0), 0) as expense,
      coalesce(sum(txn.flow_amount) filter (where txn.matches_type), 0) as net,
      bool_or(txn.flow_estimated and (txn.amount_hidden or txn.matches_type)) as has_redacted,
      jsonb_agg(
        jsonb_build_object(
          'id', txn.id,
          'amount', txn.amount,
          'category_id', txn.category_id,
          'category', txn.category_name,
          'category_icon', txn.category_icon,
          'category_color', txn.category_color,
          'wallet_id', txn.wallet_id,
          'wallet', txn.wallet_name,
          'description', case when txn.description_hidden then '[CONFIDENTIAL]' else txn.description end,
          'taken_at', txn.taken_at,
          'created_at', txn.created_at,
          'creator_id', txn.creator_id,
          'platform_creator_id', txn.platform_creator_id,
          'invoice_id', txn.invoice_id,
          'report_opt_in', txn.report_opt_in,
          'is_amount_confidential', txn.is_amount_confidential,
          'is_description_confidential', txn.is_description_confidential,
          'is_category_confidential', txn.is_category_confidential
        ) order by txn.taken_at desc, txn.created_at desc
      ) filter (where txn.matches_type) as tx_array
    from filtered txn
    group by txn.period_bucket
    -- A period with only hidden amounts has no row of the chosen type to show.
    having bool_or(txn.matches_type)
  ),
  page as (
    select
      periods.*,
      row_number() over (order by periods.period_bucket desc) as rn
    from periods
    where p_cursor_period_start is null
      or (periods.period_bucket at time zone v_timezone) < p_cursor_period_start
    order by periods.period_bucket desc
    limit p_limit + 1
  )
  select
    page.period_bucket at time zone v_timezone,
    (page.period_bucket at time zone v_timezone) + v_length,
    page.income,
    page.expense,
    page.net,
    page.tx_count,
    page.has_redacted,
    page.tx_array,
    (select count(*) > p_limit from page)
  from page
  where page.rn <= p_limit
  order by page.period_bucket desc;
end;
$$;

revoke all on function public.get_transactions_by_period(uuid,text,uuid,uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,timestamp with time zone,integer,text)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_transactions_by_period(uuid,text,uuid,uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,timestamp with time zone,integer,text) review=FIN-TOTALS-01
grant execute on function public.get_transactions_by_period(uuid,text,uuid,uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,timestamp with time zone,integer,text) to authenticated, service_role;

notify pgrst, 'reload schema';
