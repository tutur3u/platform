-- GH-1681: Finance instruments disposal (1-or-all, ancestry coupon netting, numeric bank_adjustment)
-- and event void RPCs (status guards, lineage locks, borrowed-link safety, confidential masking).

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Dispose 1 certificate or the whole lot under lineage FOR UPDATE lock
create function private.dispose_finance_instrument_lot(
  p_ws_id uuid,
  p_actor_id uuid,
  p_id uuid,
  p_lot_id uuid,
  p_disposal_date date,
  p_quantity integer,
  p_counterparty_name text,
  p_receiving_wallet_id uuid,
  p_received_amount bigint default null,
  p_accept_bank_figure boolean default false,
  p_source text default 'manual'
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  c_max_safe constant numeric := 9007199254740991::numeric;
  v_fingerprint text;
  v_existing private.finance_instrument_disposals%rowtype;
  v_lot private.finance_instrument_lots%rowtype;
  v_product private.finance_instrument_products%rowtype;
  v_days_held integer;
  v_band_index smallint;
  v_applied_rate numeric(7,4);
  v_rate_bp bigint;
  v_cert_return bigint;
  v_principal_num numeric;
  v_principal bigint;
  v_table_return_num numeric;
  v_table_return bigint;
  v_coupons_per_cert numeric;
  v_coupons_netted_num numeric;
  v_coupons_netted bigint;
  v_expected_proceeds_num numeric;
  v_bank_adjustment_num numeric := 0;
  v_bank_adjustment bigint := 0;
  v_bank_adj_by uuid := null;
  v_bank_adj_at timestamptz := null;
  v_proceeds_num numeric;
  v_proceeds bigint;
  v_return_posting_num numeric;
  v_return_posting bigint;
  v_chain_conf boolean;
  v_can_view_conf boolean;
  v_child_lot_id uuid := null;
  v_disposal private.finance_instrument_disposals%rowtype;
  v_tx_out_id uuid;
  v_tx_in_id uuid;
  v_tx_ret_id uuid;
  v_cat_id uuid;
  v_desc_prin text;
  v_desc_ret text;
  v_snapshot jsonb;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if p_id is null then
    raise exception using errcode = '22023', message = 'Client-generated id is required';
  end if;

  if p_counterparty_name is null or length(btrim(p_counterparty_name)) = 0 or length(btrim(p_counterparty_name)) > 200 then
    raise exception using errcode = '22023', message = 'Counterparty name must be 1..200 characters';
  end if;

  if p_received_amount is not null and (p_received_amount < 0 or p_received_amount::numeric > c_max_safe) then
    raise exception using errcode = '22003', message = 'Received amount exceeds safe integer bounds';
  end if;

  v_can_view_conf := public.has_workspace_permission(p_ws_id, p_actor_id, 'view_confidential_amount');

  v_fingerprint := jsonb_build_object(
    'lot_id', p_lot_id,
    'disposal_date', p_disposal_date,
    'quantity', p_quantity,
    'counterparty_name', btrim(p_counterparty_name),
    'receiving_wallet_id', p_receiving_wallet_id,
    'received_amount', p_received_amount,
    'accept_bank_figure', coalesce(p_accept_bank_figure, false),
    'source', p_source
  )::text;

  -- Serialize same-key concurrent disposals (Finding 19)
  perform pg_advisory_xact_lock(hashtext('finance_instrument_disposal_create'), hashtext(p_id::text));

  select * into v_existing
  from private.finance_instrument_disposals
  where id = p_id;

  if found then
    if v_existing.ws_id = p_ws_id and v_existing.idempotency_fingerprint = v_fingerprint then
      v_chain_conf := private.finance_instrument_lot_chain_confidential(p_ws_id, v_existing.lot_id);
      if v_chain_conf
         and not public.has_workspace_permission(p_ws_id, p_actor_id, 'create_confidential_transactions') then
        raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
      end if;
      return private.finance_instrument_mask_disposal_response(
        coalesce(v_existing.idempotency_snapshot, to_jsonb(v_existing)),
        v_chain_conf,
        v_can_view_conf,
        true
      );
    end if;
    raise exception using errcode = 'P0409', message = 'Idempotency key conflict';
  end if;

  -- Lock the full lot lineage FOR UPDATE in deterministic id order (Findings 7, 8)
  perform private.finance_instrument_lock_lot_lineage(p_ws_id, p_lot_id);

  select * into v_lot
  from private.finance_instrument_lots
  where ws_id = p_ws_id and id = p_lot_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if v_lot.status <> 'holding' then
    raise exception using errcode = '55000', message = 'Lot is no longer holding';
  end if;

  v_chain_conf := private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.id);
  if v_chain_conf
     and not public.has_workspace_permission(p_ws_id, p_actor_id, 'create_confidential_transactions') then
    raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
  end if;

  -- R6 enforced under lineage FOR UPDATE lock: 1 certificate or whole lot
  if p_quantity is null or (p_quantity <> 1 and p_quantity <> v_lot.quantity) then
    raise exception using
      errcode = '22023',
      message = 'Disposal quantity must be 1 certificate or the whole lot';
  end if;

  select * into v_product
  from private.finance_instrument_products
  where ws_id = p_ws_id and id = v_lot.product_id;

  if not exists (
    select 1 from private.workspace_wallets
    where ws_id = p_ws_id and id = p_receiving_wallet_id
  ) then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if p_receiving_wallet_id = v_product.holding_wallet_id then
    raise exception using errcode = '22023', message = 'Receiving wallet must differ from holding wallet';
  end if;

  v_days_held := p_disposal_date - v_lot.purchase_date;
  if v_days_held < 0 then
    raise exception using errcode = '22023', message = 'Disposal date cannot precede purchase date';
  end if;

  if v_days_held = 0 then
    v_band_index := 0;
    v_applied_rate := 0;
    v_cert_return := 0;
  else
    select b.band_index, c.annual_rate
      into v_band_index, v_applied_rate
    from private.finance_rate_table_bands b
    join private.finance_rate_table_cells c
      on c.ws_id = b.ws_id
     and c.table_id = b.table_id
     and c.band_index = b.band_index
     and c.tier_index = v_lot.tier_index
    where b.ws_id = p_ws_id
      and b.table_id = v_lot.rate_table_id
      and v_days_held between b.min_days and b.max_days
    limit 1;

    if not found then
      raise exception using
        errcode = '22023',
        message = 'Holding period is outside the rate table bands';
    end if;

    -- Exact half-up integer arithmetic matching S1 round_half_up(face * rate_bp * days / (10000 * 365)) (Finding 9)
    v_rate_bp := round(v_applied_rate * 100)::bigint;
    v_cert_return := trunc(
      (2::numeric * v_lot.face_value::numeric * v_rate_bp::numeric * v_days_held::numeric + 3650000::numeric)
      / (2::numeric * 3650000::numeric)
    )::bigint;
  end if;

  v_principal_num := p_quantity::numeric * v_lot.face_value::numeric;
  v_table_return_num := p_quantity::numeric * v_cert_return::numeric;

  -- Walk parent_lot_id ancestry chain; strictly_after_purchase coupon rule (Finding 9)
  with recursive ancestry as (
    select id, parent_lot_id
    from private.finance_instrument_lots
    where ws_id = p_ws_id and id = v_lot.id
    union all
    select parent.id, parent.parent_lot_id
    from private.finance_instrument_lots parent
    join ancestry a on a.parent_lot_id = parent.id
    where parent.ws_id = p_ws_id
  )
  select coalesce(sum(c.amount_per_certificate::numeric), 0)
    into v_coupons_per_cert
  from private.finance_instrument_coupons c
  join ancestry a on a.id = c.lot_id
  where c.ws_id = p_ws_id
    and c.status = 'received'
    and c.pay_date > v_lot.purchase_date
    and c.pay_date <= p_disposal_date;

  v_coupons_netted_num := p_quantity::numeric * v_coupons_per_cert;
  v_expected_proceeds_num := v_principal_num + v_table_return_num - v_coupons_netted_num;

  -- Finding 25: compute sums & differences in numeric and range-check before casting/posting
  if v_principal_num > c_max_safe
     or v_table_return_num > c_max_safe
     or v_coupons_netted_num > c_max_safe
     or (v_principal_num + v_table_return_num) > c_max_safe
     or abs(v_expected_proceeds_num) > c_max_safe then
    raise exception using errcode = '22003', message = 'Disposal amounts exceed safe integer bounds';
  end if;

  v_principal := v_principal_num::bigint;
  v_table_return := v_table_return_num::bigint;
  v_coupons_netted := v_coupons_netted_num::bigint;
  v_proceeds_num := v_expected_proceeds_num;

  if p_received_amount is not null and p_received_amount::numeric <> v_expected_proceeds_num then
    if not coalesce(p_accept_bank_figure, false) then
      if (not v_chain_conf) or v_can_view_conf then
        raise exception using
          errcode = '22000',
          message = format(
            'Received amount %s does not match computed proceeds %s',
            p_received_amount,
            v_expected_proceeds_num::bigint
          );
      end if;
      raise exception using
        errcode = '22000',
        message = 'Received amount does not match computed proceeds';
    end if;

    v_bank_adjustment_num := p_received_amount::numeric - v_expected_proceeds_num;
    if abs(v_bank_adjustment_num) > c_max_safe then
      raise exception using errcode = '22003', message = 'Bank adjustment exceeds safe integer bounds';
    end if;
    v_bank_adjustment := v_bank_adjustment_num::bigint;
    v_bank_adj_by := p_actor_id;
    v_bank_adj_at := now();
    v_proceeds_num := p_received_amount::numeric;
  end if;

  v_return_posting_num := v_table_return_num - v_coupons_netted_num + v_bank_adjustment_num;
  if abs(v_proceeds_num) > c_max_safe or abs(v_return_posting_num) > c_max_safe then
    raise exception using errcode = '22003', message = 'Disposal amounts exceed safe integer bounds';
  end if;
  v_proceeds := v_proceeds_num::bigint;
  v_return_posting := v_return_posting_num::bigint;

  update private.finance_instrument_lots
     set status = 'sold',
         updated_at = now()
   where ws_id = p_ws_id and id = v_lot.id;

  -- Partial sale (1 certificate of N > 1): open child lot inheriting most restrictive confidentiality
  if p_quantity < v_lot.quantity then
    insert into private.finance_instrument_lots (
      ws_id, product_id, series_id, rate_table_id, tier_index,
      quantity, face_value, purchase_date, underlying_series,
      coupon_anchor_date, seller_name, bank_reference, is_confidential,
      parent_lot_id, status, created_by
    ) values (
      p_ws_id, v_lot.product_id, v_lot.series_id, v_lot.rate_table_id, v_lot.tier_index,
      v_lot.quantity - p_quantity, v_lot.face_value, v_lot.purchase_date, v_lot.underlying_series,
      v_lot.coupon_anchor_date, v_lot.seller_name, v_lot.bank_reference, v_chain_conf,
      v_lot.id, 'holding', p_actor_id
    ) returning id into v_child_lot_id;
  end if;

  insert into private.finance_instrument_disposals (
    id, ws_id, lot_id, child_lot_id, disposal_date, quantity,
    days_held, band_index, applied_rate, principal_returned,
    table_return, coupons_netted, bank_adjustment,
    bank_adjustment_by, bank_adjustment_at, proceeds,
    counterparty_name, receiving_wallet_id, source,
    idempotency_fingerprint, created_by
  ) values (
    p_id, p_ws_id, v_lot.id, v_child_lot_id, p_disposal_date, p_quantity,
    v_days_held, v_band_index, v_applied_rate, v_principal,
    v_table_return, v_coupons_netted, v_bank_adjustment,
    v_bank_adj_by, v_bank_adj_at, v_proceeds,
    btrim(p_counterparty_name), p_receiving_wallet_id, p_source,
    v_fingerprint, p_actor_id
  ) returning * into v_disposal;

  v_snapshot := to_jsonb(v_disposal) - 'idempotency_fingerprint' - 'idempotency_snapshot';
  update private.finance_instrument_disposals
     set idempotency_snapshot = v_snapshot
   where ws_id = p_ws_id and id = v_disposal.id;

  -- Postings (Finding 4: omit quantity from confidential descriptions; ownership = 'created')
  v_desc_prin := case
    when v_chain_conf then format('Sale principal %s', v_product.product_name)
    else format('Sale principal %s (%s certs)', v_product.product_name, p_quantity)
  end;
  v_desc_ret := case
    when v_chain_conf then format('Sale return %s', v_product.product_name)
    else format('Sale return %s (%s certs)', v_product.product_name, p_quantity)
  end;

  insert into public.wallet_transactions (
    amount, description, taken_at, wallet_id, platform_creator_id, report_opt_in,
    is_amount_confidential, is_description_confidential, is_category_confidential
  ) values (
    -v_principal, v_desc_prin, p_disposal_date::timestamptz, v_product.holding_wallet_id, p_actor_id, true,
    v_chain_conf, v_chain_conf, v_chain_conf
  ) returning id into v_tx_out_id;

  insert into public.wallet_transactions (
    amount, description, taken_at, wallet_id, platform_creator_id, report_opt_in,
    is_amount_confidential, is_description_confidential, is_category_confidential
  ) values (
    v_principal, v_desc_prin, p_disposal_date::timestamptz, p_receiving_wallet_id, p_actor_id, true,
    v_chain_conf, v_chain_conf, v_chain_conf
  ) returning id into v_tx_in_id;

  insert into public.workspace_wallet_transfers (from_transaction_id, to_transaction_id)
  values (v_tx_out_id, v_tx_in_id);

  insert into private.finance_instrument_transactions (ws_id, disposal_id, transaction_id, role, ownership)
  values
    (p_ws_id, v_disposal.id, v_tx_out_id, 'sale_principal_out', 'created'),
    (p_ws_id, v_disposal.id, v_tx_in_id, 'sale_principal_in', 'created');

  if v_return_posting <> 0 then
    v_cat_id := private.finance_instrument_ensure_interest_category(p_ws_id);
    insert into public.wallet_transactions (
      amount, category_id, description, taken_at, wallet_id, platform_creator_id, report_opt_in,
      is_amount_confidential, is_description_confidential, is_category_confidential
    ) values (
      v_return_posting, v_cat_id, v_desc_ret, p_disposal_date::timestamptz, p_receiving_wallet_id, p_actor_id, true,
      v_chain_conf, v_chain_conf, v_chain_conf
    ) returning id into v_tx_ret_id;

    insert into private.finance_instrument_transactions (ws_id, disposal_id, transaction_id, role, ownership)
    values (p_ws_id, v_disposal.id, v_tx_ret_id, 'sale_return', 'created');
  end if;

  return private.finance_instrument_mask_disposal_response(v_snapshot, v_chain_conf, v_can_view_conf, false);
end;
$$;

revoke all on function private.dispose_finance_instrument_lot(
  uuid, uuid, uuid, uuid, date, integer, text, uuid, bigint, boolean, text
) from public, anon, authenticated;
grant execute on function private.dispose_finance_instrument_lot(
  uuid, uuid, uuid, uuid, date, integer, text, uuid, bigint, boolean, text
) to service_role;

-- Void an instrument event (Findings 2, 7, 8: borrowed links untouched, status guards,
-- lineage locking, child coupon/disposal checks, settled-disposal coupon void protection)
create function private.void_finance_instrument_event(
  p_ws_id uuid,
  p_actor_id uuid,
  p_event_kind text,
  p_event_id uuid
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_lot private.finance_instrument_lots%rowtype;
  v_coupon private.finance_instrument_coupons%rowtype;
  v_disposal private.finance_instrument_disposals%rowtype;
  v_tx_ids uuid[];
  v_chain_conf boolean;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if p_event_kind not in ('lot', 'coupon', 'disposal') then
    raise exception using errcode = '22023', message = 'Event kind must be lot, coupon, or disposal';
  end if;

  perform set_config('tuturuuu.instrument_tx_internal_op', '1', true);

  if p_event_kind = 'lot' then
    perform private.finance_instrument_lock_lot_lineage(p_ws_id, p_event_id);

    select * into v_lot
    from private.finance_instrument_lots
    where ws_id = p_ws_id and id = p_event_id;

    if not found then
      raise exception using errcode = 'P0002', message = 'Resource not found';
    end if;

    if v_lot.status = 'void' then
      raise exception using errcode = '55000', message = 'Lot is already void';
    end if;

    v_chain_conf := private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.id);
    if v_chain_conf
       and not public.has_workspace_permission(p_ws_id, p_actor_id, 'delete_confidential_transactions') then
      raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
    end if;

    if exists (
      select 1 from private.finance_instrument_disposals
      where ws_id = p_ws_id and lot_id = v_lot.id and status <> 'void'
    ) or exists (
      select 1 from private.finance_instrument_coupons
      where ws_id = p_ws_id and lot_id = v_lot.id and status <> 'void'
    ) or exists (
      select 1 from private.finance_instrument_lots
      where ws_id = p_ws_id and parent_lot_id = v_lot.id and status <> 'void'
    ) then
      raise exception using errcode = '55000', message = 'Void active coupons and disposals before voiding the lot';
    end if;

    -- Finding 2: delete ONLY postings created by the instrument; leave borrowed ('linked') postings intact
    select array_agg(transaction_id) into v_tx_ids
    from private.finance_instrument_transactions
    where ws_id = p_ws_id and lot_id = v_lot.id and ownership = 'created';

    delete from private.finance_instrument_transactions
    where ws_id = p_ws_id and lot_id = v_lot.id;

    if v_tx_ids is not null then
      delete from public.workspace_wallet_transfers
      where from_transaction_id = any(v_tx_ids) or to_transaction_id = any(v_tx_ids);
      delete from public.wallet_transactions where id = any(v_tx_ids);
    end if;

    update private.finance_instrument_lots
       set status = 'void', updated_at = now()
     where ws_id = p_ws_id and id = v_lot.id
     returning * into v_lot;

    return jsonb_build_object('kind', 'lot', 'id', v_lot.id, 'status', v_lot.status);

  elsif p_event_kind = 'coupon' then
    select * into v_coupon
    from private.finance_instrument_coupons
    where ws_id = p_ws_id and id = p_event_id;

    if not found then
      raise exception using errcode = 'P0002', message = 'Resource not found';
    end if;

    -- Lock lineage first, then coupon row, to serialize against disposals (Finding 7)
    perform private.finance_instrument_lock_lot_lineage(p_ws_id, v_coupon.lot_id);

    select * into v_coupon
    from private.finance_instrument_coupons
    where ws_id = p_ws_id and id = p_event_id
    for update;

    if v_coupon.status = 'void' then
      raise exception using errcode = '55000', message = 'Coupon is already void';
    end if;

    select * into v_lot
    from private.finance_instrument_lots
    where ws_id = p_ws_id and id = v_coupon.lot_id;

    v_chain_conf := private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.id);
    if v_chain_conf
       and not public.has_workspace_permission(p_ws_id, p_actor_id, 'delete_confidential_transactions') then
      raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
    end if;

    -- Finding 7: block voiding a received coupon that was netted by a settled disposal on this lot or any descendant
    if v_coupon.status = 'received' and exists (
      with recursive descendants as (
        select v_lot.id as lot_id
        union all
        select c.id from private.finance_instrument_lots c
        join descendants d on c.parent_lot_id = d.lot_id
        where c.ws_id = p_ws_id
      )
      select 1
      from private.finance_instrument_disposals disp
      join descendants dec on dec.lot_id = disp.lot_id
      where disp.ws_id = p_ws_id
        and disp.status = 'settled'
        and disp.disposal_date >= v_coupon.pay_date
    ) then
      raise exception using
        errcode = '55000',
        message = 'Cannot void coupon netted by a settled disposal; void the disposal first';
    end if;

    -- Finding 2: delete ONLY postings created by the instrument; leave borrowed ('linked') postings intact
    select array_agg(transaction_id) into v_tx_ids
    from private.finance_instrument_transactions
    where ws_id = p_ws_id and coupon_id = v_coupon.id and ownership = 'created';

    delete from private.finance_instrument_transactions
    where ws_id = p_ws_id and coupon_id = v_coupon.id;

    update private.finance_instrument_coupons
       set status = 'void', transaction_id = null
     where ws_id = p_ws_id and id = v_coupon.id
     returning * into v_coupon;

    if v_tx_ids is not null then
      delete from public.wallet_transactions where id = any(v_tx_ids);
    end if;

    return jsonb_build_object('kind', 'coupon', 'id', v_coupon.id, 'status', v_coupon.status);

  else
    select * into v_disposal
    from private.finance_instrument_disposals
    where ws_id = p_ws_id and id = p_event_id;

    if not found then
      raise exception using errcode = 'P0002', message = 'Resource not found';
    end if;

    -- Lock full lot lineage (locks both parent lot AND child lot in deterministic id order) (Finding 8)
    perform private.finance_instrument_lock_lot_lineage(p_ws_id, v_disposal.lot_id);

    select * into v_disposal
    from private.finance_instrument_disposals
    where ws_id = p_ws_id and id = p_event_id
    for update;

    -- Finding 8: status guard prevents re-voiding an old voided disposal after resale
    if v_disposal.status <> 'settled' then
      raise exception using errcode = '55000', message = 'Disposal is already void';
    end if;

    select * into v_lot
    from private.finance_instrument_lots
    where ws_id = p_ws_id and id = v_disposal.lot_id;

    if v_lot.status <> 'sold' then
      raise exception using errcode = '55000', message = 'Lot is not in sold status';
    end if;

    v_chain_conf := private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.id);
    if v_chain_conf
       and not public.has_workspace_permission(p_ws_id, p_actor_id, 'delete_confidential_transactions') then
      raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
    end if;

    -- Finding 8: lock & verify child lot has no non-void disposals, coupons, descendants, or tx links
    if v_disposal.child_lot_id is not null then
      if exists (
        select 1 from private.finance_instrument_disposals
        where ws_id = p_ws_id and lot_id = v_disposal.child_lot_id and status <> 'void'
      ) then
        raise exception using errcode = '55000', message = 'Void child lot disposals before voiding parent disposal';
      end if;
      if exists (
        select 1 from private.finance_instrument_coupons
        where ws_id = p_ws_id and lot_id = v_disposal.child_lot_id and status <> 'void'
      ) then
        raise exception using errcode = '55000', message = 'Void child lot coupons before voiding parent disposal';
      end if;
      if exists (
        select 1 from private.finance_instrument_lots
        where ws_id = p_ws_id and parent_lot_id = v_disposal.child_lot_id and status <> 'void'
      ) then
        raise exception using errcode = '55000', message = 'Void child lot descendants before voiding parent disposal';
      end if;
    end if;

    select array_agg(transaction_id) into v_tx_ids
    from private.finance_instrument_transactions
    where ws_id = p_ws_id and disposal_id = v_disposal.id and ownership = 'created';

    delete from private.finance_instrument_transactions
    where ws_id = p_ws_id and disposal_id = v_disposal.id;

    if v_tx_ids is not null then
      delete from public.workspace_wallet_transfers
      where from_transaction_id = any(v_tx_ids) or to_transaction_id = any(v_tx_ids);
      delete from public.wallet_transactions where id = any(v_tx_ids);
    end if;

    update private.finance_instrument_disposals
       set status = 'void'
     where ws_id = p_ws_id and id = v_disposal.id
     returning * into v_disposal;

    if v_disposal.child_lot_id is not null then
      update private.finance_instrument_lots
         set status = 'void', updated_at = now()
       where ws_id = p_ws_id and id = v_disposal.child_lot_id;
    end if;

    update private.finance_instrument_lots
       set status = 'holding', updated_at = now()
     where ws_id = p_ws_id and id = v_lot.id;

    return jsonb_build_object('kind', 'disposal', 'id', v_disposal.id, 'status', v_disposal.status);
  end if;
end;
$$;

revoke all on function private.void_finance_instrument_event(uuid, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function private.void_finance_instrument_event(uuid, uuid, text, uuid)
  to service_role;

commit;
