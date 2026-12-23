-- Finance instruments, 2 of 2: a new lot may name the price paid and the tier.
-- Both are optional. Without them a lot keeps its face value and calculated tier,
-- and callers built for the earlier schema keep working. Each function is its
-- newest definition with only the lines about the price and the tier changed.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Stop before changing anything when part 1 is missing, or when a function to be
-- replaced is not the version this was written from.
-- tuturuuu: reviewed(dynamic-sql-review): read-only catalog check that raises or does nothing; static SQL, no EXECUTE, no GRANT or REVOKE.
do $base$
declare
  v_changed text;
begin
  select string_agg(e.name, ', ' order by e.name) into v_changed
  from (values
    ('create_finance_instrument_lot', 'a812419987f7543685f8d39c5cbeba4d'),
    ('read_finance_instruments_portfolio', 'a70d44a134bf647625fd3dd3066724f1'),
    ('trg_finance_instrument_tx_ws_guard', '5a418867e03406b072ff8ce3d1d4b090'),
    ('trg_finance_instrument_lot_guard', 'ee57a8ecf8cd879ab492f1c0943220c1'),
    ('finance_instrument_mask_lot_response', '4e58af23568d5976dbd9ed8c8cecc6f1'),
    ('dispose_finance_instrument_lot', 'fc327c8ee387e4a099fd885ad2055dc9')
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

-- Two more optional arguments need a new signature. The old one is dropped in the
-- same transaction, so a call without them finds exactly one function.
drop function private.create_finance_instrument_lot(
  uuid, uuid, uuid, uuid, integer, date, uuid, uuid, text, date, text, text, boolean, uuid, uuid, uuid
);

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
  p_link_to_transaction_id uuid default null,
  p_price_paid bigint default null,
  p_tier_index integer default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_request jsonb;
  v_fingerprint text;
  v_existing private.finance_instrument_lots%rowtype;
  v_product private.finance_instrument_products%rowtype;
  v_rate_table_id uuid;
  v_tier_index smallint;
  v_tier_is_manual boolean := false;
  v_price_per_certificate bigint;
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

  -- Every certificate of a lot has the same price, so a sale of one certificate
  -- and a sale of the rest always add up to what was paid.
  if p_price_paid is not null then
    if p_price_paid < p_quantity then
      raise exception using errcode = '22023', message = 'Price paid must be at least 1 for each certificate';
    end if;
    if p_price_paid % p_quantity <> 0 then
      raise exception using
        errcode = '22023',
        message = 'Price paid must divide evenly by the quantity; enter certificates with different prices as separate lots';
    end if;
    v_price_per_certificate := p_price_paid / p_quantity;
  end if;

  v_can_view_conf := public.has_workspace_permission(p_ws_id, p_actor_id, 'view_confidential_amount');

  v_request := jsonb_build_object(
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
  );
  -- Named only when given: a retry of an entry made before these two existed
  -- must still be recognised.
  v_fingerprint := (v_request || jsonb_strip_nulls(jsonb_build_object(
    'price_paid', p_price_paid,
    'tier_index', p_tier_index
  )))::text;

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

  v_principal_num := coalesce(
    p_price_paid::numeric,
    p_quantity::numeric * v_product.face_value::numeric
  );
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

  -- The bank's screen decides. A tier somebody chose is kept, and marked when
  -- the amount paid would have given another one.
  if p_tier_index is not null then
    if not exists (
      select 1 from private.finance_rate_table_tiers
      where ws_id = p_ws_id
        and table_id = v_rate_table_id
        and tier_index = p_tier_index
    ) then
      raise exception using errcode = '22023', message = 'Rate table has no such tier';
    end if;
    v_tier_is_manual := p_tier_index is distinct from v_tier_index::integer;
    v_tier_index := p_tier_index::smallint;
  end if;

  if v_tier_index is null then
    raise exception using errcode = '22023', message = 'No matching rate table tier for lot principal';
  end if;

  insert into private.finance_instrument_lots (
    id, ws_id, product_id, series_id, rate_table_id, tier_index,
    quantity, face_value, price_per_certificate, tier_is_manual,
    purchase_date, underlying_series,
    coupon_anchor_date, seller_name, bank_reference, is_confidential,
    idempotency_fingerprint, created_by
  ) values (
    p_id, p_ws_id, p_product_id, p_series_id, v_rate_table_id, v_tier_index,
    p_quantity, v_product.face_value, v_price_per_certificate, v_tier_is_manual,
    p_purchase_date, p_underlying_series,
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
  uuid, uuid, uuid, uuid, integer, date, uuid, uuid, text, date, text, text, boolean, uuid, uuid, uuid, bigint, integer
)
  from public, anon, authenticated;
grant execute on function private.create_finance_instrument_lot(
  uuid, uuid, uuid, uuid, integer, date, uuid, uuid, text, date, text, text, boolean, uuid, uuid, uuid, bigint, integer
)
  to service_role;

-- The page and the calculations need the price and how the tier was set.
create or replace function private.read_finance_instruments_portfolio(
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
        'price_per_certificate', case when lot_flags.lot_redacted then null else l.price_per_certificate end,
        'tier_is_manual', case when lot_flags.lot_redacted then null else l.tier_is_manual end,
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

notify pgrst, 'reload schema';

commit;
