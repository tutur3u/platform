-- Reverses 20261223012200_finance_totals_skip_transfers_and_convert.sql.
--
-- Statistics and periods again count transfers and add currencies without
-- converting. Who sees which row stays as in
-- 20261223001700_finance_transaction_reads_use_visibility_rule.sql, whose two
-- functions are restored here unchanged. Then private.visible_finance_flows goes.
--
-- Order: the rollback of 20261223020100, then this file. To go further back, drop
-- private.get_wallet_transactions_after (20261223020200) next, because it reads
-- the visibility rule, and then run those of 20261223001700, 20261223001600 and
-- 20261223001500. It stops while another function still reads
-- private.visible_finance_flows. Safe to run again until the rollback of
-- 20261223001700 has run; after that it would bring the newer functions back.
--
-- With several currencies the totals are then wrong and look right: the raw
-- amounts are added, but private.finance_report_currency still names one
-- currency for the sum. Roll the application back as well.
-- No table, row or policy changes.
begin;
set local lock_timeout = '5s';

-- tuturuuu: reviewed(dynamic-sql-review): FIN-TOTALS-01 read-only check, no dynamic statement
do $$
declare
  v_reader text;
begin
  select p.oid::regprocedure::text
  into v_reader
  from pg_catalog.pg_proc p
  where p.prosrc ~ 'private\.visible_finance_flows\M'
    and p.proname not in ('get_transaction_stats', 'get_transactions_by_period')
  limit 1;

  if v_reader is not null then
    raise exception 'Roll back 20261223020100 first: % still reads private.visible_finance_flows', v_reader;
  end if;
end;
$$;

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
    coalesce(sum(txn.amount) filter (where typed.matches and txn.amount > 0), 0),
    coalesce(sum(txn.amount) filter (where typed.matches and txn.amount < 0), 0),
    coalesce(sum(txn.amount) filter (where typed.matches), 0),
    coalesce(bool_or(txn.amount_hidden), false)
  from private.visible_finance_transactions(p_ws_id, p_user_id) txn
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
-- tuturuuu: reviewed(function-grant): public.get_transaction_stats(uuid,uuid,uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone) review=FIN-TXN-VISIBILITY-01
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
    from private.visible_finance_transactions(p_ws_id, p_user_id) txn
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
      coalesce(sum(txn.amount) filter (where txn.matches_type and txn.amount > 0), 0) as income,
      coalesce(sum(txn.amount) filter (where txn.matches_type and txn.amount < 0), 0) as expense,
      coalesce(sum(txn.amount) filter (where txn.matches_type), 0) as net,
      bool_or(txn.amount_hidden) as has_redacted,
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
-- tuturuuu: reviewed(function-grant): public.get_transactions_by_period(uuid,text,uuid,uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,timestamp with time zone,integer,text) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_transactions_by_period(uuid,text,uuid,uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,timestamp with time zone,integer,text) to authenticated, service_role;

drop function if exists private.visible_finance_flows(uuid, uuid, boolean, uuid[]);

notify pgrst, 'reload schema';
commit;
