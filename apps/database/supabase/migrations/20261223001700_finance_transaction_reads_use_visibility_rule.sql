-- Transaction statistics, the transaction list and its periods read through
-- private.visible_finance_transactions. All three count the same rows, and a
-- type, search or category filter never matches a value the member may not see.
-- has_redacted_amounts stays true under a type filter when a row with a hidden
-- amount matches the other filters: its type is not known to the member.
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

-- ---------------------------------------------------------------------------
-- Transaction statistics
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

-- ---------------------------------------------------------------------------
-- Transaction list and periods
-- ---------------------------------------------------------------------------

-- Sorting by amount puts hidden amounts last: a place between two visible
-- amounts would tell roughly how large the hidden one is.
create or replace function public.get_wallet_transactions_with_permissions(p_ws_id uuid, p_user_id uuid default auth.uid(), p_transaction_ids uuid[] default null::uuid[], p_wallet_ids uuid[] default null::uuid[], p_category_ids uuid[] default null::uuid[], p_creator_ids uuid[] default null::uuid[], p_tag_ids uuid[] default null::uuid[], p_transaction_type text default null::text, p_search_query text default null::text, p_start_date timestamp with time zone default null::timestamp with time zone, p_end_date timestamp with time zone default null::timestamp with time zone, p_order_by text default 'taken_at'::text, p_order_direction text default 'DESC'::text, p_limit integer default null::integer, p_offset integer default 0, p_cursor_taken_at timestamp with time zone default null::timestamp with time zone, p_cursor_created_at timestamp with time zone default null::timestamp with time zone, p_include_count boolean default false, p_created_at_until timestamp with time zone default null::timestamp with time zone)
returns table(id uuid, amount numeric, category_id uuid, category_name text, category_icon text, category_color text, created_at timestamp with time zone, creator_id uuid, platform_creator_id uuid, description text, invoice_id uuid, report_opt_in boolean, taken_at timestamp with time zone, wallet_id uuid, wallet_name text, creator_full_name text, creator_email text, creator_avatar_url text, is_amount_confidential boolean, is_description_confidential boolean, is_category_confidential boolean, total_count bigint)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ascending boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and (auth.uid() is null or p_user_id is distinct from auth.uid()) then
    raise exception 'Permission denied' using errcode = '42501';
  end if;

  if p_transaction_type not in ('income', 'expense') then
    p_transaction_type := null;
  end if;
  if p_order_by is null or p_order_by not in ('taken_at', 'created_at', 'amount') then
    p_order_by := 'taken_at';
  end if;
  if p_order_direction not in ('ASC', 'DESC') then
    p_order_direction := 'DESC';
  end if;
  -- A NULL direction sorts ascending, so only 'DESC' descends.
  v_ascending := p_order_direction is distinct from 'DESC';

  return query
  with filtered as not materialized (
    select txn.*
    from private.visible_finance_transactions(p_ws_id, p_user_id) txn
    where (p_transaction_ids is null or txn.id = any(p_transaction_ids))
      and (p_wallet_ids is null or txn.wallet_id = any(p_wallet_ids))
      and (p_category_ids is null or txn.category_id = any(p_category_ids))
      and (p_creator_ids is null
        or txn.creator_id = any(p_creator_ids)
        or txn.platform_creator_id = any(p_creator_ids))
      and (p_start_date is null or txn.taken_at >= p_start_date)
      and (p_end_date is null or txn.taken_at <= p_end_date)
      and (p_created_at_until is null or txn.created_at <= p_created_at_until)
      and (p_search_query is null
        or txn.description ilike '%' || p_search_query || '%')
      and (p_tag_ids is null or exists (
        select 1 from public.wallet_transaction_tags tagged
        where tagged.transaction_id = txn.id and tagged.tag_id = any(p_tag_ids)
      ))
      and (p_transaction_type is null
        or (p_transaction_type = 'income' and txn.amount > 0)
        or (p_transaction_type = 'expense' and txn.amount < 0))
      and (p_order_by <> 'taken_at'
        or p_cursor_taken_at is null
        or p_cursor_created_at is null
        or txn.taken_at < p_cursor_taken_at
        or (txn.taken_at = p_cursor_taken_at and txn.created_at < p_cursor_created_at))
  )
  select
    txn.id,
    txn.amount,
    txn.category_id,
    txn.category_name,
    txn.category_icon,
    txn.category_color,
    txn.created_at,
    txn.creator_id,
    txn.platform_creator_id,
    case when txn.description_hidden then '[CONFIDENTIAL]' else txn.description end,
    txn.invoice_id,
    txn.report_opt_in,
    txn.taken_at,
    txn.wallet_id,
    txn.wallet_name,
    coalesce(
      u.display_name,
      upd.full_name,
      upd.email,
      wu.full_name,
      wu.email,
      u_inv.display_name,
      upd_inv.full_name,
      upd_inv.email,
      wu_inv.full_name,
      wu_inv.email
    ),
    coalesce(
      upd.email,
      wu.email,
      upd_inv.email,
      wu_inv.email
    ),
    coalesce(
      u.avatar_url,
      wu.avatar_url,
      u_inv.avatar_url,
      wu_inv.avatar_url
    ),
    txn.is_amount_confidential,
    txn.is_description_confidential,
    txn.is_category_confidential,
    case when p_include_count then (select count(*) from filtered) end
  from filtered txn
  left join public.users u on txn.platform_creator_id = u.id
  left join public.user_private_details upd on txn.platform_creator_id = upd.user_id
  left join public.workspace_users wu on txn.creator_id = wu.id
  left join public.finance_invoices fi on txn.invoice_id = fi.id
  left join public.users u_inv on fi.platform_creator_id = u_inv.id
  left join public.user_private_details upd_inv on fi.platform_creator_id = upd_inv.user_id
  left join public.workspace_users wu_inv on fi.creator_id = wu_inv.id
  -- One direction is active per call; the other keys are constant NULLs.
  order by
    case when v_ascending and p_order_by = 'amount' then txn.amount end asc nulls last,
    case when not v_ascending and p_order_by = 'amount' then txn.amount end desc nulls last,
    case when v_ascending and p_order_by in ('taken_at', 'amount') then txn.taken_at end asc,
    case when not v_ascending and p_order_by in ('taken_at', 'amount') then txn.taken_at end desc,
    case when v_ascending and p_order_by in ('taken_at', 'created_at') then txn.created_at end asc,
    case when not v_ascending and p_order_by in ('taken_at', 'created_at') then txn.created_at end desc,
    case when v_ascending then txn.id end asc,
    case when not v_ascending then txn.id end desc
  limit p_limit
  offset p_offset;
end;
$$;

revoke all on function public.get_wallet_transactions_with_permissions(uuid,uuid,uuid[],uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,text,text,integer,integer,timestamp with time zone,timestamp with time zone,boolean,timestamp with time zone)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.get_wallet_transactions_with_permissions(uuid,uuid,uuid[],uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,text,text,integer,integer,timestamp with time zone,timestamp with time zone,boolean,timestamp with time zone) review=FIN-TXN-VISIBILITY-01
grant execute on function public.get_wallet_transactions_with_permissions(uuid,uuid,uuid[],uuid[],uuid[],uuid[],uuid[],text,text,timestamp with time zone,timestamp with time zone,text,text,integer,integer,timestamp with time zone,timestamp with time zone,boolean,timestamp with time zone) to authenticated, service_role;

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
