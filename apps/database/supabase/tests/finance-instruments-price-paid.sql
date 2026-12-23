-- Finance instruments, price paid and chosen tier: return, principal, sales of a
-- part, wallet postings, refusals, retries, masking and rights. Amounts are
-- invented.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(47);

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

insert into public.users (id) values
  ('16818000-0000-4000-8000-000000000001'),
  ('16818000-0000-4000-8000-000000000002'); -- manager without confidential rights
insert into public.workspaces (id, name, personal, creator_id) values
  ('16818000-0000-4000-8000-000000000010', 'Synthetic Price WS', false, '16818000-0000-4000-8000-000000000001');
insert into public.workspace_members (ws_id, user_id, type) values
  ('16818000-0000-4000-8000-000000000010', '16818000-0000-4000-8000-000000000001', 'MEMBER'),
  ('16818000-0000-4000-8000-000000000010', '16818000-0000-4000-8000-000000000002', 'MEMBER')
on conflict (ws_id, user_id) do nothing;
delete from public.workspace_default_permissions
where ws_id = '16818000-0000-4000-8000-000000000010';
insert into public.workspace_roles (id, ws_id, name) values
  ('16818000-0000-4000-8000-000000000051', '16818000-0000-4000-8000-000000000010', 'Manager without confidential');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  ('16818000-0000-4000-8000-000000000051', '16818000-0000-4000-8000-000000000010', 'manage_finance', true),
  ('16818000-0000-4000-8000-000000000051', '16818000-0000-4000-8000-000000000010', 'view_transactions', true);
insert into public.workspace_role_members (role_id, user_id) values
  ('16818000-0000-4000-8000-000000000051', '16818000-0000-4000-8000-000000000002');

insert into private.workspace_wallets (id, ws_id, name, type, currency, balance) values
  ('16818000-0000-4000-8000-000000000101', '16818000-0000-4000-8000-000000000010', 'Holding', 'STANDARD', 'VND', 0),
  ('16818000-0000-4000-8000-000000000102', '16818000-0000-4000-8000-000000000010', 'Cash', 'STANDARD', 'VND', 9000000000);

insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id, platform_creator_id) values
  ('16818000-0000-4000-8000-000000009001', -101500000, 'Synthetic payment, price', '2026-01-10', '16818000-0000-4000-8000-000000000102', '16818000-0000-4000-8000-000000000001'),
  ('16818000-0000-4000-8000-000000009002', -100000000, 'Synthetic payment, face', '2026-01-10', '16818000-0000-4000-8000-000000000102', '16818000-0000-4000-8000-000000000001');

select private.create_finance_instrument_product(
  '16818000-0000-4000-8000-000000000010', '16818000-0000-4000-8000-000000000001',
  'Synthetic Bank', 'Synthetic CD', '16818000-0000-4000-8000-000000000101');
create temporary table ids as
select id as product_id from private.finance_instrument_products
where ws_id = '16818000-0000-4000-8000-000000000010';

-- T1 up to 200,000,000 at 7.7%, T2 above at 8.1%.
select private.create_finance_rate_table(
  '16818000-0000-4000-8000-000000000010', '16818000-0000-4000-8000-000000000001',
  (select product_id from ids), date '2025-01-01', null,
  '[{"min_days":1,"max_days":1830}]'::jsonb,
  '[{"min_amount":0,"max_amount":200000000},{"min_amount":200000001,"max_amount":null}]'::jsonb,
  '[{"band_index":0,"tier_index":0,"annual_rate":7.7},{"band_index":0,"tier_index":1,"annual_rate":8.1}]'::jsonb,
  'active');

-- A purchase on 10 Jan 2026 with the arguments the test cares about.
create function pg_temp.buy(
  p_id text, p_quantity integer, p_price bigint default null, p_tier integer default null,
  p_wallet uuid default null, p_link uuid default null, p_confidential boolean default false
) returns jsonb language sql as $buy$
  select private.create_finance_instrument_lot(
    p_ws_id => '16818000-0000-4000-8000-000000000010',
    p_actor_id => '16818000-0000-4000-8000-000000000001',
    p_id => ('16818000-0000-4000-8000-00000000' || p_id)::uuid,
    p_product_id => (select product_id from ids),
    p_quantity => p_quantity,
    p_purchase_date => date '2026-01-10',
    p_is_confidential => p_confidential,
    p_funding_wallet_id => p_wallet,
    p_link_from_transaction_id => p_link,
    p_price_paid => p_price,
    p_tier_index => p_tier
  )
$buy$;
create function pg_temp.sell(
  p_id text, p_lot uuid, p_quantity integer, p_date date
) returns jsonb language sql as $sell$
  select private.dispose_finance_instrument_lot(
    '16818000-0000-4000-8000-000000000010', '16818000-0000-4000-8000-000000000001',
    ('16818000-0000-4000-8000-00000000' || p_id)::uuid, p_lot, p_date, p_quantity,
    'Synthetic Buyer', '16818000-0000-4000-8000-000000000102')
$sell$;
create function pg_temp.lot(p_id text) returns private.finance_instrument_lots language sql as $lot$
  select l from private.finance_instrument_lots l
  where l.id = ('16818000-0000-4000-8000-00000000' || p_id)::uuid
$lot$;
create function pg_temp.child(p_lot uuid) returns private.finance_instrument_lots language sql as $child$
  select l from private.finance_instrument_lots l
  where l.parent_lot_id = p_lot and l.status = 'holding'
$child$;

-- 1. One certificate above face value
select lives_ok(
  $$select pg_temp.buy('1001', 1, 101500000, null, '16818000-0000-4000-8000-000000000102')$$,
  'a lot can be bought above face value');
select is((pg_temp.lot('1001')).price_per_certificate, 101500000::bigint, 'the price is stored for one certificate');
select is((pg_temp.lot('1001')).face_value, 100000000::bigint, 'the face value stays its own value');
select is(
  (select array_agg(wt.amount order by wt.amount) from public.wallet_transactions wt
     join private.finance_instrument_transactions fit on fit.transaction_id = wt.id
    where fit.lot_id = '16818000-0000-4000-8000-000000001001'),
  array[-101500000, 101500000]::numeric[], 'the purchase moves the price paid between the wallets');
select lives_ok(
  $$select pg_temp.sell('3001', '16818000-0000-4000-8000-000000001001', 1, date '2026-01-10' + 83)$$,
  'it can be sold after 83 days');
select is(
  (select array[principal_returned, table_return, proceeds] from private.finance_instrument_disposals
    where id = '16818000-0000-4000-8000-000000003001'),
  array[101500000, 1777223, 103277223]::bigint[], 'the return is 7.7% on the price paid for 83 days');
select is(
  (select sum(wt.amount) from public.wallet_transactions wt
    where wt.wallet_id = '16818000-0000-4000-8000-000000000101'),
  0::numeric, 'after the sale the holding wallet is empty again');

-- 2. At face value nothing changes
select pg_temp.buy('1002', 1, null, null, '16818000-0000-4000-8000-000000000102');
select is((pg_temp.lot('1002')).price_per_certificate, null::bigint, 'a lot without a price stores none');
select is((pg_temp.lot('1002')).tier_is_manual, false, 'and its tier is the calculated one');
select pg_temp.sell('3002', '16818000-0000-4000-8000-000000001002', 1, date '2026-01-10' + 83);
select is(
  (select array[principal_returned, table_return, proceeds] from private.finance_instrument_disposals
    where id = '16818000-0000-4000-8000-000000003002'),
  array[100000000, 1750959, 101750959]::bigint[], 'its return is on the face value, as before');

-- 3. Several certificates, sold one at a time, voided, and sold again in another order
select pg_temp.buy('1003', 3, 304500000, null, '16818000-0000-4000-8000-000000000102');
select is((pg_temp.lot('1003')).price_per_certificate, 101500000::bigint, 'the total is stored as the price of one');
select is((pg_temp.lot('1003')).tier_index, 1::smallint, 'the calculated tier follows the amount paid');
select pg_temp.sell('3003', '16818000-0000-4000-8000-000000001003', 1, date '2026-02-10');
select is((pg_temp.child('16818000-0000-4000-8000-000000001003')).price_per_certificate, 101500000::bigint,
  'the rest keeps the price of one certificate');
select is((pg_temp.child('16818000-0000-4000-8000-000000001003')).quantity, 2, 'the rest has two certificates');
select private.void_finance_instrument_event(
  '16818000-0000-4000-8000-000000000010', '16818000-0000-4000-8000-000000000001',
  'disposal', '16818000-0000-4000-8000-000000003003');
select is((pg_temp.lot('1003')).status, 'holding', 'voiding the sale returns the whole lot');
select is(
  (select sum(l.quantity * l.price_per_certificate) from private.finance_instrument_lots l
    where l.status = 'holding' and l.id in (select '16818000-0000-4000-8000-000000001003'::uuid
      union select id from private.finance_instrument_lots where parent_lot_id = '16818000-0000-4000-8000-000000001003')),
  304500000::numeric, 'and exactly what was paid is held again');
select pg_temp.sell('3004', '16818000-0000-4000-8000-000000001003', 1, date '2026-03-10');
select pg_temp.sell('3005', (pg_temp.child('16818000-0000-4000-8000-000000001003')).id, 1, date '2026-04-10');
create temporary table after_two as
select id, principal_returned, table_return, proceeds from private.finance_instrument_disposals
where id in ('16818000-0000-4000-8000-000000003004', '16818000-0000-4000-8000-000000003005');
select pg_temp.sell('3006',
  (select l.id from private.finance_instrument_lots l
    join private.finance_instrument_disposals d on d.child_lot_id = l.id
   where d.id = '16818000-0000-4000-8000-000000003005'), 1, date '2026-05-10');
select is(
  (select sum(principal_returned) from private.finance_instrument_disposals
    where id in ('16818000-0000-4000-8000-000000003004', '16818000-0000-4000-8000-000000003005',
      '16818000-0000-4000-8000-000000003006') and status = 'settled'),
  304500000::numeric, 'three single sales give back exactly what was paid');
select is_empty(
  $$select * from after_two except
    select id, principal_returned, table_return, proceeds from private.finance_instrument_disposals$$,
  'a sold certificate keeps its amounts when the others are sold');
select is(
  (select sum(wt.amount) from public.wallet_transactions wt
    where wt.wallet_id = '16818000-0000-4000-8000-000000000101'),
  0::numeric, 'and the holding wallet is empty again');

-- 4. Whole lot: rounded for one certificate, then multiplied
select pg_temp.buy('1004', 3, 304500000);
select pg_temp.sell('3007', '16818000-0000-4000-8000-000000001004', 3, date '2026-01-10' + 83);
select is(
  (select array[principal_returned, table_return] from private.finance_instrument_disposals
    where id = '16818000-0000-4000-8000-000000003007'),
  array[304500000, 3 * 1869547]::bigint[], 'a lot rounds per certificate, then adds up');

-- 5. Prices that cannot be right
select is(pg_temp.outcome($$select pg_temp.buy('1005', 3, 304500001)$$),
  '22023: Price paid must divide evenly by the quantity; enter certificates with different prices as separate lots',
  'a total that does not divide evenly is refused');
select is(pg_temp.outcome($$select pg_temp.buy('1005', 3, 0)$$),
  '22023: Price paid must be at least 1 for each certificate', 'nothing paid is refused');
select is(pg_temp.outcome($$select pg_temp.buy('1005', 1, -101500000)$$),
  '22023: Price paid must be at least 1 for each certificate', 'a negative price is refused');
select is(pg_temp.outcome($$select pg_temp.buy('1005', 1, 100000000000001)$$),
  '23514: new row for relation "finance_instrument_lots" violates check constraint "finance_instrument_lots_price_per_certificate_check"',
  'a price above the largest face value is refused');
select is(pg_temp.outcome($$update private.finance_instrument_lots set price_per_certificate = 1
    where id = '16818000-0000-4000-8000-000000001004'$$),
  '55000: Pinned lot fields (rate table, tier, quantity, face value, price paid, purchase date) are write-once',
  'the price cannot change later');
select is(pg_temp.outcome($$update private.finance_instrument_lots set tier_is_manual = true
    where id = '16818000-0000-4000-8000-000000001004'$$),
  '55000: Pinned lot fields (rate table, tier, quantity, face value, price paid, purchase date) are write-once',
  'how the tier was set cannot change later');

-- 6. A linked payment must be for the price paid
select is(pg_temp.outcome($$select pg_temp.buy('1006', 1, 101500000, null, null, '16818000-0000-4000-8000-000000009002')$$),
  '22023: Invalid purchase_out transaction leg', 'a payment of the face value cannot be linked to a higher price');
select is(pg_temp.outcome($$select pg_temp.buy('1006', 1, null, null, null, '16818000-0000-4000-8000-000000009001')$$),
  '22023: Invalid purchase_out transaction leg', 'nor a payment of the price to a lot at face value');
select is(pg_temp.outcome($$select pg_temp.buy('1006', 1, 101500000, null, null, '16818000-0000-4000-8000-000000009001')$$),
  'accepted', 'a payment of exactly the price can be linked');
select is(pg_temp.outcome($$select pg_temp.buy('1006', 1, null, null, null, '16818000-0000-4000-8000-000000009002')$$),
  'accepted', 'at face value a payment of the face value can be linked, as before');

-- 7. The tier a person chose
select pg_temp.buy('1007', 3, 304500000, 0);
select is((pg_temp.lot('1007')).tier_index, 0::smallint, 'a chosen tier is kept');
select is((pg_temp.lot('1007')).tier_is_manual, true, 'and marked when the calculated one differs');
select pg_temp.sell('3008', '16818000-0000-4000-8000-000000001007', 1, date '2026-01-10' + 83);
select is(
  (select array[applied_rate, table_return] from private.finance_instrument_disposals
    where id = '16818000-0000-4000-8000-000000003008'),
  array[7.7, 1777223]::numeric[], 'the sale uses the rate of the chosen tier');
select is((pg_temp.child('16818000-0000-4000-8000-000000001007')).tier_is_manual, true, 'the rest keeps the mark');
select pg_temp.buy('1008', 3, 304500000, 1);
select is((pg_temp.lot('1008')).tier_is_manual, false, 'choosing the calculated tier sets no mark');
select is(pg_temp.outcome($$select pg_temp.buy('1009', 1, null, 2)$$),
  '22023: Rate table has no such tier', 'a tier the table does not have is refused');
select pg_temp.buy('1009', 2, 200000000);
select is((pg_temp.lot('1009')).tier_index, 0::smallint, 'an amount on the upper bound belongs to the lower tier');
select pg_temp.buy('1011', 2, 200000002);
select is((pg_temp.lot('1011')).tier_index, 1::smallint, 'and one step above it to the next');

-- 8. Retries
select is(pg_temp.buy('1008', 3, 304500000, 1)->>'idempotent_replay', 'true', 'the same entry again is a retry');
select is(pg_temp.outcome($$select pg_temp.buy('1008', 3, 307500000, 1)$$),
  'P0409: Idempotency key conflict', 'another price under the same id is a conflict');
select is(
  (pg_temp.lot('1002')).idempotency_fingerprint::jsonb ?| array['price_paid', 'tier_index'], false,
  'an entry without the new values is recognised as before the change');

-- 9. Confidential lots hide both values
select pg_temp.buy('1010', 1, 101500000, 1, null, null, true);
select is(
  (select array[l->'price_per_certificate', l->'tier_is_manual', l->'face_value'] from jsonb_array_elements(
    private.read_finance_instruments_portfolio('16818000-0000-4000-8000-000000000010',
      '16818000-0000-4000-8000-000000000001')->'lots') l
    where l->>'id' = '16818000-0000-4000-8000-000000001010'),
  array['101500000', 'true', '100000000']::jsonb[], 'a person with the right sees price and mark');
select is(
  private.finance_instrument_mask_lot_response(
    to_jsonb(pg_temp.lot('1010')), true, false) - array['id', 'ws_id', 'product_id', 'series_id', 'purchase_date',
    'underlying_series', 'coupon_anchor_date', 'parent_lot_id', 'status', 'created_at', 'updated_at'],
  '{"rate_table_id":null,"tier_index":null,"quantity":null,"face_value":null,"price_per_certificate":null,"tier_is_manual":null,"seller_name":null,"bank_reference":null,"is_confidential":true,"is_redacted":true}'::jsonb,
  'the answer to a write hides them without the right');
select is(
  (select array[l->'is_redacted', l->'price_per_certificate', l->'tier_is_manual'] from jsonb_array_elements(
    private.read_finance_instruments_portfolio('16818000-0000-4000-8000-000000000010',
      '16818000-0000-4000-8000-000000000002')->'lots') l
    where l->>'id' = '16818000-0000-4000-8000-000000001010'),
  array['true', 'null', 'null']::jsonb[], 'the portfolio hides them without the right');

-- 10. One function, for the server only
select is(
  (select count(*) from pg_proc where proname = 'create_finance_instrument_lot'), 1::bigint,
  'there is one function to create a lot, so a call without the new values is not ambiguous');
select is_empty(
  $$select p.oid::regprocedure, r.role from pg_proc p cross join (values ('anon'), ('authenticated')) r (role)
    where p.pronamespace = 'private'::regnamespace and (p.proname like '%finance_instrument%')
      and has_function_privilege(r.role, p.oid, 'EXECUTE')$$,
  'signed-in and signed-out clients can run none of the instrument functions');
select ok(
  has_function_privilege('service_role', (select oid from pg_proc where proname = 'create_finance_instrument_lot'), 'EXECUTE'),
  'the server can');

select * from finish();
rollback;
