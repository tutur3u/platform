-- Finance instruments integrity guards: wallet currency, voiding a lot opened by
-- a partial sale, late coupons on that lot, backdated sales, linked coupon
-- amounts, and rates finer than 0.01%.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(33);

-- What a call would do: 'accepted', or the error it raises. The call is always
-- rolled back, so one missing guard cannot change the result of a later check.
create function pg_temp.outcome(p_sql text) returns text language plpgsql as $outcome$
begin
  execute p_sql;
  raise exception using errcode = 'ZZ000', message = 'accepted';
exception
  when sqlstate 'ZZ000' then return 'accepted';
  when others then return sqlstate || ': ' || sqlerrm;
end
$outcome$;

insert into public.users (id) values
  ('16817000-0000-4000-8000-000000000001');
insert into public.workspaces (id, name, personal, creator_id) values
  ('16817000-0000-4000-8000-000000000010', 'Synthetic Guards WS', false, '16817000-0000-4000-8000-000000000001'),
  ('16817000-0000-4000-8000-000000000020', 'Synthetic Other WS', false, '16817000-0000-4000-8000-000000000001');
insert into public.workspace_members (ws_id, user_id, type) values
  ('16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

insert into private.workspace_wallets (id, ws_id, name, type, currency, balance) values
  ('16817000-0000-4000-8000-000000000101', '16817000-0000-4000-8000-000000000010', 'Holding VND', 'STANDARD', 'VND', 0),
  ('16817000-0000-4000-8000-000000000102', '16817000-0000-4000-8000-000000000010', 'Cash VND', 'STANDARD', 'VND', 9000000000),
  ('16817000-0000-4000-8000-000000000103', '16817000-0000-4000-8000-000000000010', 'Cash USD', 'STANDARD', 'USD', 9000000000),
  ('16817000-0000-4000-8000-000000000104', '16817000-0000-4000-8000-000000000020', 'Other WS USD', 'STANDARD', 'USD', 0);

-- Postings a borrowed link could point at.
insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id, platform_creator_id) values
  ('16817000-0000-4000-8000-000000009001', -300000000, 'Synthetic USD purchase', '2026-01-10', '16817000-0000-4000-8000-000000000103', '16817000-0000-4000-8000-000000000001'),
  ('16817000-0000-4000-8000-000000009002', 8000000, 'Synthetic USD coupon', '2026-05-10', '16817000-0000-4000-8000-000000000103', '16817000-0000-4000-8000-000000000001'),
  ('16817000-0000-4000-8000-000000009003', 8000000, 'Synthetic VND coupon for two', '2026-05-10', '16817000-0000-4000-8000-000000000102', '16817000-0000-4000-8000-000000000001'),
  ('16817000-0000-4000-8000-000000009004', 12000000, 'Synthetic VND coupon for three', '2026-05-10', '16817000-0000-4000-8000-000000000102', '16817000-0000-4000-8000-000000000001');

-- 1. Wallet currency
select is(
  pg_temp.outcome($$select private.create_finance_instrument_product(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'USD wallet, VND product', '16817000-0000-4000-8000-000000000103'
  )$$),
  '22023: Wallet currency must match the product currency',
  'a VND product cannot be held in a USD wallet'
);
select lives_ok(
  $$select private.create_finance_instrument_product(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Synthetic USD CD', '16817000-0000-4000-8000-000000000103', 'usd'
  )$$,
  'a USD product can be held in a USD wallet, whatever the letter case'
);
select is(
  pg_temp.outcome($$select private.create_finance_instrument_product(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Foreign wallet', '16817000-0000-4000-8000-000000000104'
  )$$),
  'P0002: Resource not found',
  'a wallet from another workspace is still reported as not found, not by its currency'
);
select lives_ok(
  $$select private.create_finance_instrument_product(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Synthetic VND CD', '16817000-0000-4000-8000-000000000101'
  )$$,
  'a VND product can be held in a VND wallet'
);

create temporary table ids as
select id as product_id from private.finance_instrument_products
where ws_id = '16817000-0000-4000-8000-000000000010' and product_name = 'Synthetic VND CD';

select is(
  pg_temp.outcome($$update private.finance_instrument_products
       set holding_wallet_id = '16817000-0000-4000-8000-000000000103'
     where id = (select product_id from ids)$$),
  '22023: Wallet currency must match the product currency',
  'the holding wallet cannot later move to another currency'
);

-- 4. Rates finer than a hundredth of a percent
select is(
  pg_temp.outcome($$select private.create_finance_rate_table(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    (select product_id from ids), date '2025-01-01', null,
    '[{"min_days":1,"max_days":1830}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":8.125}]'::jsonb,
    'active'
  )$$),
  '23514: new row for relation "finance_rate_table_cells" violates check constraint "finance_rate_table_cells_two_decimals_check"',
  'a rate with three decimals is refused'
);
select lives_ok(
  $$select private.create_finance_rate_table(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    (select product_id from ids), date '2025-01-01', null,
    '[{"min_days":1,"max_days":1830}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":8.13}]'::jsonb,
    'active'
  )$$,
  'a rate with two decimals is accepted'
);

-- Purchases
select is(
  pg_temp.outcome($$select private.create_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000001000', (select product_id from ids),
    3, date '2026-01-10', null, null, null, null, null, null, false,
    '16817000-0000-4000-8000-000000000103'
  )$$),
  '22023: Wallet currency must match the product currency',
  'a purchase cannot be funded from a USD wallet'
);
select is(
  pg_temp.outcome($$select private.create_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000001000', (select product_id from ids),
    3, date '2026-01-10', null, null, null, null, null, null, false,
    null, '16817000-0000-4000-8000-000000009001'
  )$$),
  '22023: Wallet currency must match the product currency',
  'a purchase cannot link an existing USD posting'
);
select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000001001', (select product_id from ids),
    3, date '2026-01-10', null, null, null, null, null, null, false,
    '16817000-0000-4000-8000-000000000102'
  )$$,
  'a purchase funded from a VND wallet is accepted'
);

-- Coupons
select is(
  pg_temp.outcome($$select private.record_finance_instrument_coupon(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000002000', '16817000-0000-4000-8000-000000001001',
    date '2026-05-10', 4000000, '16817000-0000-4000-8000-000000000103'
  )$$),
  '22023: Wallet currency must match the product currency',
  'a coupon cannot be received in a USD wallet'
);
select is(
  pg_temp.outcome($$select private.record_finance_instrument_coupon(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000002000', '16817000-0000-4000-8000-000000001001',
    date '2026-05-10', 4000000, '16817000-0000-4000-8000-000000000103', 'schedule', 'projected'
  )$$),
  '22023: Wallet currency must match the product currency',
  'a projected coupon cannot name a USD wallet either, although nothing is posted'
);
select is(
  pg_temp.outcome($$select private.record_finance_instrument_coupon(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000002000', '16817000-0000-4000-8000-000000001001',
    date '2026-05-10', 4000000, null, 'manual', 'received', null,
    '16817000-0000-4000-8000-000000009002'
  )$$),
  '22023: Wallet currency must match the product currency',
  'a coupon cannot link an existing USD posting'
);

select is(
  pg_temp.outcome($$select private.record_finance_instrument_coupon(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000002000', '16817000-0000-4000-8000-000000001001',
    date '2026-05-10', 4000000, null, 'manual', 'received', null,
    '16817000-0000-4000-8000-000000009003'
  )$$),
  '22023: Linked transaction amount must match the coupon amount',
  'a coupon of 12,000,000 cannot link a posting of 8,000,000'
);
select is(
  pg_temp.outcome($$select private.record_finance_instrument_coupon(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000002000', '16817000-0000-4000-8000-000000001001',
    date '2026-05-10', 4000000, null, 'manual', 'received', null,
    '16817000-0000-4000-8000-000000009004'
  )$$),
  'accepted',
  'a coupon can link a posting of its own amount'
);

-- Sales
select is(
  pg_temp.outcome($$select private.dispose_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000003000', '16817000-0000-4000-8000-000000001001',
    date '2026-07-10', 1, 'Synthetic Buyer', '16817000-0000-4000-8000-000000000103'
  )$$),
  '22023: Wallet currency must match the product currency',
  'sale proceeds cannot go to a USD wallet'
);
select lives_ok(
  $$select private.dispose_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000003001', '16817000-0000-4000-8000-000000001001',
    date '2026-07-10', 1, 'Synthetic Buyer', '16817000-0000-4000-8000-000000000102'
  )$$,
  'one certificate is sold to a VND wallet'
);

create temporary table child as
select child_lot_id as id from private.finance_instrument_disposals
where id = '16817000-0000-4000-8000-000000003001';

-- 5. Backdated sales, checked against earlier sales and received coupons
select is(
  pg_temp.outcome($$select private.dispose_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000003003', (select id from child),
    date '2026-07-09', 1, 'Synthetic Buyer', '16817000-0000-4000-8000-000000000102'
  )$$),
  '55000: Cannot record sale before an earlier sale of this holding; use that sale date or later',
  'the rest cannot be sold on a day before the first sale'
);
select is(
  pg_temp.outcome($$select private.dispose_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000003003', (select id from child),
    date '2026-07-10', 1, 'Synthetic Buyer', '16817000-0000-4000-8000-000000000102'
  )$$),
  'accepted',
  'the rest can be sold on the day of the first sale'
);

-- 2. Voiding the lot that holds the unsold certificates
select is(
  pg_temp.outcome($$select private.void_finance_instrument_event(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    'lot', (select id from child)
  )$$),
  '55000: Void the sale that opened this lot instead of the lot itself',
  'the lot holding the unsold certificates cannot be voided on its own'
);

-- 3. Late coupons on that lot
select is(
  pg_temp.outcome($$select private.record_finance_instrument_coupon(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000002001', (select id from child),
    date '2026-05-10', 4000000, '16817000-0000-4000-8000-000000000102'
  )$$),
  '55000: Cannot record coupon paid on or before an earlier sale of this holding; void that sale first',
  'a coupon paid before the sale is refused on the remaining lot'
);
select is(
  pg_temp.outcome($$select private.record_finance_instrument_coupon(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000002001', (select id from child),
    date '2026-07-10', 4000000, '16817000-0000-4000-8000-000000000102'
  )$$),
  '55000: Cannot record coupon paid on or before an earlier sale of this holding; void that sale first',
  'a coupon paid on the sale day is refused too'
);
select lives_ok(
  $$select private.record_finance_instrument_coupon(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000002002', (select id from child),
    date '2026-07-11', 4000000, '16817000-0000-4000-8000-000000000102'
  )$$,
  'a coupon paid after the sale is recorded on the remaining lot'
);

select is(
  pg_temp.outcome($$select private.dispose_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000003003', (select id from child),
    date '2026-07-10', 1, 'Synthetic Buyer', '16817000-0000-4000-8000-000000000102'
  )$$),
  '55000: Cannot record sale before a coupon already received; void that coupon first',
  'a sale dated before a coupon already received is refused'
);
select is(
  pg_temp.outcome($$select private.dispose_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000003003', (select id from child),
    date '2026-07-11', 1, 'Synthetic Buyer', '16817000-0000-4000-8000-000000000102'
  )$$),
  'accepted',
  'a sale on the day of that coupon is accepted'
);

-- A second partial sale: the grandchild lot is checked against both sales.
select lives_ok(
  $$select private.dispose_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000003002', (select id from child),
    date '2026-08-10', 1, 'Synthetic Buyer', '16817000-0000-4000-8000-000000000102'
  )$$,
  'a second certificate is sold'
);
select is(
  pg_temp.outcome($$select private.record_finance_instrument_coupon(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000002003',
    (select child_lot_id from private.finance_instrument_disposals where id = '16817000-0000-4000-8000-000000003002'),
    date '2026-05-10', 4000000, '16817000-0000-4000-8000-000000000102'
  )$$),
  '55000: Cannot record coupon paid on or before an earlier sale of this holding; void that sale first',
  'a coupon older than both sales is refused two lots down'
);

-- Undoing in order still works: sale, coupon, first sale, then the purchase.
select lives_ok(
  $$select private.void_finance_instrument_event(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    'disposal', '16817000-0000-4000-8000-000000003002'
  )$$,
  'the second sale can be voided, which voids the lot it opened'
);
select lives_ok(
  $$select private.void_finance_instrument_event(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    'coupon', '16817000-0000-4000-8000-000000002002'
  )$$,
  'the coupon on the remaining lot can be voided'
);
select is(
  pg_temp.outcome($$select private.dispose_finance_instrument_lot(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000003003', (select id from child),
    date '2026-07-10', 1, 'Synthetic Buyer', '16817000-0000-4000-8000-000000000102'
  )$$),
  'accepted',
  'once that coupon is void, the earlier sale date is accepted'
);
select lives_ok(
  $$select private.void_finance_instrument_event(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    'disposal', '16817000-0000-4000-8000-000000003001'
  )$$,
  'the first sale can be voided'
);
select is(
  (select string_agg(status || ':' || quantity, ',' order by created_at, quantity desc)
     from private.finance_instrument_lots
    where ws_id = '16817000-0000-4000-8000-000000000010' and status = 'holding'),
  'holding:3', 'the original three certificates are held again'
);
select lives_ok(
  $$select private.record_finance_instrument_coupon(
    '16817000-0000-4000-8000-000000000010', '16817000-0000-4000-8000-000000000001',
    '16817000-0000-4000-8000-000000002001', '16817000-0000-4000-8000-000000001001',
    date '2026-05-10', 4000000, '16817000-0000-4000-8000-000000000102'
  )$$,
  'the late coupon is then recorded on the original lot'
);

select * from finish();
rollback;
