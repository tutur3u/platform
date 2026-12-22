-- Finance instruments: integrity guards shared by every write path.
-- Additive only: new triggers and one check constraint. No existing function,
-- signature, grant or row changes, so callers built for the earlier schema keep
-- working and see an ordinary refusal when a write would break a rule.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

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
