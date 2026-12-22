-- One rule for "may this member see this transaction, and which of its fields".
--
-- private.visible_finance_transactions is the only place that decides wallet
-- access, the viewing window, the expense/income permissions and the
-- confidential flags. It returns NULL for a hidden amount, category or
-- description, so a filter, sort or sum over its rows cannot use a value the
-- member may not see. The next two migrations move the readers onto it:
-- category breakdowns and spending trends, then statistics, list and periods.
--
-- One exception: view_expenses or view_incomes alone limits a member to rows of
-- that type, also when the amount is hidden. Such a member learns the sign of
-- a hidden amount, not its size.
--
-- private.get_transaction_categories_with_amount takes the member, which the
-- public function public.get_transaction_categories_with_amount_by_workspace
-- cannot do. That one stays, service_role only, for applications that still
-- call it.
--
-- Safe to apply again. No table, row, policy or existing function changes.

set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- The rule
-- ---------------------------------------------------------------------------

-- The wallets a member may read, from when, and which fields they may see.
-- _whole_workspace lifts the wallet, window and expense/income limits. Pass
-- true only after checking view_finance_stats, or for a trusted server call.
-- Confidential fields always follow the member's own permissions.
-- tuturuuu: no-grant (internal)
create or replace function private.finance_transaction_scope(
  _ws_id uuid,
  _actor_id uuid,
  _whole_workspace boolean
)
returns table (
  wallet_id uuid,
  visible_from timestamp with time zone,
  can_view_all_types boolean,
  can_view_expenses boolean,
  can_view_incomes boolean,
  can_view_amount boolean,
  can_view_category boolean,
  can_view_description boolean
)
language sql
stable
security invoker
rows 20
set search_path = pg_catalog, pg_temp
as $$
  with actor as materialized (
    select
      coalesce(public.has_workspace_permission(_ws_id, _actor_id, 'manage_finance'), false) as manages,
      coalesce(public.has_workspace_permission(_ws_id, _actor_id, 'view_transactions'), false) as transactions,
      coalesce(public.has_workspace_permission(_ws_id, _actor_id, 'view_expenses'), false) as expenses,
      coalesce(public.has_workspace_permission(_ws_id, _actor_id, 'view_incomes'), false) as incomes,
      coalesce(public.has_workspace_permission(_ws_id, _actor_id, 'view_confidential_amount'), false) as amounts,
      coalesce(public.has_workspace_permission(_ws_id, _actor_id, 'view_confidential_category'), false) as categories,
      coalesce(public.has_workspace_permission(_ws_id, _actor_id, 'view_confidential_description'), false) as descriptions
  ), windows as (
    -- The widest window wins when several roles list the same wallet.
    select
      listed.wallet_id,
      min(now() - make_interval(days =>
        public.get_wallet_viewing_window_days(listed.viewing_window, listed.custom_days)
      )) as starts_at
    from public.workspace_roles role
    join public.workspace_role_members member on member.role_id = role.id
    join public.workspace_role_wallet_whitelist listed on listed.role_id = role.id
    where role.ws_id = _ws_id
      and member.user_id = _actor_id
    group by listed.wallet_id
  )
  select
    wallet.id,
    case
      when actor.manages or _whole_workspace is true then '-infinity'::timestamp with time zone
      else windows.starts_at
    end,
    _whole_workspace is true
      or (actor.transactions and not actor.expenses and not actor.incomes),
    actor.expenses,
    actor.incomes,
    actor.amounts,
    actor.categories,
    actor.descriptions
  from actor
  cross join private.workspace_wallets wallet
  left join windows on windows.wallet_id = wallet.id
  where wallet.ws_id = _ws_id
    and (actor.manages or _whole_workspace is true or windows.wallet_id is not null)
$$;

revoke all on function private.finance_transaction_scope(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function private.finance_transaction_scope(uuid, uuid, boolean)
  to service_role;

-- The transactions a member may see. A hidden amount, category or description
-- is NULL. The *_hidden flags tell it apart from an empty one.
-- The last condition reads the sign of a hidden amount on purpose: a member
-- with only view_expenses keeps the hidden expenses in the list, and not the
-- hidden income. The same holds for view_incomes.
-- No SET clause here on purpose: PostgreSQL can only merge this query into its
-- caller's plan (and use the caller's filters) without one. Every name is
-- qualified, and the function runs with the rights of its caller.
-- tuturuuu: no-grant (internal)
create or replace function private.visible_finance_transactions(
  _ws_id uuid,
  _actor_id uuid,
  _whole_workspace boolean default false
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
  is_description_confidential boolean
)
language sql
stable
security invoker
as $$
  select
    txn.id,
    txn.wallet_id,
    wallet.name::pg_catalog.text,
    case when scope.can_view_amount or not txn.is_amount_confidential
      then txn.amount end,
    txn.is_amount_confidential and not scope.can_view_amount,
    case when scope.can_view_category or not txn.is_category_confidential
      then txn.category_id end,
    txn.is_category_confidential and not scope.can_view_category,
    category.name::pg_catalog.text,
    category.icon::pg_catalog.text,
    category.color::pg_catalog.text,
    case when scope.can_view_description or not txn.is_description_confidential
      then txn.description::pg_catalog.text end,
    txn.is_description_confidential and not scope.can_view_description,
    txn.taken_at,
    txn.created_at,
    txn.creator_id,
    txn.platform_creator_id,
    txn.invoice_id,
    txn.report_opt_in,
    txn.is_amount_confidential,
    txn.is_category_confidential,
    txn.is_description_confidential
  from private.finance_transaction_scope(_ws_id, _actor_id, _whole_workspace) scope
  join private.workspace_wallets wallet
    on wallet.id = scope.wallet_id
  join public.wallet_transactions txn
    on txn.wallet_id = scope.wallet_id
    and txn.taken_at >= scope.visible_from
  left join public.transaction_categories category
    on category.id = txn.category_id
    and category.ws_id = wallet.ws_id
    and (scope.can_view_category or not txn.is_category_confidential)
  where scope.can_view_all_types
    or (scope.can_view_expenses and txn.amount < 0)
    or (scope.can_view_incomes and txn.amount > 0)
$$;

revoke all on function private.visible_finance_transactions(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function private.visible_finance_transactions(uuid, uuid, boolean)
  to service_role;

comment on function private.visible_finance_transactions(uuid, uuid, boolean) is
  'The only rule for which finance transactions and fields a member may see. Hidden amounts, categories and descriptions are NULL. Exception: a member with only view_expenses or only view_incomes gets the rows of that type, also when the amount is hidden, so they learn its sign. Read transactions for a member through this function instead of repeating its conditions.';

-- ---------------------------------------------------------------------------
-- Category totals
-- ---------------------------------------------------------------------------

create or replace function private.get_transaction_categories_with_amount(
  _ws_id uuid,
  _actor_id uuid
)
returns table (
  id uuid,
  name text,
  description text,
  is_expense boolean,
  ws_id uuid,
  created_at timestamp with time zone,
  icon text,
  color text,
  amount numeric,
  transaction_count bigint
)
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if _ws_id is null or _actor_id is null or public.has_workspace_permission(
    _ws_id, _actor_id, 'view_transactions'
  ) is not true then
    raise exception 'Permission denied' using errcode = '42501';
  end if;

  return query
  with totals as (
    -- A row with a hidden category is left out: counting it would name it.
    select
      txn.category_id,
      coalesce(sum(abs(txn.amount)), 0) as amount,
      count(*) as transaction_count
    from private.visible_finance_transactions(_ws_id, _actor_id) txn
    where txn.category_id is not null
    group by txn.category_id
  )
  select
    category.id,
    category.name::text,
    category.description::text,
    category.is_expense,
    category.ws_id,
    category.created_at,
    category.icon::text,
    category.color::text,
    coalesce(totals.amount, 0)::numeric,
    coalesce(totals.transaction_count, 0)::bigint
  from public.transaction_categories category
  left join totals on totals.category_id = category.id
  where category.ws_id = _ws_id
  order by category.name, category.id;
end;
$$;

revoke all on function private.get_transaction_categories_with_amount(uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.get_transaction_categories_with_amount(uuid, uuid)
  to service_role;

comment on function private.get_transaction_categories_with_amount(uuid, uuid) is
  'Workspace categories with the totals of the transactions this member may see. Confidential amounts and categories they may not view are left out.';

notify pgrst, 'reload schema';
