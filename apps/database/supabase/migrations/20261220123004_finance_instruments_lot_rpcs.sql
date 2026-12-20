-- GH-1681: Finance instruments lot creation, coupon recording, review, and update RPCs.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Helper (Finding 2): validate & lock a borrowed wallet_transaction before linking it.
create function private.finance_instrument_validate_borrowed_tx(
  p_ws_id uuid,
  p_actor_id uuid,
  p_tx_id uuid,
  p_lot_is_confidential boolean
) returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_tx record;
  v_win timestamptz;
  v_tx_any_conf boolean;
  v_tx_all_conf boolean;
begin
  select wt.id, wt.wallet_id, wt.taken_at,
         coalesce(wt.is_amount_confidential, false) as is_amount_confidential,
         coalesce(wt.is_description_confidential, false) as is_description_confidential,
         coalesce(wt.is_category_confidential, false) as is_category_confidential,
         w.ws_id as wallet_ws_id
    into v_tx
  from public.wallet_transactions wt
  join private.workspace_wallets w on w.id = wt.wallet_id
  where wt.id = p_tx_id
  for update of wt;

  if not found or v_tx.wallet_ws_id <> p_ws_id then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  v_win := private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, v_tx.wallet_id);
  if v_win is null or v_tx.taken_at < v_win then
    raise exception using errcode = '42501', message = 'Insufficient permissions for linked wallet';
  end if;

  v_tx_any_conf := v_tx.is_amount_confidential or v_tx.is_description_confidential or v_tx.is_category_confidential;
  v_tx_all_conf := v_tx.is_amount_confidential and v_tx.is_description_confidential and v_tx.is_category_confidential;

  if v_tx_any_conf and (
    not public.has_workspace_permission(p_ws_id, p_actor_id, 'view_confidential_amount')
    or not public.has_workspace_permission(p_ws_id, p_actor_id, 'update_confidential_transactions')
  ) then
    raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
  end if;

  if p_lot_is_confidential and not v_tx_all_conf then
    raise exception using errcode = '22023', message = 'Confidential lot requires fully confidential linked transaction';
  end if;
  if not p_lot_is_confidential and v_tx_any_conf then
    raise exception using errcode = '22023', message = 'Non-confidential lot cannot link a confidential transaction';
  end if;

  return v_tx.wallet_id;
end;
$$;

revoke all on function private.finance_instrument_validate_borrowed_tx(uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_validate_borrowed_tx(uuid, uuid, uuid, boolean)
  to service_role;

-- Create an instrument lot (serialized idempotency on p_id, FOR SHARE lock on rate table,
-- pinned tier_index, confidential perms & masking, borrowed vs created link ownership)
create function private.create_finance_instrument_lot(
  p_ws_id uuid,
  p_actor_id uuid,
  p_id uuid,
  p_product_id uuid,
  p_quantity integer,
  p_purchase_date date,
  p_rate_table_id uuid default null,
  p_series_id uuid default null,
  p_underlying_series text default null,
  p_coupon_anchor_date date default null,
  p_seller_name text default null,
  p_bank_reference text default null,
  p_is_confidential boolean default false,
  p_funding_wallet_id uuid default null,
  p_link_from_transaction_id uuid default null,
  p_link_to_transaction_id uuid default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_fingerprint text;
  v_existing private.finance_instrument_lots%rowtype;
  v_product private.finance_instrument_products%rowtype;
  v_rate_table_id uuid;
  v_tier_index smallint;
  v_principal_num numeric;
  v_principal bigint;
  v_lot private.finance_instrument_lots%rowtype;
  v_tx_out_id uuid;
  v_tx_in_id uuid;
  v_can_view_conf boolean;
  v_desc text;
  v_snapshot jsonb;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if p_id is null then
    raise exception using errcode = '22023', message = 'Client-generated id is required';
  end if;

  if p_is_confidential
     and not public.has_workspace_permission(p_ws_id, p_actor_id, 'create_confidential_transactions') then
    raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
  end if;

  if p_quantity is null or p_quantity < 1 or p_quantity > 100000 then
    raise exception using errcode = '22023', message = 'Quantity must be between 1 and 100000';
  end if;

  v_can_view_conf := public.has_workspace_permission(p_ws_id, p_actor_id, 'view_confidential_amount');

  v_fingerprint := jsonb_build_object(
    'product_id', p_product_id,
    'quantity', p_quantity,
    'purchase_date', p_purchase_date,
    'rate_table_id', p_rate_table_id,
    'series_id', p_series_id,
    'underlying_series', p_underlying_series,
    'coupon_anchor_date', p_coupon_anchor_date,
    'seller_name', p_seller_name,
    'bank_reference', p_bank_reference,
    'is_confidential', p_is_confidential,
    'funding_wallet_id', p_funding_wallet_id,
    'link_from_transaction_id', p_link_from_transaction_id,
    'link_to_transaction_id', p_link_to_transaction_id
  )::text;

  -- Serialize same-key concurrent creations (Finding 19)
  perform pg_advisory_xact_lock(hashtext('finance_instrument_lot_create'), hashtext(p_id::text));

  select * into v_existing
  from private.finance_instrument_lots
  where id = p_id;

  if found then
    if v_existing.ws_id = p_ws_id and v_existing.idempotency_fingerprint = v_fingerprint then
      if v_existing.is_confidential
         and not public.has_workspace_permission(p_ws_id, p_actor_id, 'create_confidential_transactions') then
        raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
      end if;
      return private.finance_instrument_mask_lot_response(
        coalesce(v_existing.idempotency_snapshot, to_jsonb(v_existing)),
        private.finance_instrument_lot_chain_confidential(p_ws_id, v_existing.id),
        v_can_view_conf,
        true
      );
    end if;
    raise exception using errcode = 'P0409', message = 'Idempotency key conflict';
  end if;

  select * into v_product
  from private.finance_instrument_products
  where ws_id = p_ws_id and id = p_product_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if p_series_id is not null and not exists (
    select 1 from private.finance_instrument_series
    where ws_id = p_ws_id and id = p_series_id and product_id = p_product_id
  ) then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if p_rate_table_id is not null then
    select id into v_rate_table_id
    from private.finance_rate_tables
    where ws_id = p_ws_id and id = p_rate_table_id and product_id = p_product_id
    for share;
  else
    select id into v_rate_table_id
    from private.finance_rate_tables
    where ws_id = p_ws_id
      and product_id = p_product_id
      and status in ('active', 'superseded')
      and effective_from <= p_purchase_date
      and (effective_to is null or effective_to >= p_purchase_date)
    order by version desc
    limit 1
    for share;
  end if;

  if v_rate_table_id is null then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  v_principal_num := p_quantity::numeric * v_product.face_value::numeric;
  if v_principal_num <= 0 or v_principal_num > 9007199254740991::numeric then
    raise exception using errcode = '22003', message = 'Lot principal exceeds safe integer bounds';
  end if;
  v_principal := v_principal_num::bigint;

  select tier_index into v_tier_index
  from private.finance_rate_table_tiers
  where ws_id = p_ws_id
    and table_id = v_rate_table_id
    and v_principal >= min_amount
    and (max_amount is null or v_principal <= max_amount)
  order by tier_index asc
  limit 1;

  if v_tier_index is null then
    raise exception using errcode = '22023', message = 'No matching rate table tier for lot principal';
  end if;

  insert into private.finance_instrument_lots (
    id, ws_id, product_id, series_id, rate_table_id, tier_index,
    quantity, face_value, purchase_date, underlying_series,
    coupon_anchor_date, seller_name, bank_reference, is_confidential,
    idempotency_fingerprint, created_by
  ) values (
    p_id, p_ws_id, p_product_id, p_series_id, v_rate_table_id, v_tier_index,
    p_quantity, v_product.face_value, p_purchase_date, p_underlying_series,
    p_coupon_anchor_date, p_seller_name, p_bank_reference, p_is_confidential,
    v_fingerprint, p_actor_id
  ) returning * into v_lot;

  v_snapshot := to_jsonb(v_lot) - 'idempotency_fingerprint' - 'idempotency_snapshot';
  update private.finance_instrument_lots
     set idempotency_snapshot = v_snapshot
   where ws_id = p_ws_id and id = v_lot.id;

  if p_funding_wallet_id is not null then
    if not exists (
      select 1 from private.workspace_wallets
      where ws_id = p_ws_id and id = p_funding_wallet_id
    ) then
      raise exception using errcode = 'P0002', message = 'Resource not found';
    end if;
    if p_funding_wallet_id = v_product.holding_wallet_id then
      raise exception using errcode = '22023', message = 'Funding wallet must differ from holding wallet';
    end if;

    v_desc := case
      when p_is_confidential then format('Purchase %s', v_product.product_name)
      else format('Purchase %s (%s certs)', v_product.product_name, p_quantity)
    end;

    insert into public.wallet_transactions (
      amount, description, taken_at, wallet_id, platform_creator_id, report_opt_in,
      is_amount_confidential, is_description_confidential, is_category_confidential
    ) values (
      -v_principal, v_desc, p_purchase_date::timestamptz, p_funding_wallet_id, p_actor_id, true,
      p_is_confidential, p_is_confidential, p_is_confidential
    ) returning id into v_tx_out_id;

    insert into public.wallet_transactions (
      amount, description, taken_at, wallet_id, platform_creator_id, report_opt_in,
      is_amount_confidential, is_description_confidential, is_category_confidential
    ) values (
      v_principal, v_desc, p_purchase_date::timestamptz, v_product.holding_wallet_id, p_actor_id, true,
      p_is_confidential, p_is_confidential, p_is_confidential
    ) returning id into v_tx_in_id;

    insert into public.workspace_wallet_transfers (from_transaction_id, to_transaction_id)
    values (v_tx_out_id, v_tx_in_id);

    insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role, ownership)
    values
      (p_ws_id, v_lot.id, v_tx_out_id, 'purchase_out', 'created'),
      (p_ws_id, v_lot.id, v_tx_in_id, 'purchase_in', 'created');
  elsif p_link_from_transaction_id is not null or p_link_to_transaction_id is not null then
    if p_link_from_transaction_id is not null then
      perform private.finance_instrument_validate_borrowed_tx(p_ws_id, p_actor_id, p_link_from_transaction_id, p_is_confidential);
      insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role, ownership)
      values (p_ws_id, v_lot.id, p_link_from_transaction_id, 'purchase_out', 'linked');
    end if;
    if p_link_to_transaction_id is not null then
      perform private.finance_instrument_validate_borrowed_tx(p_ws_id, p_actor_id, p_link_to_transaction_id, p_is_confidential);
      insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role, ownership)
      values (p_ws_id, v_lot.id, p_link_to_transaction_id, 'purchase_in', 'linked');
    end if;
  end if;

  return private.finance_instrument_mask_lot_response(v_snapshot, p_is_confidential, v_can_view_conf, false);
end;
$$;

revoke all on function private.create_finance_instrument_lot(
  uuid, uuid, uuid, uuid, integer, date, uuid, uuid, text, date, text, text, boolean, uuid, uuid, uuid
) from public, anon, authenticated;
grant execute on function private.create_finance_instrument_lot(
  uuid, uuid, uuid, uuid, integer, date, uuid, uuid, text, date, text, text, boolean, uuid, uuid, uuid
) to service_role;

-- Record a coupon per certificate (serialized idempotency, lineage lock blocking settled disposals,
-- borrowed link validation, confidential description & response masking)
create function private.record_finance_instrument_coupon(
  p_ws_id uuid,
  p_actor_id uuid,
  p_id uuid,
  p_lot_id uuid,
  p_pay_date date,
  p_amount_per_certificate bigint,
  p_receiving_wallet_id uuid default null,
  p_source text default 'manual',
  p_status text default 'received',
  p_receipt_description text default null,
  p_link_transaction_id uuid default null,
  p_receipt_sequence smallint default 1
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_fingerprint text;
  v_existing private.finance_instrument_coupons%rowtype;
  v_lot private.finance_instrument_lots%rowtype;
  v_product private.finance_instrument_products%rowtype;
  v_amount_num numeric;
  v_amount bigint;
  v_final_status text;
  v_review_reason text;
  v_cat_id uuid;
  v_tx_id uuid;
  v_tx_ownership text := 'created';
  v_receiving_wallet_id uuid := p_receiving_wallet_id;
  v_coupon private.finance_instrument_coupons%rowtype;
  v_chain_conf boolean;
  v_can_view_conf boolean;
  v_snapshot jsonb;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if p_id is null then
    raise exception using errcode = '22023', message = 'Client-generated id is required';
  end if;

  if p_amount_per_certificate is null or p_amount_per_certificate < 0 then
    raise exception using errcode = '22023', message = 'amount_per_certificate must be non-negative';
  end if;

  if p_status not in ('projected', 'received', 'needs_review') then
    raise exception using errcode = '22023', message = 'Invalid coupon status';
  end if;

  v_can_view_conf := public.has_workspace_permission(p_ws_id, p_actor_id, 'view_confidential_amount');

  v_fingerprint := jsonb_build_object(
    'lot_id', p_lot_id,
    'pay_date', p_pay_date,
    'amount_per_certificate', p_amount_per_certificate,
    'receiving_wallet_id', p_receiving_wallet_id,
    'source', p_source,
    'status', p_status,
    'receipt_description', p_receipt_description,
    'link_transaction_id', p_link_transaction_id,
    'receipt_sequence', p_receipt_sequence
  )::text;

  -- Serialize same-key concurrent creations (Finding 19)
  perform pg_advisory_xact_lock(hashtext('finance_instrument_coupon_record'), hashtext(p_id::text));

  select * into v_existing
  from private.finance_instrument_coupons
  where id = p_id;

  if found then
    if v_existing.ws_id = p_ws_id and v_existing.idempotency_fingerprint = v_fingerprint then
      v_chain_conf := private.finance_instrument_lot_chain_confidential(p_ws_id, v_existing.lot_id);
      if v_chain_conf
         and not public.has_workspace_permission(p_ws_id, p_actor_id, 'create_confidential_transactions') then
        raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
      end if;
      return private.finance_instrument_mask_coupon_response(
        coalesce(v_existing.idempotency_snapshot, to_jsonb(v_existing)),
        v_chain_conf,
        v_can_view_conf,
        true
      );
    end if;
    raise exception using errcode = 'P0409', message = 'Idempotency key conflict';
  end if;

  -- Serialize against disposals and voids on this lot lineage (Finding 7)
  perform private.finance_instrument_lock_lot_lineage(p_ws_id, p_lot_id);

  select * into v_lot
  from private.finance_instrument_lots
  where ws_id = p_ws_id and id = p_lot_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if v_lot.status = 'void' then
    raise exception using errcode = '55000', message = 'Cannot record coupon on a void lot';
  end if;

  -- Block recording or backdating a coupon that affects a settled disposal (Finding 7)
  if v_lot.status <> 'holding' or exists (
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
      and disp.disposal_date >= p_pay_date
  ) then
    raise exception using
      errcode = '55000',
      message = 'Cannot record coupon affecting a settled disposal; void the disposal first';
  end if;

  v_chain_conf := private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.id);
  if v_chain_conf
     and not public.has_workspace_permission(p_ws_id, p_actor_id, 'create_confidential_transactions') then
    raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
  end if;

  if p_pay_date < v_lot.purchase_date then
    raise exception using errcode = '22023', message = 'Coupon pay_date cannot precede lot purchase_date';
  end if;

  select * into v_product
  from private.finance_instrument_products
  where ws_id = p_ws_id and id = v_lot.product_id;

  v_amount_num := p_amount_per_certificate::numeric * v_lot.quantity::numeric;
  if v_amount_num < 0 or v_amount_num > 9007199254740991::numeric then
    raise exception using errcode = '22003', message = 'Coupon total exceeds safe integer bounds';
  end if;
  v_amount := v_amount_num::bigint;

  v_final_status := p_status;
  v_review_reason := null;
  -- O1 same-day buy-plus-coupon ambiguity: never auto-assign receipts on purchase_date
  if p_pay_date = v_lot.purchase_date
     and v_product.coupon_record_rule = 'strictly_after_purchase'
     and p_status = 'received'
     and p_source = 'receipt' then
    v_final_status := 'needs_review';
    v_review_reason := 'same_day_purchase_coupon_ambiguous';
  end if;

  if p_receiving_wallet_id is not null and not exists (
    select 1 from private.workspace_wallets
    where ws_id = p_ws_id and id = p_receiving_wallet_id
  ) then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if v_final_status = 'received' and p_receiving_wallet_id is not null and p_link_transaction_id is null then
    v_cat_id := private.finance_instrument_ensure_interest_category(p_ws_id);
    insert into public.wallet_transactions (
      amount, category_id, description, taken_at, wallet_id, platform_creator_id, report_opt_in,
      is_amount_confidential, is_description_confidential, is_category_confidential
    ) values (
      v_amount,
      v_cat_id,
      case
        when v_chain_conf then format('Coupon %s', v_product.product_name)
        else coalesce(nullif(btrim(p_receipt_description), ''), format('Coupon %s (%s certs)', v_product.product_name, v_lot.quantity))
      end,
      p_pay_date::timestamptz,
      p_receiving_wallet_id,
      p_actor_id,
      true,
      v_chain_conf,
      v_chain_conf,
      v_chain_conf
    ) returning id into v_tx_id;
    v_tx_ownership := 'created';
  elsif v_final_status = 'received' and p_link_transaction_id is not null then
    v_tx_id := private.finance_instrument_validate_borrowed_tx(p_ws_id, p_actor_id, p_link_transaction_id, v_chain_conf);
    if p_receiving_wallet_id is not null and p_receiving_wallet_id <> v_tx_id then
      raise exception using errcode = '22023', message = 'Linked transaction wallet does not match receiving wallet';
    end if;
    v_receiving_wallet_id := v_tx_id;
    v_tx_id := p_link_transaction_id;
    v_tx_ownership := 'linked';
  end if;

  insert into private.finance_instrument_coupons (
    id, ws_id, lot_id, pay_date, receipt_sequence, quantity_held,
    amount_per_certificate, amount, status, source, review_reason,
    receipt_description, receiving_wallet_id, transaction_id,
    idempotency_fingerprint, created_by
  ) values (
    p_id, p_ws_id, p_lot_id, p_pay_date, p_receipt_sequence, v_lot.quantity,
    p_amount_per_certificate, v_amount, v_final_status, p_source, v_review_reason,
    p_receipt_description, v_receiving_wallet_id, v_tx_id,
    v_fingerprint, p_actor_id
  ) returning * into v_coupon;

  v_snapshot := to_jsonb(v_coupon) - 'idempotency_fingerprint' - 'idempotency_snapshot';
  update private.finance_instrument_coupons
     set idempotency_snapshot = v_snapshot
   where ws_id = p_ws_id and id = v_coupon.id;

  if v_tx_id is not null then
    insert into private.finance_instrument_transactions (ws_id, coupon_id, transaction_id, role, ownership)
    values (p_ws_id, v_coupon.id, v_tx_id, 'coupon', v_tx_ownership);
  end if;

  return private.finance_instrument_mask_coupon_response(v_snapshot, v_chain_conf, v_can_view_conf, false);
end;
$$;

revoke all on function private.record_finance_instrument_coupon(
  uuid, uuid, uuid, uuid, date, bigint, uuid, text, text, text, uuid, smallint
) from public, anon, authenticated;
grant execute on function private.record_finance_instrument_coupon(
  uuid, uuid, uuid, uuid, date, bigint, uuid, text, text, text, uuid, smallint
) to service_role;

-- Resolve a same-day buy+coupon ambiguity review row (confirm received or dismiss as void)
create function private.resolve_finance_instrument_coupon_review(
  p_ws_id uuid,
  p_actor_id uuid,
  p_coupon_id uuid,
  p_decision text,
  p_receiving_wallet_id uuid default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_coupon private.finance_instrument_coupons%rowtype;
  v_lot private.finance_instrument_lots%rowtype;
  v_product private.finance_instrument_products%rowtype;
  v_wallet_id uuid;
  v_cat_id uuid;
  v_tx_id uuid;
  v_chain_conf boolean;
  v_can_view_conf boolean;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if p_decision not in ('confirm_received', 'dismiss') then
    raise exception using errcode = '22023', message = 'Decision must be confirm_received or dismiss';
  end if;

  select * into v_coupon
  from private.finance_instrument_coupons
  where ws_id = p_ws_id and id = p_coupon_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  -- Lock lineage first, then coupon row, to serialize against disposals (Finding 7)
  perform private.finance_instrument_lock_lot_lineage(p_ws_id, v_coupon.lot_id);

  select * into v_coupon
  from private.finance_instrument_coupons
  where ws_id = p_ws_id and id = p_coupon_id
  for update;

  if v_coupon.status <> 'needs_review' then
    raise exception using errcode = '55000', message = 'Coupon is not awaiting review';
  end if;

  select * into v_lot
  from private.finance_instrument_lots
  where ws_id = p_ws_id and id = v_coupon.lot_id;

  v_chain_conf := private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.id);
  v_can_view_conf := public.has_workspace_permission(p_ws_id, p_actor_id, 'view_confidential_amount');

  if v_chain_conf
     and not public.has_workspace_permission(p_ws_id, p_actor_id, 'update_confidential_transactions') then
    raise exception using errcode = '42501', message = 'Insufficient permissions for confidential instruments';
  end if;

  if p_decision = 'dismiss' then
    update private.finance_instrument_coupons
       set status = 'void',
           review_reason = 'dismissed_same_day_review'
     where ws_id = p_ws_id and id = p_coupon_id
     returning * into v_coupon;
    return private.finance_instrument_mask_coupon_response(to_jsonb(v_coupon), v_chain_conf, v_can_view_conf, null);
  end if;

  -- Block confirming a coupon review that affects a settled disposal (Finding 7)
  if v_lot.status <> 'holding' or exists (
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
      message = 'Cannot confirm coupon review affecting a settled disposal; void the disposal first';
  end if;

  v_wallet_id := coalesce(p_receiving_wallet_id, v_coupon.receiving_wallet_id);
  if v_wallet_id is not null then
    if not exists (
      select 1 from private.workspace_wallets
      where ws_id = p_ws_id and id = v_wallet_id
    ) then
      raise exception using errcode = 'P0002', message = 'Resource not found';
    end if;
    select * into v_product from private.finance_instrument_products where ws_id = p_ws_id and id = v_lot.product_id;
    v_cat_id := private.finance_instrument_ensure_interest_category(p_ws_id);
    insert into public.wallet_transactions (
      amount, category_id, description, taken_at, wallet_id, platform_creator_id, report_opt_in,
      is_amount_confidential, is_description_confidential, is_category_confidential
    ) values (
      v_coupon.amount,
      v_cat_id,
      case
        when v_chain_conf then format('Coupon %s', v_product.product_name)
        else coalesce(nullif(btrim(v_coupon.receipt_description), ''), format('Coupon %s (%s certs)', v_product.product_name, v_coupon.quantity_held))
      end,
      v_coupon.pay_date::timestamptz,
      v_wallet_id,
      p_actor_id,
      true,
      v_chain_conf,
      v_chain_conf,
      v_chain_conf
    ) returning id into v_tx_id;
  end if;

  update private.finance_instrument_coupons
     set status = 'received',
         review_reason = null,
         receiving_wallet_id = v_wallet_id,
         transaction_id = coalesce(v_tx_id, transaction_id)
   where ws_id = p_ws_id and id = p_coupon_id
   returning * into v_coupon;

  if v_tx_id is not null then
    insert into private.finance_instrument_transactions (ws_id, coupon_id, transaction_id, role, ownership)
    values (p_ws_id, v_coupon.id, v_tx_id, 'coupon', 'created');
  end if;

  return private.finance_instrument_mask_coupon_response(to_jsonb(v_coupon), v_chain_conf, v_can_view_conf, null);
end;
$$;

revoke all on function private.resolve_finance_instrument_coupon_review(uuid, uuid, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function private.resolve_finance_instrument_coupon_review(uuid, uuid, uuid, text, uuid)
  to service_role;

commit;
