-- GH-1681: Finance instruments guard and immutability triggers (§11.3, §11.6, §11.10).

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- =========================================================================
-- Guard and immutability triggers (§11.3, §11.6, §11.10)
-- =========================================================================

create function private.finance_instrument_lot_chain_confidential(
  p_ws_id uuid,
  p_lot_id uuid
) returns boolean
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  with recursive ancestry as (
    select id, parent_lot_id, is_confidential
    from private.finance_instrument_lots
    where ws_id = p_ws_id and id = p_lot_id
    union all
    select p.id, p.parent_lot_id, p.is_confidential
    from private.finance_instrument_lots p
    join ancestry a on a.parent_lot_id = p.id
    where p.ws_id = p_ws_id
  )
  select coalesce(bool_or(is_confidential), false) from ancestry;
$$;

revoke all on function private.finance_instrument_lot_chain_confidential(uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_lot_chain_confidential(uuid, uuid)
  to service_role;

-- Guard 1 (§11.3, Finding 2): lock linked wallet_transaction FOR UPDATE, verify workspace,
-- enforce confidentiality parity with owning lot, and validate leg wallet/sign by role.
create function private.trg_finance_instrument_tx_ws_guard()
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

  v_lot_principal := v_lot.quantity::numeric * v_lot.face_value::numeric;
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

create trigger finance_instrument_tx_ws_guard_tr
  before insert or update on private.finance_instrument_transactions
  for each row execute function private.trg_finance_instrument_tx_ws_guard();

-- Guard 2 (§11.6): rate-table header immutability when used by any lot,
-- explicitly allowing the 3 approved exceptions:
--   (a) activate_finance_rate_table updating effective_to and status
--   (b) user deletion setting created_by to null
--   (c) workspace deletion cascade
create function private.trg_finance_rate_table_immutability()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_in_use boolean;
begin
  -- Exception (c): workspace deletion cascade
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.workspaces where id = old.ws_id) then
      return old;
    end if;
  end if;

  select exists (
    select 1
    from private.finance_instrument_lots
    where ws_id = old.ws_id
      and rate_table_id = old.id
  ) into v_in_use;

  if not v_in_use then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    raise exception using
      errcode = '55000',
      message = 'Rate table is in use by one or more lots and cannot be deleted';
  end if;

  -- Exception (b): user deletion setting created_by -> null only
  if old.created_by is not null
     and new.created_by is null
     and new.id = old.id
     and new.ws_id = old.ws_id
     and new.product_id = old.product_id
     and new.version = old.version
     and new.effective_from = old.effective_from
     and new.effective_to is not distinct from old.effective_to
     and new.status = old.status
     and new.source = old.source
     and new.note is not distinct from old.note
     and new.created_at = old.created_at then
    return new;
  end if;

  -- Exception (a): activate_finance_rate_table closing/superseding effective_to & status only
  if new.id = old.id
     and new.ws_id = old.ws_id
     and new.product_id = old.product_id
     and new.version = old.version
     and new.effective_from = old.effective_from
     and new.source = old.source
     and new.note is not distinct from old.note
     and new.created_by is not distinct from old.created_by
     and new.created_at = old.created_at
     and new.status in ('active', 'superseded') then
    return new;
  end if;

  raise exception using
    errcode = '55000',
    message = 'Rate table is in use by one or more lots and cannot be modified; create a new version instead';
end;
$$;

revoke all on function private.trg_finance_rate_table_immutability()
  from public, anon, authenticated;
grant execute on function private.trg_finance_rate_table_immutability()
  to service_role;

create trigger finance_rate_table_immutability_tr
  before update or delete on private.finance_rate_tables
  for each row execute function private.trg_finance_rate_table_immutability();

-- Guard 3 (§11.6): rate-table bands, tiers, and cells immutability on INSERT, UPDATE, and DELETE
-- once any lot references the table (allowing workspace deletion cascade only).
create function private.trg_finance_rate_table_grid_immutability()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ws_id uuid := coalesce(new.ws_id, old.ws_id);
  v_table_id uuid := coalesce(new.table_id, old.table_id);
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.workspaces where id = old.ws_id) then
      return old;
    end if;
  end if;

  -- Lock parent rate table header(s) FOR UPDATE in deterministic order so concurrent
  -- create_finance_instrument_lot (which holds FOR SHARE) serializes against grid edits.
  if tg_op = 'UPDATE' and (new.table_id <> old.table_id or new.ws_id <> old.ws_id) then
    perform 1
    from private.finance_rate_tables
    where (ws_id = old.ws_id and id = old.table_id)
       or (ws_id = new.ws_id and id = new.table_id)
    order by id asc
    for update;

    if exists (
      select 1
      from private.finance_instrument_lots
      where (ws_id = old.ws_id and rate_table_id = old.table_id)
         or (ws_id = new.ws_id and rate_table_id = new.table_id)
    ) then
      raise exception using
        errcode = '55000',
        message = 'Rate table grid is immutable while referenced by one or more lots';
    end if;
  else
    perform 1
    from private.finance_rate_tables
    where ws_id = v_ws_id
      and id = v_table_id
    for update;

    if exists (
      select 1
      from private.finance_instrument_lots
      where ws_id = v_ws_id
        and rate_table_id = v_table_id
    ) then
      raise exception using
        errcode = '55000',
        message = 'Rate table grid is immutable while referenced by one or more lots';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function private.trg_finance_rate_table_grid_immutability()
  from public, anon, authenticated;
grant execute on function private.trg_finance_rate_table_grid_immutability()
  to service_role;

create trigger finance_rate_table_bands_immutability_tr
  before insert or update or delete on private.finance_rate_table_bands
  for each row execute function private.trg_finance_rate_table_grid_immutability();

create trigger finance_rate_table_tiers_immutability_tr
  before insert or update or delete on private.finance_rate_table_tiers
  for each row execute function private.trg_finance_rate_table_grid_immutability();

create trigger finance_rate_table_cells_immutability_tr
  before insert or update or delete on private.finance_rate_table_cells
  for each row execute function private.trg_finance_rate_table_grid_immutability();

-- Guard 4: lot write-once pinning (rate_table_id, tier_index, face_value, purchase_date, product_id, parent_lot_id)
-- and delete protection while disposals or links exist (§11.10)
create function private.trg_finance_instrument_lot_guard()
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
     or new.purchase_date <> old.purchase_date
     or new.quantity <> old.quantity
     or new.parent_lot_id is distinct from old.parent_lot_id then
    raise exception using
      errcode = '55000',
      message = 'Pinned lot fields (rate table, tier, quantity, face value, purchase date) are write-once';
  end if;

  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_lot_guard()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_lot_guard()
  to service_role;

create trigger finance_instrument_lot_guard_tr
  before update or delete on private.finance_instrument_lots
  for each row execute function private.trg_finance_instrument_lot_guard();

-- Guard 5 (§11.10): refuse direct edit or delete of any wallet_transaction linked to an instrument event,
-- naming the lot. Allowed only during workspace deletion cascade or inside void_finance_instrument_event.
create function private.trg_wallet_transaction_instrument_link_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_link record;
  v_lot_id uuid;
begin
  if current_setting('tuturuuu.instrument_tx_internal_op', true) = '1' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  select fit.ws_id, fit.lot_id, fit.coupon_id, fit.disposal_id
    into v_link
  from private.finance_instrument_transactions fit
  where fit.transaction_id = old.id
  limit 1;

  if not found then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  -- Allow workspace deletion cascade
  if tg_op = 'DELETE' and not exists (
    select 1 from public.workspaces where id = v_link.ws_id
  ) then
    return old;
  end if;

  v_lot_id := v_link.lot_id;
  if v_lot_id is null and v_link.coupon_id is not null then
    select lot_id into v_lot_id
    from private.finance_instrument_coupons
    where ws_id = v_link.ws_id and id = v_link.coupon_id;
  elsif v_lot_id is null and v_link.disposal_id is not null then
    select lot_id into v_lot_id
    from private.finance_instrument_disposals
    where ws_id = v_link.ws_id and id = v_link.disposal_id;
  end if;

  raise exception using
    errcode = '55000',
    message = format(
      'Transaction %s is linked to instrument lot %s and cannot be modified or deleted directly; void the instrument event instead',
      old.id,
      coalesce(v_lot_id::text, 'unknown')
    );
end;
$$;

revoke all on function private.trg_wallet_transaction_instrument_link_guard()
  from public, anon, authenticated;
grant execute on function private.trg_wallet_transaction_instrument_link_guard()
  to service_role;

create trigger wallet_transaction_instrument_link_guard_tr
  before update or delete on public.wallet_transactions
  for each row execute function private.trg_wallet_transaction_instrument_link_guard();

-- Shared helper (Findings 7, 8): lock an entire lot ancestry/descendant lineage FOR UPDATE
-- in deterministic id order to serialize disposals, coupon mutations, and voids without deadlocks.
create function private.finance_instrument_lock_lot_lineage(
  p_ws_id uuid,
  p_lot_id uuid
) returns void
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_root_id uuid;
begin
  with recursive up as (
    select id, parent_lot_id
    from private.finance_instrument_lots
    where ws_id = p_ws_id and id = p_lot_id
    union all
    select p.id, p.parent_lot_id
    from private.finance_instrument_lots p
    join up on up.parent_lot_id = p.id
    where p.ws_id = p_ws_id
  )
  select id into v_root_id from up where parent_lot_id is null limit 1;

  if v_root_id is null then
    return;
  end if;

  perform 1
  from private.finance_instrument_lots
  where ws_id = p_ws_id
    and id in (
      with recursive tree as (
        select id from private.finance_instrument_lots
        where ws_id = p_ws_id and id = v_root_id
        union all
        select c.id from private.finance_instrument_lots c
        join tree t on c.parent_lot_id = t.id
        where c.ws_id = p_ws_id
      )
      select id from tree
    )
  order by id asc
  for update;
end;
$$;

revoke all on function private.finance_instrument_lock_lot_lineage(uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_lock_lot_lineage(uuid, uuid)
  to service_role;

-- Shared helper (Findings 1, 6): most restrictive confidentiality flag across lot + ancestors.

-- Shared allowlist response helpers (Findings 1, 6, 19): never return raw rows or fingerprints.
create function private.finance_instrument_mask_lot_response(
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

create function private.finance_instrument_mask_coupon_response(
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
    'lot_id', p_row->'lot_id',
    'pay_date', p_row->'pay_date',
    'receipt_sequence', p_row->'receipt_sequence',
    'quantity_held', case when v_redacted then 'null'::jsonb else p_row->'quantity_held' end,
    'amount_per_certificate', case when v_redacted then 'null'::jsonb else p_row->'amount_per_certificate' end,
    'amount', case when v_redacted then 'null'::jsonb else p_row->'amount' end,
    'status', p_row->'status',
    'source', p_row->'source',
    'review_reason', p_row->'review_reason',
    'receipt_description', case when v_redacted then 'null'::jsonb else p_row->'receipt_description' end,
    'receiving_wallet_id', p_row->'receiving_wallet_id',
    'transaction_id', p_row->'transaction_id',
    'is_redacted', to_jsonb(v_redacted),
    'created_at', p_row->'created_at'
  );
  if p_replay is not null then
    v_out := v_out || jsonb_build_object('idempotent_replay', p_replay);
  end if;
  return v_out;
end;
$$;

revoke all on function private.finance_instrument_mask_coupon_response(jsonb, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_mask_coupon_response(jsonb, boolean, boolean, boolean)
  to service_role;

create function private.finance_instrument_mask_disposal_response(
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
    'lot_id', p_row->'lot_id',
    'child_lot_id', p_row->'child_lot_id',
    'disposal_date', p_row->'disposal_date',
    'quantity', case when v_redacted then 'null'::jsonb else p_row->'quantity' end,
    'days_held', p_row->'days_held',
    'band_index', case when v_redacted then 'null'::jsonb else p_row->'band_index' end,
    'applied_rate', case when v_redacted then 'null'::jsonb else p_row->'applied_rate' end,
    'principal_returned', case when v_redacted then 'null'::jsonb else p_row->'principal_returned' end,
    'table_return', case when v_redacted then 'null'::jsonb else p_row->'table_return' end,
    'coupons_netted', case when v_redacted then 'null'::jsonb else p_row->'coupons_netted' end,
    'bank_adjustment', case when v_redacted then 'null'::jsonb else p_row->'bank_adjustment' end,
    'bank_adjustment_by', case when v_redacted then 'null'::jsonb else p_row->'bank_adjustment_by' end,
    'bank_adjustment_at', case when v_redacted then 'null'::jsonb else p_row->'bank_adjustment_at' end,
    'proceeds', case when v_redacted then 'null'::jsonb else p_row->'proceeds' end,
    'counterparty_name', case when v_redacted then 'null'::jsonb else p_row->'counterparty_name' end,
    'receiving_wallet_id', p_row->'receiving_wallet_id',
    'source', p_row->'source',
    'status', p_row->'status',
    'is_redacted', to_jsonb(v_redacted),
    'created_at', p_row->'created_at'
  );
  if p_replay is not null then
    v_out := v_out || jsonb_build_object('idempotent_replay', p_replay);
  end if;
  return v_out;
end;
$$;

revoke all on function private.finance_instrument_mask_disposal_response(jsonb, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_mask_disposal_response(jsonb, boolean, boolean, boolean)
  to service_role;

commit;
