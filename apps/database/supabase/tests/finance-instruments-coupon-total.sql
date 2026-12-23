-- Finance instruments, a coupon entered as the bank's total for the lot, and how
-- sales deduct a total that does not divide evenly. Amounts are invented.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select no_plan();

-- What a call would do: 'accepted', or the error it raises. Always rolled back.
create function pg_temp.outcome(p_sql text) returns text language plpgsql as $outcome$
begin
  execute p_sql;
  raise exception using errcode = 'ZZ000', message = 'accepted';
exception
  when sqlstate 'ZZ000' then return 'accepted';
  when others then return sqlstate || ': ' || sqlerrm;
end
$outcome$;
create function pg_temp.id(p text) returns uuid language sql immutable as
$$ select ('16820000-0000-4000-8000-00000000' || p)::uuid $$;

insert into public.users (id) values (pg_temp.id('0001'));
insert into public.workspaces (id, name, personal, creator_id) values
  (pg_temp.id('0010'), 'Synthetic Coupons WS', false, pg_temp.id('0001'));
insert into public.workspace_members (ws_id, user_id, type) values
  (pg_temp.id('0010'), pg_temp.id('0001'), 'MEMBER') on conflict (ws_id, user_id) do nothing;
insert into private.workspace_wallets (id, ws_id, name, type, currency) values
  (pg_temp.id('0101'), pg_temp.id('0010'), 'Holding', 'STANDARD', 'VND'),
  (pg_temp.id('0102'), pg_temp.id('0010'), 'Cash', 'STANDARD', 'VND');
select private.create_finance_instrument_product(
  pg_temp.id('0010'), pg_temp.id('0001'), 'Synthetic Bank', 'Synthetic CD', pg_temp.id('0101'));
create temporary table ids as select id as product_id from private.finance_instrument_products
  where ws_id = pg_temp.id('0010');
select private.create_finance_rate_table(
  pg_temp.id('0010'), pg_temp.id('0001'), (select product_id from ids), date '2025-01-01', null,
  '[{"min_days":1,"max_days":1830}]', '[{"min_amount":0,"max_amount":null}]',
  '[{"band_index":0,"tier_index":0,"annual_rate":7.7}]', 'active');

create function pg_temp.buy(p_id uuid, p_quantity integer) returns jsonb language sql as $$
  select private.create_finance_instrument_lot(
    p_ws_id => pg_temp.id('0010'), p_actor_id => pg_temp.id('0001'), p_id => p_id,
    p_product_id => (select product_id from ids), p_quantity => p_quantity, p_purchase_date => date '2026-01-10',
    p_price_paid => p_quantity * 1000::bigint)
$$;
create function pg_temp.coupon(p_id uuid, p_lot uuid, p_total bigint, p_each bigint default null,
  p_link uuid default null, p_rest bigint default null, p_day date default '2026-03-10')
returns jsonb language sql as $$
  select private.record_finance_instrument_coupon(p_ws_id => pg_temp.id('0010'), p_actor_id => pg_temp.id('0001'),
    p_id => p_id, p_lot_id => p_lot, p_pay_date => p_day, p_amount_per_certificate => p_each,
    p_link_transaction_id => p_link, p_amount_total => p_total, p_confirmed_rest => p_rest)
$$;
create function pg_temp.sell(p_lot uuid, p_quantity integer, p_day date) returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  perform private.dispose_finance_instrument_lot(pg_temp.id('0010'), pg_temp.id('0001'), v_id, p_lot, p_day,
    p_quantity, 'Synthetic Buyer', pg_temp.id('0102'));
  return v_id;
end $$;
-- Enters a lot with one coupon, makes the sales, and says what each deducted.
create function pg_temp.deducted(p_certificates integer, p_total bigint, p_sales integer[]) returns bigint[]
language plpgsql as $$
declare
  v_lot uuid := gen_random_uuid();
  v_sale uuid;
  v_out bigint[] := '{}';
begin
  perform pg_temp.buy(v_lot, p_certificates);
  perform pg_temp.coupon(gen_random_uuid(), v_lot, p_total);
  for i in 1..cardinality(p_sales) loop
    v_sale := pg_temp.sell(v_lot, p_sales[i], date '2026-04-01' + i);
    select v_out || d.coupons_netted, d.child_lot_id into v_out, v_lot
    from private.finance_instrument_disposals d where d.id = v_sale;
  end loop;
  return v_out;
end $$;

-- 1. How sales deduct a total. The same cases are in coupon-total.test.ts of
-- finance-core, which values a holding by the same rule.
create temporary table cases (certificates integer, total bigint, sales integer[], deducted bigint[]);
insert into cases values
  (3, 10, '{3}', '{10}'),
  (3, 10, '{1,1,1}', '{3,3,4}'),
  (3, 10, '{1,2}', '{3,7}'),
  (3, 11, '{1,1,1}', '{3,3,5}'),
  (3, 9, '{1,1,1}', '{3,3,3}'),
  (3, 1, '{1,1,1}', '{0,0,1}'),
  (1, 7, '{1}', '{7}'),
  (3, 10000001, '{1,2}', '{3333333,6666668}');
select is(pg_temp.deducted(certificates, total, sales), deducted,
  format('%s for %s certificates, sold as %s', total, certificates, sales)) from cases;
select is((select bool_and(total = (select sum(d) from unnest(deducted) d)) from cases), true,
  'all sales together deduct exactly the coupon');

-- 2. What is stored
select pg_temp.buy(pg_temp.id('1001'), 3), pg_temp.buy(pg_temp.id('1002'), 3), pg_temp.buy(pg_temp.id('1003'), 3);
select is((pg_temp.coupon(pg_temp.id('2001'), pg_temp.id('1001'), 10)) - 'id' - 'created_at' - 'ws_id' @>
  '{"amount": 10, "amount_per_certificate": 3, "quantity_held": 3, "status": "received"}', true,
  'the total and the rounded-down share are stored');
select is(pg_temp.coupon(pg_temp.id('2001'), pg_temp.id('1001'), 10)->>'idempotent_replay', 'true', 'the same entry again is a retry');
select is(pg_temp.outcome($$select pg_temp.coupon(pg_temp.id('2001'), pg_temp.id('1001'), 11)$$),
  'P0409: Idempotency key conflict', 'another total is not');
select is(pg_temp.coupon(pg_temp.id('2002'), pg_temp.id('1002'), null, 4)->>'amount', '12', 'an amount per certificate works as before');
select is((select idempotency_fingerprint::jsonb ?| array['amount_total', 'confirmed_rest']
    from private.finance_instrument_coupons where id = pg_temp.id('2002')), false,
  'a retry of an entry made before the total existed is still recognised');
select is(pg_temp.outcome($$select pg_temp.coupon(pg_temp.id('2003'), pg_temp.id('1003'), null)$$),
  '22023: Coupon amount must be given either per certificate or in total', 'no amount is refused');
select is(pg_temp.outcome($$select pg_temp.coupon(pg_temp.id('2003'), pg_temp.id('1003'), 12, 4)$$),
  '22023: Coupon amount must be given either per certificate or in total', 'two amounts are refused');
select is(pg_temp.outcome($$select pg_temp.coupon(pg_temp.id('2003'), pg_temp.id('1003'), -1)$$),
  '22023: amount_per_certificate must be non-negative', 'a negative total is refused');
select is(pg_temp.outcome($$select pg_temp.coupon(pg_temp.id('2003'), pg_temp.id('1003'), 9007199254740992)$$),
  '22003: Coupon total exceeds safe integer bounds', 'a total too large is refused');
select throws_ok($$update private.finance_instrument_coupons set amount = 12 where id = pg_temp.id('2001')$$, '23514', null,
  'a remainder never reaches one more for each certificate');
select throws_ok($$update private.finance_instrument_coupons set amount = 8 where id = pg_temp.id('2001')$$, '23514', null,
  'nor is the total below the shares');

-- 3. With an existing transaction
insert into public.wallet_transactions (id, amount, taken_at, wallet_id) values
  (pg_temp.id('9001'), 10, '2026-03-10', pg_temp.id('0102')),
  (pg_temp.id('9002'), 25, '2026-03-10', pg_temp.id('0102'));
select is(pg_temp.outcome($$select pg_temp.coupon(pg_temp.id('2003'), pg_temp.id('1003'), 11, null, pg_temp.id('9001'))$$),
  '22023: Linked transaction amount must match the coupon amount', 'the total must match the receipt');
select lives_ok($$select pg_temp.coupon(pg_temp.id('2003'), pg_temp.id('1003'), 10, null, pg_temp.id('9001'))$$, 'an equal receipt is linked');
select is(pg_temp.outcome($$select pg_temp.coupon(pg_temp.id('2004'), pg_temp.id('1003'), 10, null, pg_temp.id('9002'), 14, '2026-03-11')$$),
  '22000: Linked transaction has a rest of 15 that no entry explains', 'a rest must be confirmed exactly');
select lives_ok($$select pg_temp.coupon(pg_temp.id('2004'), pg_temp.id('1003'), 10, null, pg_temp.id('9002'), 15, '2026-03-11')$$,
  'a larger receipt can be linked with its rest confirmed');
select is((select amount from private.finance_instrument_link_rests where transaction_id = pg_temp.id('9002')), 15::bigint, 'and the rest is stored');
select is(coalesce(current_setting('tuturuuu.instrument_settles_rest', true), ''), '', 'the next entry has no right to a rest');
select is(pg_temp.outcome($$select pg_temp.coupon(pg_temp.id('2005'), pg_temp.id('1003'), 10, null, null, 5, '2026-03-12')$$),
  '22023: Linked transaction is needed to confirm its rest', 'a rest without a transaction makes no sense');

-- 4. A sale taken back, and what a partial sale leaves
update private.finance_instrument_lots set purchase_id = pg_temp.id('7001'), line_label = '4' where id = pg_temp.id('1001');
create temporary table sales as select pg_temp.sell(pg_temp.id('1001'), 1, date '2026-04-02') as id;
select is((select array[l.purchase_id::text, l.line_label] from private.finance_instrument_lots l where l.parent_lot_id = pg_temp.id('1001')),
  array[pg_temp.id('7001')::text, '4'], 'what is left keeps its purchase and line');
select is((select coupons_netted from private.finance_instrument_disposals where id = (select id from sales)), 3::bigint, 'one certificate deducts its share');
select lives_ok($$select private.void_finance_instrument_event(pg_temp.id('0010'), pg_temp.id('0001'), 'disposal', (select id from sales))$$,
  'the sale can be voided');
select lives_ok($$select pg_temp.sell(pg_temp.id('1001'), 3, date '2026-04-02')$$, 'and the lot sold whole instead');
select is((select coupons_netted from private.finance_instrument_disposals where lot_id = pg_temp.id('1001') and status = 'settled'),
  10::bigint, 'and deducts the whole coupon');
select is((select sum(wt.amount) from private.finance_instrument_disposals d
    join private.finance_instrument_transactions fit on fit.disposal_id = d.id
    join public.wallet_transactions wt on wt.id = fit.transaction_id
    where d.lot_id = pg_temp.id('1001') and d.status = 'settled' and wt.wallet_id = pg_temp.id('0102')),
  (select d.proceeds::numeric from private.finance_instrument_disposals d where d.lot_id = pg_temp.id('1001') and d.status = 'settled'),
  'the wallet receives the proceeds');

-- 5. Rights
select is((select string_agg(r, ', ') from unnest(array['anon', 'authenticated']) r, pg_proc p
    where p.proname in ('record_finance_instrument_coupon', 'dispose_finance_instrument_lot')
      and p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')), null, 'clients cannot call the functions');
select is((select count(*) from pg_proc where proname = 'record_finance_instrument_coupon'), 1::bigint, 'one function of this name');
set local role service_role;
select lives_ok($$select private.record_finance_instrument_coupon(p_ws_id => '16820000-0000-4000-8000-000000000010',
  p_actor_id => '16820000-0000-4000-8000-000000000001', p_id => '16820000-0000-4000-8000-000000002009',
  p_lot_id => '16820000-0000-4000-8000-000000001002', p_pay_date => '2026-03-20', p_amount_per_certificate => null, p_amount_total => 5)$$,
  'the server can');
reset role;

select * from finish();
rollback;
