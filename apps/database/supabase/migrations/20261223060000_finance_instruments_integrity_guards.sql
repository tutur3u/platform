-- Finance instruments: integrity guards shared by every write path.
-- Additive only: new triggers and one check constraint. No existing function,
-- signature, grant or row changes, so callers built for the earlier schema keep
-- working and see an ordinary refusal when a write would break a rule.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Stop before changing anything unless the earlier instrument migrations are all
-- here. Reads the catalogs only and repairs nothing. A clean run is the evidence
-- that the tables, triggers, row security and grants below are in place.
-- tuturuuu: reviewed(dynamic-sql-review): read-only catalog check that raises or does nothing; static SQL, no EXECUTE, no GRANT or REVOKE.
do $base$
declare
  v_problems text;
begin
  with expected_tables (name, service_privileges, columns) as (values
    ('finance_instrument_products', 'SELECT INSERT UPDATE',
       'id ws_id kind issuer_name product_name currency face_value '
       'underlying_term_months coupon_interval_months coupon_record_rule '
       'rounding_mode day_count holding_wallet_id created_by created_at '
       'archived_at'),
    ('finance_instrument_series', 'SELECT INSERT UPDATE',
       'id ws_id product_id series_code coupon_rate issue_date maturity_date '
       'note created_by created_at updated_at'),
    ('finance_instrument_series_coupon_dates', 'SELECT INSERT DELETE',
       'id ws_id series_id pay_date amount_per_certificate source note '
       'created_by created_at'),
    ('finance_rate_tables', 'SELECT INSERT UPDATE',
       'id ws_id product_id version effective_from effective_to status source '
       'note created_by created_at'),
    ('finance_rate_table_bands', 'SELECT INSERT DELETE',
       'ws_id table_id band_index min_days max_days'),
    ('finance_rate_table_tiers', 'SELECT INSERT DELETE',
       'ws_id table_id tier_index min_amount max_amount'),
    ('finance_rate_table_cells', 'SELECT INSERT DELETE',
       'ws_id table_id band_index tier_index annual_rate'),
    ('finance_instrument_lots', 'SELECT INSERT UPDATE',
       'id ws_id product_id series_id rate_table_id tier_index quantity '
       'face_value purchase_date underlying_series coupon_anchor_date '
       'seller_name bank_reference is_confidential parent_lot_id status '
       'idempotency_fingerprint idempotency_snapshot created_by created_at '
       'updated_at'),
    ('finance_instrument_coupons', 'SELECT INSERT UPDATE',
       'id ws_id lot_id pay_date receipt_sequence quantity_held '
       'amount_per_certificate amount status source review_reason '
       'receipt_description receiving_wallet_id transaction_id '
       'idempotency_fingerprint idempotency_snapshot created_by created_at'),
    ('finance_instrument_disposals', 'SELECT INSERT UPDATE',
       'id ws_id lot_id child_lot_id disposal_date quantity days_held '
       'band_index applied_rate principal_returned table_return coupons_netted '
       'bank_adjustment bank_adjustment_by bank_adjustment_at proceeds '
       'counterparty_name receiving_wallet_id source status '
       'idempotency_fingerprint idempotency_snapshot created_by created_at'),
    ('finance_instrument_transactions', 'SELECT INSERT DELETE',
       'id ws_id lot_id coupon_id disposal_id transaction_id role ownership '
       'created_at')
  ),
  tables as (
    select e.*, to_regclass('private.' || e.name)::oid as oid
    from expected_tables e
  ),
  expected_triggers (name, on_table, runs) as (values
    ('finance_instrument_tx_ws_guard_tr', 'private.finance_instrument_transactions',
      'trg_finance_instrument_tx_ws_guard'),
    ('finance_rate_table_immutability_tr', 'private.finance_rate_tables',
      'trg_finance_rate_table_immutability'),
    ('finance_rate_table_bands_immutability_tr', 'private.finance_rate_table_bands',
      'trg_finance_rate_table_grid_immutability'),
    ('finance_rate_table_tiers_immutability_tr', 'private.finance_rate_table_tiers',
      'trg_finance_rate_table_grid_immutability'),
    ('finance_rate_table_cells_immutability_tr', 'private.finance_rate_table_cells',
      'trg_finance_rate_table_grid_immutability'),
    ('finance_instrument_lot_guard_tr', 'private.finance_instrument_lots',
      'trg_finance_instrument_lot_guard'),
    ('wallet_transaction_instrument_link_guard_tr', 'public.wallet_transactions',
      'trg_wallet_transaction_instrument_link_guard')
  ),
  functions as (
    select e.name, p.oid
    from unnest(array[
      'finance_instrument_lot_chain_confidential',
      'trg_finance_instrument_tx_ws_guard',
      'trg_finance_rate_table_immutability',
      'trg_finance_rate_table_grid_immutability',
      'trg_finance_instrument_lot_guard',
      'trg_wallet_transaction_instrument_link_guard',
      'finance_instrument_lock_lot_lineage',
      'finance_instrument_mask_lot_response',
      'finance_instrument_mask_coupon_response',
      'finance_instrument_mask_disposal_response',
      'finance_instrument_is_member',
      'finance_instrument_actor_wallet_window',
      'finance_instrument_assert_manage',
      'finance_instrument_ensure_interest_category',
      'create_finance_instrument_product',
      'upsert_finance_instrument_series',
      'finance_instrument_write_rate_grid',
      'create_finance_rate_table',
      'update_finance_draft_rate_table',
      'activate_finance_rate_table',
      'finance_instrument_validate_borrowed_tx',
      'create_finance_instrument_lot',
      'record_finance_instrument_coupon',
      'resolve_finance_instrument_coupon_review',
      'dispose_finance_instrument_lot',
      'void_finance_instrument_event',
      'finance_instrument_lot_chain_accessible',
      'read_finance_instruments_portfolio',
      'lookup_finance_instrument_transaction_link',
      'update_finance_instrument_lot'
    ]) as e (name)
    left join pg_proc p
      on p.proname = e.name and p.pronamespace = to_regnamespace('private')
  ),
  client_roles (role) as (values ('anon'), ('authenticated')),
  problems (problem) as (
    select format('table %s is missing', t.name) from tables t where t.oid is null
    union all
    select format('column %s.%s is missing', t.name, c.name)
    from tables t cross join string_to_table(t.columns, ' ') as c (name)
    where t.oid is not null and not exists (
      select 1 from pg_attribute a
      where a.attrelid = t.oid and a.attname = c.name and not a.attisdropped
    )
    union all
    select format('row security is off on %s', t.name)
    from tables t join pg_class r on r.oid = t.oid
    where not r.relrowsecurity
    union all
    select format('unexpected policy on %s', t.name)
    from tables t join pg_policy p on p.polrelid = t.oid
    union all
    select format('service_role cannot %s %s', p.name, t.name)
    from tables t cross join string_to_table(t.service_privileges, ' ') as p (name)
    where t.oid is not null
      and not has_table_privilege('service_role', t.oid, p.name)
    union all
    select format('%s can use table %s', c.role, t.name)
    from tables t cross join client_roles c
    where t.oid is not null and (
      has_table_privilege(c.role, t.oid, 'DELETE, TRUNCATE, TRIGGER')
      or has_any_column_privilege(
        c.role, t.oid, 'SELECT, INSERT, UPDATE, REFERENCES'
      )
    )
    union all
    select format('trigger %s is missing or off', e.name)
    from expected_triggers e
    where not exists (
      select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
      where t.tgrelid = to_regclass(e.on_table) and t.tgname = e.name
        and t.tgenabled in ('O', 'A') and p.proname = e.runs
        and p.pronamespace = to_regnamespace('private')
    )
    union all
    select format('function %s is missing', f.name) from functions f where f.oid is null
    union all
    select format('service_role cannot execute %s', f.name)
    from functions f
    where f.oid is not null
      and not has_function_privilege('service_role', f.oid, 'EXECUTE')
    union all
    select format('%s can execute %s', c.role, f.name)
    from functions f cross join client_roles c
    where f.oid is not null and has_function_privilege(c.role, f.oid, 'EXECUTE')
    union all
    select 'service_role cannot use schema private'
    where not has_schema_privilege('service_role', 'private', 'USAGE')
  )
  select string_agg(problem, '; ' order by problem) into v_problems from problems;

  if v_problems is not null then
    raise exception using
      errcode = '55000',
      message = 'Finance instruments base is incomplete, so nothing was changed: ' || v_problems;
  end if;
end;
$base$;

-- Amounts are stored without a currency of their own, so every wallet an
-- instrument touches must hold the product's currency. A wallet that is not in
-- the workspace is left to the ownership checks, which answer without saying
-- anything about it.
create function private.finance_instrument_assert_wallet_currency(
  p_ws_id uuid,
  p_wallet_id uuid,
  p_currency text
) returns void
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select 1
    from private.workspace_wallets w
    where w.ws_id = p_ws_id
      and w.id = p_wallet_id
      and upper(btrim(w.currency)) is distinct from upper(btrim(p_currency))
  ) then
    raise exception using
      errcode = '22023',
      message = 'Wallet currency must match the product currency';
  end if;
end;
$$;

revoke all on function private.finance_instrument_assert_wallet_currency(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_assert_wallet_currency(uuid, uuid, text)
  to service_role;

create function private.trg_finance_instrument_product_currency()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  perform private.finance_instrument_assert_wallet_currency(
    new.ws_id, new.holding_wallet_id, new.currency
  );
  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_product_currency()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_product_currency()
  to service_role;

create trigger finance_instrument_product_currency_tr
  before insert or update of holding_wallet_id, currency
  on private.finance_instrument_products
  for each row execute function private.trg_finance_instrument_product_currency();

-- Every purchase, coupon and sale posting, created or borrowed, is recorded in
-- finance_instrument_transactions, so this covers all of them.
create function private.trg_finance_instrument_tx_currency()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_wallet_id uuid;
  v_currency text;
begin
  select wt.wallet_id into v_wallet_id
  from public.wallet_transactions wt
  where wt.id = new.transaction_id;

  select p.currency into v_currency
  from private.finance_instrument_lots l
  join private.finance_instrument_products p
    on p.ws_id = l.ws_id and p.id = l.product_id
  where l.ws_id = new.ws_id
    and l.id = coalesce(
      new.lot_id,
      (select c.lot_id from private.finance_instrument_coupons c
        where c.ws_id = new.ws_id and c.id = new.coupon_id),
      (select d.lot_id from private.finance_instrument_disposals d
        where d.ws_id = new.ws_id and d.id = new.disposal_id)
    );

  if v_currency is not null then
    perform private.finance_instrument_assert_wallet_currency(
      new.ws_id, v_wallet_id, v_currency
    );
  end if;
  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_tx_currency()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_tx_currency()
  to service_role;

-- Named to run after finance_instrument_tx_ws_guard_tr, the ownership check.
create trigger finance_instrument_tx_zz_currency_tr
  before insert or update on private.finance_instrument_transactions
  for each row execute function private.trg_finance_instrument_tx_currency();

-- A coupon counts at its own amount when the sale is priced, so an existing
-- posting linked to it must be for exactly that amount.
create function private.trg_finance_instrument_tx_coupon_amount()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select 1
    from private.finance_instrument_coupons c
    join public.wallet_transactions wt on wt.id = new.transaction_id
    where c.ws_id = new.ws_id
      and c.id = new.coupon_id
      and wt.amount::numeric is distinct from c.amount::numeric
  ) then
    raise exception using
      errcode = '22023',
      message = 'Linked transaction amount must match the coupon amount';
  end if;
  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_tx_coupon_amount()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_tx_coupon_amount()
  to service_role;

-- Named to run last, after the ownership and currency checks.
create trigger finance_instrument_tx_zz_linked_amount_tr
  before insert or update on private.finance_instrument_transactions
  for each row
  when (new.role = 'coupon')
  execute function private.trg_finance_instrument_tx_coupon_amount();

-- Coupons: the receiving wallet may be stored before anything is posted, so it
-- is checked here too. A coupon paid on or before a sale belongs to the lot that
-- was sold: recorded on the lot holding the rest, the sold certificate's
-- proceeds would never have it deducted.
create function private.trg_finance_instrument_coupon_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_currency text;
begin
  if new.status = 'void' then
    return new;
  end if;

  if new.receiving_wallet_id is not null then
    select p.currency into v_currency
    from private.finance_instrument_lots l
    join private.finance_instrument_products p
      on p.ws_id = l.ws_id and p.id = l.product_id
    where l.ws_id = new.ws_id and l.id = new.lot_id;

    if v_currency is not null then
      perform private.finance_instrument_assert_wallet_currency(
        new.ws_id, new.receiving_wallet_id, v_currency
      );
    end if;
  end if;

  if exists (
    with recursive ancestors as (
      select l.parent_lot_id as lot_id
      from private.finance_instrument_lots l
      where l.ws_id = new.ws_id and l.id = new.lot_id
      union
      select p.parent_lot_id
      from private.finance_instrument_lots p
      join ancestors a on a.lot_id = p.id
      where p.ws_id = new.ws_id
    )
    select 1
    from private.finance_instrument_disposals d
    join ancestors a on a.lot_id = d.lot_id
    where d.ws_id = new.ws_id
      and d.status = 'settled'
      and d.disposal_date >= new.pay_date
  ) then
    raise exception using
      errcode = '55000',
      message = 'Cannot record coupon paid on or before an earlier sale of this holding; void that sale first';
  end if;

  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_coupon_guard()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_coupon_guard()
  to service_role;

create trigger finance_instrument_coupon_guard_tr
  before insert or update of lot_id, pay_date, status, receiving_wallet_id
  on private.finance_instrument_coupons
  for each row execute function private.trg_finance_instrument_coupon_guard();

-- Sales: a sale deducts the coupons received up to its date. Dated before a
-- coupon the holder already received, it would never deduct that coupon. Dated
-- before the sale that opened this lot, it would sell certificates out of order.
create function private.trg_finance_instrument_disposal_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_chain uuid[];
begin
  if new.status = 'void' then
    return new;
  end if;

  with recursive chain as (
    select l.id as lot_id, l.parent_lot_id
    from private.finance_instrument_lots l
    where l.ws_id = new.ws_id and l.id = new.lot_id
    union
    select p.id, p.parent_lot_id
    from private.finance_instrument_lots p
    join chain c on c.parent_lot_id = p.id
    where p.ws_id = new.ws_id
  )
  select array_agg(lot_id) into v_chain from chain;

  if exists (
    select 1
    from private.finance_instrument_coupons c
    where c.ws_id = new.ws_id
      and c.lot_id = any (v_chain)
      and c.status = 'received'
      and c.pay_date > new.disposal_date
  ) then
    raise exception using
      errcode = '55000',
      message = 'Cannot record sale before a coupon already received; void that coupon first';
  end if;

  if exists (
    select 1
    from private.finance_instrument_disposals d
    where d.ws_id = new.ws_id
      and d.lot_id = any (v_chain)
      and d.id <> new.id
      and d.status = 'settled'
      and d.disposal_date > new.disposal_date
  ) then
    raise exception using
      errcode = '55000',
      message = 'Cannot record sale before an earlier sale of this holding; use that sale date or later';
  end if;

  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_disposal_guard()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_disposal_guard()
  to service_role;

create trigger finance_instrument_disposal_guard_tr
  before insert or update of lot_id, disposal_date, status
  on private.finance_instrument_disposals
  for each row execute function private.trg_finance_instrument_disposal_guard();

-- A lot opened by a partial sale holds the certificates that were not sold.
-- While that sale stands, voiding the lot would erase them. Voiding the sale
-- settles both, and marks the sale void before it touches this lot.
create function private.trg_finance_instrument_child_lot_void_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select 1
    from private.finance_instrument_disposals d
    where d.ws_id = new.ws_id
      and d.child_lot_id = new.id
      and d.status = 'settled'
  ) then
    raise exception using
      errcode = '55000',
      message = 'Void the sale that opened this lot instead of the lot itself';
  end if;
  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_child_lot_void_guard()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_child_lot_void_guard()
  to service_role;

create trigger finance_instrument_child_lot_void_guard_tr
  before update of status on private.finance_instrument_lots
  for each row
  when (new.status = 'void' and old.status <> 'void')
  execute function private.trg_finance_instrument_child_lot_void_guard();

-- Returns are computed from whole hundredths of a percent. A finer rate would
-- be shown as entered but paid at the rounded one.
alter table private.finance_rate_table_cells
  add constraint finance_rate_table_cells_two_decimals_check
  check (annual_rate = round(annual_rate, 2)) not valid;

commit;
