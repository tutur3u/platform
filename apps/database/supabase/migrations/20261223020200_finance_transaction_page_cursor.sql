-- One page of the transaction list after a given row, newest first.
--
-- An import gives many rows the same taken_at and created_at. The cursor of
-- public.get_wallet_transactions_with_permissions holds only those two times,
-- so it steps over the rest of such a group. This cursor also holds the id,
-- the last sort key of the list, so every row has one place.
--
-- It picks the page's ids from private.visible_finance_transactions with the
-- list's filters, and the list function returns their columns.
--
-- Requires 20261223001700_finance_transaction_reads_use_visibility_rule.sql.
-- Safe to apply again. No table, row, policy or existing function changes.
-- Rollback: drop this function; the application falls back to the list.

set local lock_timeout = '5s';

create or replace function private.get_wallet_transactions_after(
  p_ws_id uuid,
  p_user_id uuid,
  p_cursor_taken_at timestamp with time zone,
  p_cursor_created_at timestamp with time zone,
  p_cursor_id uuid,
  p_limit integer,
  p_wallet_ids uuid[] default null,
  p_category_ids uuid[] default null,
  p_creator_ids uuid[] default null,
  p_tag_ids uuid[] default null,
  p_transaction_type text default null,
  p_search_query text default null,
  p_start_date timestamp with time zone default null,
  p_end_date timestamp with time zone default null
)
returns table(id uuid, amount numeric, category_id uuid, category_name text, category_icon text, category_color text, created_at timestamp with time zone, creator_id uuid, platform_creator_id uuid, description text, invoice_id uuid, report_opt_in boolean, taken_at timestamp with time zone, wallet_id uuid, wallet_name text, creator_full_name text, creator_email text, creator_avatar_url text, is_amount_confidential boolean, is_description_confidential boolean, is_category_confidential boolean, total_count bigint)
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_page uuid[];
begin
  if p_user_id is null
    or p_cursor_taken_at is null
    or p_cursor_created_at is null
    or p_cursor_id is null then
    raise exception 'A member and a complete cursor are required'
      using errcode = '22023';
  end if;
  if p_transaction_type not in ('income', 'expense') then
    p_transaction_type := null;
  end if;

  select array_agg(page.id)
  into v_page
  from (
    select txn.id
    from private.visible_finance_transactions(p_ws_id, p_user_id) txn
    where txn.taken_at <= p_cursor_taken_at
      and (txn.taken_at, txn.created_at, txn.id)
        < (p_cursor_taken_at, p_cursor_created_at, p_cursor_id)
      and (p_wallet_ids is null or txn.wallet_id = any(p_wallet_ids))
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
      and (p_transaction_type is null
        or (p_transaction_type = 'income' and txn.amount > 0)
        or (p_transaction_type = 'expense' and txn.amount < 0))
    order by txn.taken_at desc, txn.created_at desc, txn.id desc
    limit p_limit
  ) page;

  return query
  select *
  from public.get_wallet_transactions_with_permissions(
    p_ws_id => p_ws_id,
    p_user_id => p_user_id,
    -- An empty array returns no rows. NULL would mean no filter.
    p_transaction_ids => coalesce(v_page, '{}'::uuid[]),
    p_order_by => 'taken_at',
    p_order_direction => 'DESC'
  );
end;
$$;

revoke all on function private.get_wallet_transactions_after(
  uuid, uuid, timestamp with time zone, timestamp with time zone, uuid, integer,
  uuid[], uuid[], uuid[], uuid[], text, text,
  timestamp with time zone, timestamp with time zone
) from public, anon, authenticated;
grant execute on function private.get_wallet_transactions_after(
  uuid, uuid, timestamp with time zone, timestamp with time zone, uuid, integer,
  uuid[], uuid[], uuid[], uuid[], text, text,
  timestamp with time zone, timestamp with time zone
) to service_role;

comment on function private.get_wallet_transactions_after(
  uuid, uuid, timestamp with time zone, timestamp with time zone, uuid, integer,
  uuid[], uuid[], uuid[], uuid[], text, text,
  timestamp with time zone, timestamp with time zone
) is 'One page of the transactions a member may see after a (taken_at, created_at, id) cursor, newest first.';

notify pgrst, 'reload schema';
