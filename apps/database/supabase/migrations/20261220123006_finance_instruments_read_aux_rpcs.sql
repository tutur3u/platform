-- GH-1681: Finance instruments read and linked-transaction lookup RPCs.
-- Applies unified chain wallet/window access (Finding 5) and ancestor-chain/grid confidential redaction (Finding 6).

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Unified access decision (Finding 5): covers holding wallet, all purchase/funding links,
-- all non-void coupon wallets/linked transactions, and all non-void disposal wallets/linked
-- transactions across the lot AND its entire parent_lot_id ancestor chain.
create function private.finance_instrument_lot_chain_accessible(
  p_ws_id uuid,
  p_actor_id uuid,
  p_lot_id uuid
) returns boolean
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  with recursive ancestry as (
    select l.id, l.parent_lot_id, l.product_id, l.purchase_date
    from private.finance_instrument_lots l
    where l.ws_id = p_ws_id and l.id = p_lot_id
    union all
    select p.id, p.parent_lot_id, p.product_id, p.purchase_date
    from private.finance_instrument_lots p
    join ancestry a on a.parent_lot_id = p.id
    where p.ws_id = p_ws_id
  ),
  lot_product as (
    select prod.holding_wallet_id,
           private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, prod.holding_wallet_id) as holding_win
    from ancestry a
    join private.finance_instrument_products prod
      on prod.ws_id = p_ws_id and prod.id = a.product_id
    limit 1
  )
  select
    exists (select 1 from ancestry)
    and exists (select 1 from lot_product lp where lp.holding_win is not null)
    -- Every ancestor's purchase_date must be inside the holding wallet window
    and not exists (
      select 1 from ancestry a, lot_product lp
      where a.purchase_date::timestamptz < lp.holding_win
    )
    -- Every linked purchase/lot transaction on any ancestor must be accessible & within window
    and not exists (
      select 1
      from ancestry a
      join private.finance_instrument_transactions fit
        on fit.ws_id = p_ws_id and fit.lot_id = a.id
      join public.wallet_transactions wt on wt.id = fit.transaction_id
      where private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, wt.wallet_id) is null
         or wt.taken_at < private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, wt.wallet_id)
    )
    -- Every non-void coupon on any ancestor must have accessible receiving wallet AND linked transaction wallet
    and not exists (
      select 1
      from ancestry a
      join private.finance_instrument_coupons c
        on c.ws_id = p_ws_id and c.lot_id = a.id and c.status <> 'void'
      where (
        c.receiving_wallet_id is not null
        and (
          private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, c.receiving_wallet_id) is null
          or c.pay_date::timestamptz < private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, c.receiving_wallet_id)
        )
      )
      or exists (
        select 1
        from public.wallet_transactions wt
        where wt.id = c.transaction_id
          and (
            private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, wt.wallet_id) is null
            or wt.taken_at < private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, wt.wallet_id)
          )
      )
      or exists (
        select 1
        from private.finance_instrument_transactions fit
        join public.wallet_transactions wt on wt.id = fit.transaction_id
        where fit.ws_id = p_ws_id
          and fit.coupon_id = c.id
          and (
            private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, wt.wallet_id) is null
            or wt.taken_at < private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, wt.wallet_id)
          )
      )
    )
    -- Every non-void disposal on any ancestor must have accessible receiving wallet AND linked transaction wallets
    and not exists (
      select 1
      from ancestry a
      join private.finance_instrument_disposals d
        on d.ws_id = p_ws_id and d.lot_id = a.id and d.status <> 'void'
      where private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, d.receiving_wallet_id) is null
         or d.disposal_date::timestamptz < private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, d.receiving_wallet_id)
         or exists (
           select 1
           from private.finance_instrument_transactions fit
           join public.wallet_transactions wt on wt.id = fit.transaction_id
           where fit.ws_id = p_ws_id
             and fit.disposal_id = d.id
             and (
               private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, wt.wallet_id) is null
               or wt.taken_at < private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, wt.wallet_id)
             )
         )
    );
$$;

revoke all on function private.finance_instrument_lot_chain_accessible(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_lot_chain_accessible(uuid, uuid, uuid)
  to service_role;

-- Read portfolio with unified chain access (Finding 5) and ancestor-chain/grid redaction (Finding 6)
create function private.read_finance_instruments_portfolio(
  p_ws_id uuid,
  p_actor_id uuid,
  p_status text default null
) returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_can_view_conf boolean;
  v_has_manage boolean;
  v_products jsonb;
  v_series jsonb;
  v_rate_tables jsonb;
  v_lots jsonb;
  v_has_hidden_conf boolean := false;
begin
  if not private.finance_instrument_is_member(p_ws_id, p_actor_id) then
    raise exception using errcode = '42501', message = 'Insufficient permissions';
  end if;

  v_has_manage := public.has_workspace_permission(p_ws_id, p_actor_id, 'manage_finance');
  if not v_has_manage
     and not public.has_workspace_permission(p_ws_id, p_actor_id, 'view_transactions') then
    raise exception using errcode = '42501', message = 'Insufficient permissions';
  end if;

  v_can_view_conf := public.has_workspace_permission(p_ws_id, p_actor_id, 'view_confidential_amount');

  -- Products whose holding wallet is visible to p_actor_id
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id,
      'ws_id', p.ws_id,
      'kind', p.kind,
      'issuer_name', p.issuer_name,
      'product_name', p.product_name,
      'currency', p.currency,
      'face_value', p.face_value,
      'underlying_term_months', p.underlying_term_months,
      'coupon_interval_months', p.coupon_interval_months,
      'coupon_record_rule', p.coupon_record_rule,
      'rounding_mode', p.rounding_mode,
      'day_count', p.day_count,
      'holding_wallet_id', p.holding_wallet_id,
      'archived_at', p.archived_at,
      'created_at', p.created_at
    )
    order by p.created_at desc, p.id
  ), '[]'::jsonb)
    into v_products
  from private.finance_instrument_products p
  where p.ws_id = p_ws_id
    and private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, p.holding_wallet_id) is not null;

  -- Series and editable coupon schedule dates for visible products
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'product_id', s.product_id,
      'series_code', s.series_code,
      'coupon_rate', s.coupon_rate,
      'issue_date', s.issue_date,
      'maturity_date', s.maturity_date,
      'note', s.note,
      'coupon_dates', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', d.id,
            'pay_date', d.pay_date,
            'amount_per_certificate', d.amount_per_certificate,
            'source', d.source,
            'note', d.note
          )
          order by d.pay_date asc
        )
        from private.finance_instrument_series_coupon_dates d
        where d.ws_id = p_ws_id and d.series_id = s.id
      ), '[]'::jsonb)
    )
    order by s.series_code asc
  ), '[]'::jsonb)
    into v_series
  from private.finance_instrument_series s
  join private.finance_instrument_products p on p.ws_id = s.ws_id and p.id = s.product_id
  where s.ws_id = p_ws_id
    and private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, p.holding_wallet_id) is not null;

  -- Rate tables: redact grid (bands/tiers/cells) when used ONLY by hidden confidential lots
  -- and caller lacks view_confidential_amount (Finding 6)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'product_id', t.product_id,
      'version', t.version,
      'effective_from', t.effective_from,
      'effective_to', t.effective_to,
      'status', t.status,
      'source', t.source,
      'note', t.note,
      'created_at', t.created_at,
      'is_redacted', tbl_vis.redact_grid,
      'in_use', exists (
        select 1 from private.finance_instrument_lots l
        where l.ws_id = p_ws_id and l.rate_table_id = t.id
      ),
      'bands', case when tbl_vis.redact_grid then '[]'::jsonb else coalesce((
        select jsonb_agg(
          jsonb_build_object('band_index', b.band_index, 'min_days', b.min_days, 'max_days', b.max_days)
          order by b.band_index asc
        )
        from private.finance_rate_table_bands b
        where b.ws_id = p_ws_id and b.table_id = t.id
      ), '[]'::jsonb) end,
      'tiers', case when tbl_vis.redact_grid then '[]'::jsonb else coalesce((
        select jsonb_agg(
          jsonb_build_object('tier_index', tr.tier_index, 'min_amount', tr.min_amount, 'max_amount', tr.max_amount)
          order by tr.tier_index asc
        )
        from private.finance_rate_table_tiers tr
        where tr.ws_id = p_ws_id and tr.table_id = t.id
      ), '[]'::jsonb) end,
      'cells', case when tbl_vis.redact_grid then '[]'::jsonb else coalesce((
        select jsonb_agg(
          jsonb_build_object('band_index', c.band_index, 'tier_index', c.tier_index, 'annual_rate', c.annual_rate)
          order by c.band_index asc, c.tier_index asc
        )
        from private.finance_rate_table_cells c
        where c.ws_id = p_ws_id and c.table_id = t.id
      ), '[]'::jsonb) end
    )
    order by t.version desc, t.id
  ), '[]'::jsonb)
    into v_rate_tables
  from private.finance_rate_tables t
  join private.finance_instrument_products p on p.ws_id = t.ws_id and p.id = t.product_id
  cross join lateral (
    select (
      not v_can_view_conf
      and exists (
        select 1 from private.finance_instrument_lots l
        where l.ws_id = p_ws_id
          and l.rate_table_id = t.id
          and l.status <> 'void'
          and private.finance_instrument_lot_chain_confidential(p_ws_id, l.id)
      )
      and not exists (
        select 1 from private.finance_instrument_lots l
        where l.ws_id = p_ws_id
          and l.rate_table_id = t.id
          and l.status <> 'void'
          and not private.finance_instrument_lot_chain_confidential(p_ws_id, l.id)
          and private.finance_instrument_lot_chain_accessible(p_ws_id, p_actor_id, l.id)
      )
    ) as redact_grid
  ) tbl_vis
  where t.ws_id = p_ws_id
    and private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, p.holding_wallet_id) is not null;

  -- Lots filtered by unified chain access (Finding 5) and redacted by most restrictive ancestor flag (Finding 6)
  select
    coalesce(bool_or(lot_flags.lot_redacted), false),
    coalesce(jsonb_agg(
      jsonb_build_object(
        'id', l.id,
        'product_id', l.product_id,
        'series_id', l.series_id,
        'rate_table_id', case when lot_flags.lot_redacted then null else l.rate_table_id end,
        'tier_index', case when lot_flags.lot_redacted then null else l.tier_index end,
        'quantity', case when lot_flags.lot_redacted then null else l.quantity end,
        'face_value', case when lot_flags.lot_redacted then null else l.face_value end,
        'purchase_date', l.purchase_date,
        'underlying_series', l.underlying_series,
        'coupon_anchor_date', l.coupon_anchor_date,
        'seller_name', case when lot_flags.lot_redacted then null else l.seller_name end,
        'bank_reference', case when lot_flags.lot_redacted then null else l.bank_reference end,
        'is_confidential', lot_flags.chain_conf,
        'is_redacted', lot_flags.lot_redacted,
        'parent_lot_id', l.parent_lot_id,
        'status', l.status,
        'created_at', l.created_at,
        'coupons', coalesce((
          with recursive ancestry as (
            select l.id as lot_id, l.parent_lot_id
            union all
            select parent.id, parent.parent_lot_id
            from private.finance_instrument_lots parent
            join ancestry a on a.parent_lot_id = parent.id
            where parent.ws_id = p_ws_id
          )
          select jsonb_agg(
            jsonb_build_object(
              'id', c.id,
              'lot_id', c.lot_id,
              'pay_date', c.pay_date,
              'receipt_sequence', c.receipt_sequence,
              'quantity_held', case when lot_flags.lot_redacted then null else c.quantity_held end,
              'amount_per_certificate', case when lot_flags.lot_redacted then null else c.amount_per_certificate end,
              'amount', case when lot_flags.lot_redacted then null else c.amount end,
              'status', c.status,
              'source', c.source,
              'review_reason', c.review_reason,
              'receipt_description', case when lot_flags.lot_redacted then null else c.receipt_description end,
              'receiving_wallet_id', c.receiving_wallet_id
            )
            order by c.pay_date asc, c.receipt_sequence asc
          )
          from private.finance_instrument_coupons c
          join ancestry a on a.lot_id = c.lot_id
          where c.ws_id = p_ws_id
            and c.status <> 'void'
        ), '[]'::jsonb),
        'disposals', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', d.id,
              'lot_id', d.lot_id,
              'child_lot_id', d.child_lot_id,
              'disposal_date', d.disposal_date,
              'quantity', case when lot_flags.lot_redacted then null else d.quantity end,
              'days_held', d.days_held,
              'band_index', case when lot_flags.lot_redacted then null else d.band_index end,
              'applied_rate', case when lot_flags.lot_redacted then null else d.applied_rate end,
              'principal_returned', case when lot_flags.lot_redacted then null else d.principal_returned end,
              'table_return', case when lot_flags.lot_redacted then null else d.table_return end,
              'coupons_netted', case when lot_flags.lot_redacted then null else d.coupons_netted end,
              'bank_adjustment', case when lot_flags.lot_redacted then null else d.bank_adjustment end,
              'proceeds', case when lot_flags.lot_redacted then null else d.proceeds end,
              'counterparty_name', case when lot_flags.lot_redacted then null else d.counterparty_name end,
              'receiving_wallet_id', d.receiving_wallet_id,
              'status', d.status
            )
            order by d.disposal_date desc, d.id
          )
          from private.finance_instrument_disposals d
          where d.ws_id = p_ws_id
            and d.lot_id = l.id
            and d.status <> 'void'
        ), '[]'::jsonb)
      )
      order by l.purchase_date desc, l.id
    ), '[]'::jsonb)
    into v_has_hidden_conf, v_lots
  from private.finance_instrument_lots l
  cross join lateral (
    select
      private.finance_instrument_lot_chain_confidential(p_ws_id, l.id) as chain_conf,
      (private.finance_instrument_lot_chain_confidential(p_ws_id, l.id) and not v_can_view_conf) as lot_redacted
  ) lot_flags
  where l.ws_id = p_ws_id
    and (p_status is null or l.status = p_status)
    and l.status <> 'void'
    and private.finance_instrument_lot_chain_accessible(p_ws_id, p_actor_id, l.id);

  return jsonb_build_object(
    'products', v_products,
    'series', v_series,
    'rate_tables', v_rate_tables,
    'lots', v_lots,
    'can_view_confidential', v_can_view_conf,
    'has_hidden_confidential_lots', v_has_hidden_conf
  );
end;
$$;

revoke all on function private.read_finance_instruments_portfolio(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function private.read_finance_instruments_portfolio(uuid, uuid, text)
  to service_role;

-- Lookup linked instrument lot for a wallet_transaction (route guard)
create function private.lookup_finance_instrument_transaction_link(
  p_ws_id uuid,
  p_transaction_id uuid
) returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_link record;
  v_lot_id uuid;
begin
  select fit.id, fit.lot_id, fit.coupon_id, fit.disposal_id, fit.role
    into v_link
  from private.finance_instrument_transactions fit
  where fit.ws_id = p_ws_id
    and fit.transaction_id = p_transaction_id
  limit 1;

  if not found then
    return null;
  end if;

  v_lot_id := v_link.lot_id;
  if v_lot_id is null and v_link.coupon_id is not null then
    select lot_id into v_lot_id
    from private.finance_instrument_coupons
    where ws_id = p_ws_id and id = v_link.coupon_id;
  elsif v_lot_id is null and v_link.disposal_id is not null then
    select lot_id into v_lot_id
    from private.finance_instrument_disposals
    where ws_id = p_ws_id and id = v_link.disposal_id;
  end if;

  return jsonb_build_object(
    'link_id', v_link.id,
    'lot_id', v_lot_id,
    'coupon_id', v_link.coupon_id,
    'disposal_id', v_link.disposal_id,
    'role', v_link.role
  );
end;
$$;

revoke all on function private.lookup_finance_instrument_transaction_link(uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.lookup_finance_instrument_transaction_link(uuid, uuid)
  to service_role;


-- Update mutable lot metadata and confidentiality flag (Findings 1, 3, 4)
create function private.update_finance_instrument_lot(
  p_ws_id uuid,
  p_actor_id uuid,
  p_lot_id uuid,
  p_series_id uuid default null,
  p_underlying_series text default null,
  p_coupon_anchor_date date default null,
  p_seller_name text default null,
  p_bank_reference text default null,
  p_is_confidential boolean default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_lot private.finance_instrument_lots%rowtype;
  v_chain_conf boolean;
  v_has_conf_ancestor boolean;
  v_can_view_conf boolean;
  v_tree_lot_ids uuid[];
  v_linked_tx_ids uuid[];
  v_created_tx_ids uuid[];
  v_own_created_tx_ids uuid[];
  v_locked_count integer;
  v_updated_count integer;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);
  perform private.finance_instrument_lock_lot_lineage(p_ws_id, p_lot_id);

  select * into v_lot
  from private.finance_instrument_lots
  where ws_id = p_ws_id and id = p_lot_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  v_chain_conf := private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.id);
  if (v_chain_conf or (p_is_confidential is not null and p_is_confidential <> v_lot.is_confidential))
     and not public.has_workspace_permission(p_ws_id, p_actor_id, 'update_confidential_transactions') then
    raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
  end if;

  if p_series_id is not null and not exists (
    select 1 from private.finance_instrument_series
    where ws_id = p_ws_id and id = p_series_id and product_id = v_lot.product_id
  ) then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  -- Collect whole descendant tree under the lineage lock (H1 & L3)
  if p_is_confidential is not null then
    with recursive tree as (
      select id from private.finance_instrument_lots
      where ws_id = p_ws_id and id = v_lot.id
      union all
      select c.id from private.finance_instrument_lots c
      join tree t on c.parent_lot_id = t.id
      where c.ws_id = p_ws_id
    )
    select array_agg(id) into v_tree_lot_ids from tree;

    select
      array_agg(distinct fit.transaction_id),
      array_agg(distinct fit.transaction_id) filter (where fit.ownership = 'created')
      into v_linked_tx_ids, v_created_tx_ids
    from private.finance_instrument_transactions fit
    where fit.ws_id = p_ws_id
      and (
        fit.lot_id = any(v_tree_lot_ids)
        or fit.coupon_id in (
          select c.id from private.finance_instrument_coupons c
          where c.ws_id = p_ws_id and c.lot_id = any(v_tree_lot_ids) and c.status <> 'void'
        )
        or fit.disposal_id in (
          select d.id from private.finance_instrument_disposals d
          where d.ws_id = p_ws_id and d.lot_id = any(v_tree_lot_ids) and d.status <> 'void'
        )
      );
  end if;

  -- Finding 3 + H1: public -> confidential flags every posting across the whole descendant tree
  if p_is_confidential = true and (
    not v_lot.is_confidential
    or exists (
      select 1 from private.finance_instrument_lots d
      where d.ws_id = p_ws_id and d.id = any(v_tree_lot_ids) and not d.is_confidential
    )
  ) then
    if v_linked_tx_ids is not null and cardinality(v_linked_tx_ids) > 0 then
      if exists (
        select 1
        from public.workspace_wallet_transfers wwt
        where (wwt.from_transaction_id = any(v_linked_tx_ids) and not (wwt.to_transaction_id = any(v_linked_tx_ids)))
           or (wwt.to_transaction_id = any(v_linked_tx_ids) and not (wwt.from_transaction_id = any(v_linked_tx_ids)))
      ) then
        raise exception using
          errcode = '55000',
          message = 'Cannot mark lot confidential while a linked transfer has an unlinked leg';
      end if;

      perform set_config('tuturuuu.instrument_tx_internal_op', '1', true);

      select count(*) into v_locked_count
      from (
        select id from public.wallet_transactions
        where id = any(v_linked_tx_ids)
        order by id asc
        for update
      ) locked_rows;

      if v_locked_count <> cardinality(v_linked_tx_ids) then
        raise exception using errcode = 'P0500', message = 'Failed to lock all linked postings for confidentiality update';
      end if;

      update public.wallet_transactions
         set is_amount_confidential = true,
             is_description_confidential = true,
             is_category_confidential = true,
             description = case
               when id = any(coalesce(v_created_tx_ids, array[]::uuid[]))
                 then regexp_replace(description, ' \([0-9]+ certs\)$', '')
               else description
             end
       where id = any(v_linked_tx_ids);

      get diagnostics v_updated_count = row_count;
      if v_updated_count <> cardinality(v_linked_tx_ids)
         or exists (
           select 1 from public.wallet_transactions
           where id = any(v_linked_tx_ids)
             and not (is_amount_confidential and is_description_confidential and is_category_confidential)
         ) then
        raise exception using errcode = 'P0500', message = 'Failed to mark all linked postings confidential';
      end if;
    end if;

    update private.finance_instrument_lots
       set is_confidential = true, updated_at = now()
     where ws_id = p_ws_id and id = any(v_tree_lot_ids) and id <> v_lot.id;
  end if;

  -- L3: confidential -> public raises 55000 before any update if a strict ancestor is still confidential;
  -- otherwise clears ONLY this lot's own created postings and flag (descendants stay confidential).
  v_has_conf_ancestor := case
    when v_lot.parent_lot_id is null then false
    else private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.parent_lot_id)
  end;

  if p_is_confidential = false and v_has_conf_ancestor then
    raise exception using
      errcode = '55000',
      message = 'Clear the confidential parent lot first';
  end if;

  if p_is_confidential = false and v_lot.is_confidential then
    select array_agg(distinct fit.transaction_id)
      into v_own_created_tx_ids
    from private.finance_instrument_transactions fit
    where fit.ws_id = p_ws_id
      and fit.ownership = 'created'
      and (
        fit.lot_id = v_lot.id
        or fit.coupon_id in (
          select c.id from private.finance_instrument_coupons c
          where c.ws_id = p_ws_id and c.lot_id = v_lot.id and c.status <> 'void'
        )
        or fit.disposal_id in (
          select d.id from private.finance_instrument_disposals d
          where d.ws_id = p_ws_id and d.lot_id = v_lot.id and d.status <> 'void'
        )
      );

    if v_own_created_tx_ids is not null and cardinality(v_own_created_tx_ids) > 0 then
      perform set_config('tuturuuu.instrument_tx_internal_op', '1', true);
      perform id from public.wallet_transactions
      where id = any(v_own_created_tx_ids)
      order by id asc
      for update;

      update public.wallet_transactions
         set is_amount_confidential = false,
             is_description_confidential = false,
             is_category_confidential = false
       where id = any(v_own_created_tx_ids);
    end if;
  end if;

  update private.finance_instrument_lots
     set series_id = coalesce(p_series_id, series_id),
         underlying_series = coalesce(p_underlying_series, underlying_series),
         coupon_anchor_date = coalesce(p_coupon_anchor_date, coupon_anchor_date),
         seller_name = coalesce(p_seller_name, seller_name),
         bank_reference = coalesce(p_bank_reference, bank_reference),
         is_confidential = coalesce(p_is_confidential, is_confidential),
         updated_at = now()
   where ws_id = p_ws_id and id = p_lot_id
   returning * into v_lot;

  v_can_view_conf := public.has_workspace_permission(p_ws_id, p_actor_id, 'view_confidential_amount');
  return private.finance_instrument_mask_lot_response(
    to_jsonb(v_lot),
    private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.id),
    v_can_view_conf,
    null
  );
end;
$$;

revoke all on function private.update_finance_instrument_lot(
  uuid, uuid, uuid, uuid, text, date, text, text, boolean
) from public, anon, authenticated;
grant execute on function private.update_finance_instrument_lot(
  uuid, uuid, uuid, uuid, text, date, text, text, boolean
) to service_role;

commit;
