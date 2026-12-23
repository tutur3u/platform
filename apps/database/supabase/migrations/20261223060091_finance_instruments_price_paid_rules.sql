-- Finance instruments, 1 of 2: a lot can carry the price paid for each certificate
-- and a tier a person chose. Sales, purchase postings and guards follow them.
-- Nothing can store either value until part 2, so this changes no figure. Each
-- function is its newest definition with only the lines about the price changed.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Stop before changing anything when a function to be replaced is not the version
-- this was written from, so a later fix is never overwritten.
-- tuturuuu: reviewed(dynamic-sql-review): read-only catalog check that raises or does nothing; static SQL, no EXECUTE, no GRANT or REVOKE.
do $base$
declare
  v_changed text;
begin
  select string_agg(e.name, ', ' order by e.name) into v_changed
  from (values
    ('trg_finance_instrument_tx_ws_guard', '99421d3bc7630f54ba18424852f11f58'),
    ('trg_finance_instrument_lot_guard', '772e47c1cc20d145d74c79dc7e9e5476'),
    ('finance_instrument_mask_lot_response', '67e929bdb49b487ab50a0a76ddbb37d7'),
    ('dispose_finance_instrument_lot', '2aba6bfb930ce922a9cd00532994db72')
  ) as e (name, body_md5)
  where (
    select count(*) = 1 and bool_and(md5(p.prosrc) = e.body_md5)
    from pg_proc p
    where p.pronamespace = to_regnamespace('private') and p.proname = e.name
  ) is not true;

  if v_changed is not null then
    raise exception using
      errcode = '55000',
      message = 'Finance instrument functions differ from the expected version, so nothing was changed: ' || v_changed;
  end if;
end;
$base$;

alter table private.finance_instrument_lots
  add column price_per_certificate bigint
    check (price_per_certificate > 0 and price_per_certificate <= 100000000000000),
  add column tier_is_manual boolean not null default false;

comment on column private.finance_instrument_lots.price_per_certificate is
  'What one certificate of this lot cost. Null means it was bought at face value.';
comment on column private.finance_instrument_lots.tier_is_manual is
  'True when a person chose a tier other than the one the amount paid would give.';

-- A purchase posting must be for what the lot cost.
create or replace function private.trg_finance_instrument_tx_ws_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_tx record;
  v_lot_id uuid;
  v_lot private.finance_instrument_lots%rowtype;
  v_product private.finance_instrument_products%rowtype;
  v_coupon private.finance_instrument_coupons%rowtype;
  v_disposal private.finance_instrument_disposals%rowtype;
  v_lot_principal numeric;
  v_tx_any_conf boolean;
  v_tx_all_conf boolean;
begin
  select wt.id, wt.wallet_id, wt.amount,
         coalesce(wt.is_amount_confidential, false) as is_amount_confidential,
         coalesce(wt.is_description_confidential, false) as is_description_confidential,
         coalesce(wt.is_category_confidential, false) as is_category_confidential,
         w.ws_id as wallet_ws_id
    into v_tx
  from public.wallet_transactions wt
  join private.workspace_wallets w on w.id = wt.wallet_id
  where wt.id = new.transaction_id
  for update of wt;

  if not found or v_tx.wallet_ws_id <> new.ws_id then
    raise exception using
      errcode = 'P0002',
      message = 'Resource not found';
  end if;

  v_lot_id := new.lot_id;
  if v_lot_id is null and new.coupon_id is not null then
    select * into v_coupon
    from private.finance_instrument_coupons
    where ws_id = new.ws_id and id = new.coupon_id;
    v_lot_id := v_coupon.lot_id;
  elsif v_lot_id is null and new.disposal_id is not null then
    select * into v_disposal
    from private.finance_instrument_disposals
    where ws_id = new.ws_id and id = new.disposal_id;
    v_lot_id := v_disposal.lot_id;
  end if;

  select * into v_lot
  from private.finance_instrument_lots
  where ws_id = new.ws_id and id = v_lot_id;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'Resource not found';
  end if;

  select * into v_product
  from private.finance_instrument_products
  where ws_id = new.ws_id and id = v_lot.product_id;

  v_tx_any_conf := v_tx.is_amount_confidential or v_tx.is_description_confidential or v_tx.is_category_confidential;
  v_tx_all_conf := v_tx.is_amount_confidential and v_tx.is_description_confidential and v_tx.is_category_confidential;

  if private.finance_instrument_lot_chain_confidential(new.ws_id, v_lot.id) then
    if not v_tx_all_conf then
      raise exception using
        errcode = '22023',
        message = 'Confidential lot requires fully confidential linked transaction';
    end if;
  elsif v_tx_any_conf then
    raise exception using
      errcode = '22023',
      message = 'Non-confidential lot cannot link a confidential transaction';
  end if;

  v_lot_principal := v_lot.quantity::numeric
    * coalesce(v_lot.price_per_certificate, v_lot.face_value)::numeric;
  if new.role = 'purchase_in' then
    if v_tx.wallet_id <> v_product.holding_wallet_id or v_tx.amount <= 0 or v_tx.amount::numeric <> v_lot_principal then
      raise exception using errcode = '22023', message = 'Invalid purchase_in transaction leg';
    end if;
  elsif new.role = 'purchase_out' then
    if v_tx.wallet_id = v_product.holding_wallet_id or v_tx.amount >= 0 or v_tx.amount::numeric <> -v_lot_principal then
      raise exception using errcode = '22023', message = 'Invalid purchase_out transaction leg';
    end if;
  elsif new.role = 'coupon' then
    if new.coupon_id is null or v_tx.amount < 0
       or (v_coupon.receiving_wallet_id is not null and v_tx.wallet_id <> v_coupon.receiving_wallet_id) then
      raise exception using errcode = '22023', message = 'Invalid coupon transaction leg';
    end if;
  elsif new.role = 'sale_principal_out' then
    if new.disposal_id is null or v_tx.wallet_id <> v_product.holding_wallet_id
       or v_tx.amount >= 0 or v_tx.amount::numeric <> -v_disposal.principal_returned::numeric then
      raise exception using errcode = '22023', message = 'Invalid sale_principal_out transaction leg';
    end if;
  elsif new.role = 'sale_principal_in' then
    if new.disposal_id is null or v_tx.wallet_id = v_product.holding_wallet_id
       or v_tx.wallet_id <> v_disposal.receiving_wallet_id
       or v_tx.amount <= 0 or v_tx.amount::numeric <> v_disposal.principal_returned::numeric then
      raise exception using errcode = '22023', message = 'Invalid sale_principal_in transaction leg';
    end if;
  elsif new.role = 'sale_return' then
    if new.disposal_id is null or v_tx.wallet_id = v_product.holding_wallet_id
       or v_tx.wallet_id <> v_disposal.receiving_wallet_id or v_tx.amount = 0 then
      raise exception using errcode = '22023', message = 'Invalid sale_return transaction leg';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_tx_ws_guard()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_tx_ws_guard()
  to service_role;

-- The price paid and how the tier was set are fixed with the lot, like its quantity.
create or replace function private.trg_finance_instrument_lot_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.workspaces where id = old.ws_id) then
      return old;
    end if;
    if exists (
      select 1 from private.finance_instrument_disposals
      where ws_id = old.ws_id and (lot_id = old.id or child_lot_id = old.id)
    ) or exists (
      select 1 from private.finance_instrument_transactions
      where ws_id = old.ws_id and lot_id = old.id
    ) or exists (
      select 1 from private.finance_instrument_lots
      where ws_id = old.ws_id and parent_lot_id = old.id
    ) then
      raise exception using
        errcode = '23503',
        message = format('Instrument lot %s has linked disposals, child lots, or transactions and cannot be deleted', old.id);
    end if;
    return old;
  end if;

  if new.ws_id <> old.ws_id
     or new.product_id <> old.product_id
     or new.rate_table_id <> old.rate_table_id
     or new.tier_index <> old.tier_index
     or new.face_value <> old.face_value
     or new.price_per_certificate is distinct from old.price_per_certificate
     or new.tier_is_manual <> old.tier_is_manual
     or new.purchase_date <> old.purchase_date
     or new.quantity <> old.quantity
     or new.parent_lot_id is distinct from old.parent_lot_id then
    raise exception using
      errcode = '55000',
      message = 'Pinned lot fields (rate table, tier, quantity, face value, price paid, purchase date) are write-once';
  end if;

  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_lot_guard()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_lot_guard()
  to service_role;

-- Both new values are hidden with the other amounts of a confidential lot.
create or replace function private.finance_instrument_mask_lot_response(
  p_row jsonb,
  p_is_confidential boolean,
  p_can_view_conf boolean,
  p_replay boolean default null
) returns jsonb
language plpgsql
immutable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_redacted boolean := coalesce(p_is_confidential, false) and not coalesce(p_can_view_conf, false);
  v_out jsonb;
begin
  v_out := jsonb_build_object(
    'id', p_row->'id',
    'ws_id', p_row->'ws_id',
    'product_id', p_row->'product_id',
    'series_id', p_row->'series_id',
    'rate_table_id', case when v_redacted then 'null'::jsonb else p_row->'rate_table_id' end,
    'tier_index', case when v_redacted then 'null'::jsonb else p_row->'tier_index' end,
    'quantity', case when v_redacted then 'null'::jsonb else p_row->'quantity' end,
    'face_value', case when v_redacted then 'null'::jsonb else p_row->'face_value' end,
    'price_per_certificate', case when v_redacted then 'null'::jsonb else p_row->'price_per_certificate' end,
    'tier_is_manual', case when v_redacted then 'null'::jsonb else p_row->'tier_is_manual' end,
    'purchase_date', p_row->'purchase_date',
    'underlying_series', p_row->'underlying_series',
    'coupon_anchor_date', p_row->'coupon_anchor_date',
    'seller_name', case when v_redacted then 'null'::jsonb else p_row->'seller_name' end,
    'bank_reference', case when v_redacted then 'null'::jsonb else p_row->'bank_reference' end,
    'is_confidential', to_jsonb(coalesce(p_is_confidential, false)),
    'is_redacted', to_jsonb(v_redacted),
    'parent_lot_id', p_row->'parent_lot_id',
    'status', p_row->'status',
    'created_at', p_row->'created_at',
    'updated_at', p_row->'updated_at'
  );
  if p_replay is not null then
    v_out := v_out || jsonb_build_object('idempotent_replay', p_replay);
  end if;
  return v_out;
end;
$$;

revoke all on function private.finance_instrument_mask_lot_response(jsonb, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_mask_lot_response(jsonb, boolean, boolean, boolean)
  to service_role;

-- Principal and return follow the price of one certificate. Rounding stays per
-- certificate, then added up.
create or replace function private.dispose_finance_instrument_lot(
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
  v_cert_price numeric;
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

  -- What one certificate cost: the bank pays its return on this amount.
  v_cert_price := coalesce(v_lot.price_per_certificate, v_lot.face_value)::numeric;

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

    -- Exact half-up integer arithmetic matching S1 round_half_up(price * rate_bp * days / (10000 * 365)) (Finding 9)
    v_rate_bp := round(v_applied_rate * 100)::bigint;
    v_cert_return := trunc(
      (2::numeric * v_cert_price * v_rate_bp::numeric * v_days_held::numeric + 3650000::numeric)
      / (2::numeric * 3650000::numeric)
    )::bigint;
  end if;

  v_principal_num := p_quantity::numeric * v_cert_price;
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
      quantity, face_value, price_per_certificate, tier_is_manual,
      purchase_date, underlying_series,
      coupon_anchor_date, seller_name, bank_reference, is_confidential,
      parent_lot_id, status, created_by
    ) values (
      p_ws_id, v_lot.product_id, v_lot.series_id, v_lot.rate_table_id, v_lot.tier_index,
      v_lot.quantity - p_quantity, v_lot.face_value, v_lot.price_per_certificate, v_lot.tier_is_manual,
      v_lot.purchase_date, v_lot.underlying_series,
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
)
  from public, anon, authenticated;
grant execute on function private.dispose_finance_instrument_lot(
  uuid, uuid, uuid, uuid, date, integer, text, uuid, bigint, boolean, text
)
  to service_role;

commit;
