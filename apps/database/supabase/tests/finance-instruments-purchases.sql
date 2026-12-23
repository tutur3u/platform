-- Finance instruments, purchases of several lines, coupon payments for several
-- lots, and what the overview shows of them. Amounts are invented.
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
$$ select ('16821000-0000-4000-8000-00000000' || p)::uuid $$;

insert into public.users (id) values (pg_temp.id('0001')), (pg_temp.id('0002')), (pg_temp.id('0003'));
insert into public.workspaces (id, name, personal, creator_id) values
  (pg_temp.id('0010'), 'Synthetic Purchases WS', false, pg_temp.id('0001')),
  (pg_temp.id('0011'), 'Synthetic Other WS', false, pg_temp.id('0001'));
insert into public.workspace_members (ws_id, user_id, type) values
  (pg_temp.id('0010'), pg_temp.id('0001'), 'MEMBER'),
  (pg_temp.id('0011'), pg_temp.id('0001'), 'MEMBER'),
  (pg_temp.id('0010'), pg_temp.id('0002'), 'MEMBER'),
  (pg_temp.id('0010'), pg_temp.id('0003'), 'MEMBER')
on conflict (ws_id, user_id) do nothing;
delete from public.workspace_default_permissions where ws_id = pg_temp.id('0010');
-- 0002 manages finance without confidential rights, 0003 only reads.
insert into public.workspace_roles (id, ws_id, name) values
  (pg_temp.id('0051'), pg_temp.id('0010'), 'Manager'), (pg_temp.id('0052'), pg_temp.id('0010'), 'Reader');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  (pg_temp.id('0051'), pg_temp.id('0010'), 'manage_finance', true),
  (pg_temp.id('0051'), pg_temp.id('0010'), 'view_transactions', true),
  (pg_temp.id('0052'), pg_temp.id('0010'), 'view_transactions', true);
insert into public.workspace_role_members (role_id, user_id) values
  (pg_temp.id('0051'), pg_temp.id('0002')), (pg_temp.id('0052'), pg_temp.id('0003'));
insert into private.workspace_wallets (id, ws_id, name, type, currency) values
  (pg_temp.id('0101'), pg_temp.id('0010'), 'Holding', 'STANDARD', 'VND'),
  (pg_temp.id('0102'), pg_temp.id('0010'), 'Cash', 'STANDARD', 'VND'),
  (pg_temp.id('0103'), pg_temp.id('0010'), 'Dollars', 'STANDARD', 'USD'),
  (pg_temp.id('0104'), pg_temp.id('0011'), 'Elsewhere', 'STANDARD', 'VND');

update public.users set display_name = 'Synthetic Owner' where id = pg_temp.id('0001');
create function pg_temp.pay(p_id text, p_amount numeric, p_wallet text default '0102', p_hidden boolean default false)
returns void language sql as $$
  insert into public.wallet_transactions (id, amount, taken_at, wallet_id,
    is_amount_confidential, is_description_confidential, is_category_confidential)
  values (pg_temp.id(p_id), p_amount, '2026-01-10', pg_temp.id(p_wallet), p_hidden, p_hidden, p_hidden)
$$;
select private.create_finance_instrument_product(
  pg_temp.id('0010'), pg_temp.id('0001'), 'Synthetic Bank', 'Synthetic CD', pg_temp.id('0101'), p_face_value => 100);
create temporary table ids as select id as product_id from private.finance_instrument_products
  where ws_id = pg_temp.id('0010');
select private.create_finance_rate_table(
  pg_temp.id('0010'), pg_temp.id('0001'), (select product_id from ids), date '2025-01-01', null,
  '[{"min_days":1,"max_days":1830}]', '[{"min_amount":0,"max_amount":400},{"min_amount":401,"max_amount":null}]',
  '[{"band_index":0,"tier_index":0,"annual_rate":7.7},{"band_index":0,"tier_index":1,"annual_rate":8.1}]', 'active');
create function pg_temp.line(p_id text, p_quantity integer, p_price bigint, p_label text default null) returns jsonb language sql as $$
  select jsonb_build_object('id', pg_temp.id(p_id), 'quantity', p_quantity, 'price_paid', p_price, 'line_label', p_label)
$$;
create function pg_temp.buy(p_id text, p_lines jsonb, p_tier integer default 1, p_ref text default 'R1', p_link text default null,
  p_rest bigint default null, p_wallet text default null, p_hidden boolean default false, p_actor text default '0001', p_into text default null)
returns jsonb language sql as $$
  select private.create_finance_instrument_purchase(
    p_ws_id => pg_temp.id('0010'), p_actor_id => pg_temp.id(p_actor), p_id => pg_temp.id(p_id),
    p_product_id => (select product_id from ids), p_purchase_date => date '2026-01-10', p_lines => p_lines,
    p_tier_index => p_tier, p_bank_reference => p_ref, p_is_confidential => p_hidden, p_funding_wallet_id => pg_temp.id(p_wallet),
    p_link_from_transaction_id => pg_temp.id(p_link), p_link_to_transaction_id => pg_temp.id(p_into), p_confirmed_rest => p_rest)
$$;
create function pg_temp.lots() returns bigint language sql as $$
  select count(*) from private.finance_instrument_lots where ws_id = pg_temp.id('0010') $$;
create function pg_temp.seen(p_lot text, p_actor text default '0001') returns jsonb language sql as $$
  select l from jsonb_array_elements(private.read_finance_instruments_overview(pg_temp.id('0010'), pg_temp.id(p_actor))->'lots') l
  where l->>'id' = pg_temp.id(p_lot)::text $$;

-- 1. Several lines in one call
select pg_temp.pay('9001', -1000), pg_temp.pay('9002', 1000, '0101'), pg_temp.pay('9003', -1000);
create function pg_temp.first() returns jsonb language sql as $$
  select pg_temp.buy('7001', jsonb_build_array(pg_temp.line('1001', 3, 330, '1'), pg_temp.line('1002', 2, 500, '2'),
    pg_temp.line('1003', 1, 170, '3')), p_link => '9001', p_into => '9002') $$;
create temporary table r as select pg_temp.first() as v;
select is((select jsonb_array_length(v->'lots') from r), 3, 'three lines are saved');
select is((select array_agg((l->>'price_per_certificate') || ' ' || (l->>'tier_index') || ' ' || (l->>'line_label') order by o)
    from r, jsonb_array_elements(v->'lots') with ordinality as x (l, o)), array['110 1 1', '250 1 2', '170 1 3'],
  'each with its price and line, all with the one tier');
select is((select count(*) from private.finance_instrument_lots where purchase_id = pg_temp.id('7001')), 3::bigint, 'and one purchase');
select is((select array[count(*), sum(explained_amount)] from private.finance_instrument_transactions where transaction_id = pg_temp.id('9001')),
  array[3, 1000]::numeric[], 'one payment explains all lines');
select is((select sum(explained_amount) from private.finance_instrument_transactions where transaction_id = pg_temp.id('9002')),
  1000::numeric, 'and so does the money into the holding wallet');
select is(coalesce(current_setting('tuturuuu.instrument_settles_rest', true), ''), '', 'the next entry has no right to a rest');

-- 2. A retry, and what is not one
select is(pg_temp.first()->>'idempotent_replay', 'true', 'the same request again is a retry');
select is(pg_temp.lots(), 3::bigint, 'and saves nothing');
select is(pg_temp.outcome($$select pg_temp.buy('7001', jsonb_build_array(pg_temp.line('1001', 3, 330, '1'), pg_temp.line('1002', 2, 500, '2')),
    p_link => '9001', p_into => '9002')$$), 'P0409: Idempotency key conflict', 'fewer lines are not a retry');
select is(pg_temp.outcome($$select pg_temp.buy('7001', jsonb_build_array(pg_temp.line('1009', 1, 100, '9')))$$),
  'P0409: Idempotency key conflict', 'a line is not added to a purchase later');
select is(pg_temp.outcome($$select pg_temp.buy('7001', jsonb_build_array(pg_temp.line('1001', 3, 330, '1'), pg_temp.line('1002', 2, 500, '2'),
    pg_temp.line('1003', 1, 170, '4')), p_link => '9001', p_into => '9002')$$), 'P0409: Idempotency key conflict', 'another line number is not a retry');
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1001', 3, 330, '1')), p_link => '9001', p_into => '9002')$$),
  'P0409: Idempotency key conflict', 'a lot does not move to another purchase');

-- 3. All or nothing
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 1, 100, '5'), pg_temp.line('1012', 1, 100, '2')))$$),
  '23505: Purchase line 2 is already entered with this bank reference', 'a line of a confirmation is entered once');
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 1, 100, '1'), pg_temp.line('1012', 1, 100, '1')), p_ref => 'R2')$$),
  '23505: Purchase line 1 is already entered with this bank reference', 'also within one request');
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 3, 330), pg_temp.line('1012', 3, 331)), p_ref => 'R2')$$),
  '22023: Price paid must divide evenly by the quantity; enter certificates with different prices as separate lots', 'one bad line stops the purchase');
do $$ begin perform pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 3, 330), pg_temp.line('1012', 3, 331)), p_ref => 'R2');
  exception when others then null; end $$;
select is(pg_temp.lots(), 3::bigint, 'and nothing of it is saved');
select is(pg_temp.outcome($$select pg_temp.buy('7002', '[]')$$), '22023: Purchase must have 1 to 200 lines', 'no line is no purchase');
select is(pg_temp.outcome($$select pg_temp.buy('7002', (select jsonb_agg(pg_temp.line('1011', 1, 100)) from generate_series(1, 201)))$$),
  '22023: Purchase must have 1 to 200 lines', 'more than 200 lines are refused');
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 1, 100)), null)$$),
  '22023: Rate table has several tiers; choose the one the bank applies', 'the tier is never worked out silently');
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 1, 100)), p_actor => '0003')$$),
  '42501: Insufficient permissions', 'reading is not enough');
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 1, 100)), p_hidden => true, p_actor => '0002')$$),
  '42501: Insufficient permissions for confidential instruments', 'a hidden purchase needs its right');

-- 4. Payment
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 1, 100)), p_link => '9003', p_wallet => '0102', p_rest => 900)$$),
  '22023: Linked transaction and funding wallet cannot be combined; the wallet would record a second payment', 'a link and a wallet are refused');
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 1, 100)), p_rest => 900)$$),
  '22023: Linked transaction is needed to confirm its rest', 'a rest needs a transaction');
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 3, 330), pg_temp.line('1012', 2, 500)), p_link => '9003', p_ref => 'R2')$$),
  '22000: Linked transaction has a rest of 170 that no entry explains', 'a payment larger than the lines is refused');
select is(pg_temp.outcome($$select pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 3, 330), pg_temp.line('1012', 3, 1500)), p_link => '9003', p_ref => 'R2')$$),
  '22023: Linked transaction is smaller than the entries it would pay for', 'a smaller one too');
select is(pg_temp.buy('7002', jsonb_build_array(pg_temp.line('1011', 3, 330), pg_temp.line('1012', 2, 500)), p_link => '9003', p_ref => 'R2', p_rest => 170)->>'rest',
  '170', 'a rest a person confirmed is accepted');
select lives_ok($$select pg_temp.buy('7003', jsonb_build_array(pg_temp.line('1021', 1, 100), pg_temp.line('1022', 1, 150)), p_wallet => '0102', p_ref => null)$$,
  'a wallet pays each line, and lines need no number');
select is((select array_agg(wt.amount order by wt.amount) from private.finance_instrument_transactions fit
    join public.wallet_transactions wt on wt.id = fit.transaction_id where fit.lot_id in (pg_temp.id('1021'), pg_temp.id('1022'))),
  array[-150, -100, 100, 150]::numeric[], 'with one payment for each line');

-- 5. One coupon payment for several lots
create function pg_temp.coupons(p_ids text[], p_lots text[], p_totals bigint[], p_link text default null, p_rest bigint default null, p_wallet text default null)
returns jsonb language sql as $$
  select private.record_finance_instrument_coupon_payment(pg_temp.id('0010'), pg_temp.id('0001'), date '2026-03-10',
    (select jsonb_agg(jsonb_build_object('id', pg_temp.id(i), 'lot_id', pg_temp.id(l), 'amount_total', t)) from unnest(p_ids, p_lots, p_totals) u (i, l, t)),
    p_receiving_wallet_id => pg_temp.id(p_wallet), p_link_transaction_id => pg_temp.id(p_link), p_confirmed_rest => p_rest)
$$;
select pg_temp.pay('9011', 56);
select is(pg_temp.outcome($$select pg_temp.coupons('{2001,2002}', '{1001,1002}', '{31,20}', '9011')$$),
  '22000: Linked transaction has a rest of 5 that no entry explains', 'the lots must explain the receipt');
select lives_ok($$select pg_temp.coupons('{2002,2001}', '{1002,1001}', '{25,31}', '9011')$$, 'one receipt pays the coupons of two lots');
select is((select array_agg(amount_per_certificate || ' ' || amount order by id) from private.finance_instrument_coupons
    where transaction_id = pg_temp.id('9011')), array['10 31', '12 25'], 'each with its own total');
select is(pg_temp.coupons('{2002,2001}', '{1002,1001}', '{25,31}', '9011')->>'idempotent_replay', 'true', 'the same request again is a retry');
select is(pg_temp.outcome($$select pg_temp.coupons('{2003}', '{1003}', '{31}', '9011', null, '0102')$$),
  '22023: Linked transaction and receiving wallet cannot be combined; the transaction names the wallet', 'a link and a wallet are refused');
select is(pg_temp.outcome($$select pg_temp.coupons('{}', '{}', '{}')$$), '22023: Coupon payment must have 1 to 200 lots', 'no lot is no payment');
select lives_ok($$select pg_temp.coupons('{2011,2012}', '{1011,1012}', '{7,8}', null, null, '0102')$$, 'a wallet receives one posting for each lot');
select is(pg_temp.outcome($$select pg_temp.coupons('{2011,2013}', '{1011,1003}', '{7,8}', null, null, '0102')$$), 'P0409: Idempotency key conflict', 'a mix of old and new is not a retry');

-- 6. What readers see
select is((select array[s->>'purchase_id', s->>'line_label'] from pg_temp.seen('1001') s), array[pg_temp.id('7001')::text, '1'], 'the purchase and the line');
select is((select array_agg((k->>'role') || ' ' || (k->>'amount') || ' ' || (k->>'explained_amount') || ' ' || (k->>'shared_with') || ' ' || (k->>'rest') order by k->>'role')
    from jsonb_array_elements(pg_temp.seen('1001')->'links') k), array['purchase_in 1000 330 2 0', 'purchase_out 1000 330 2 0'], 'what pays for it, and for what else');
select is((select array[k->>'rest', k->>'rest_confirmed_by_name'] from jsonb_array_elements(pg_temp.seen('1011')->'links') k),
  array['170', 'Synthetic Owner'], 'the rest stays visible, with who confirmed it');
select is((select array[c->>'amount', c->'link'->>'amount', c->'link'->>'shared_with'] from jsonb_array_elements(pg_temp.seen('1001')->'coupons') c),
  array['31', '56', '1'], 'a coupon shows its receipt');
select private.void_finance_instrument_event(pg_temp.id('0010'), pg_temp.id('0001'), 'coupon', pg_temp.id('2012'));
select private.void_finance_instrument_event(pg_temp.id('0010'), pg_temp.id('0001'), 'lot', pg_temp.id('1012'));
select is((select array[k->>'rest', k->>'rest_confirmed_by'] from jsonb_array_elements(pg_temp.seen('1011')->'links') k),
  array['670', null], 'a new rest is shown as not confirmed');
select private.dispose_finance_instrument_lot(pg_temp.id('0010'), pg_temp.id('0001'), pg_temp.id('3001'), pg_temp.id('1001'),
  date '2026-04-02', 1, 'Synthetic Buyer', pg_temp.id('0102'));
select is((select array[l->>'purchase_id', l->>'line_label', jsonb_array_length(l->'links')::text]
    from jsonb_array_elements(private.read_finance_instruments_overview(pg_temp.id('0010'), pg_temp.id('0001'), 'holding')->'lots') l
    where l->>'parent_lot_id' = pg_temp.id('1001')::text), array[pg_temp.id('7001')::text, '1', '2'], 'after a sale the rest keeps all of it');
select is((select jsonb_agg(l - 'purchase_id' - 'line_label' - 'links' - 'purchase_has_hidden_lines' || jsonb_build_object('coupons',
      (select coalesce(jsonb_agg(c - 'link' order by o), '[]') from jsonb_array_elements(l->'coupons') with ordinality x (c, o))) order by n)
    from jsonb_array_elements(private.read_finance_instruments_overview(pg_temp.id('0010'), pg_temp.id('0001'))->'lots') with ordinality y (l, n)),
  private.read_finance_instruments_portfolio(pg_temp.id('0010'), pg_temp.id('0001'))->'lots', 'everything else is the portfolio, in its order');

-- 7. What readers do not see
select pg_temp.pay('9021', -300, '0102', true);
select pg_temp.buy('7004', jsonb_build_array(pg_temp.line('1041', 3, 300, '1')), p_ref => 'R4', p_link => '9021', p_hidden => true);
select is(pg_temp.seen('1041')->'links'->0->>'amount', '300', 'with the right a hidden purchase shows its payment');
select is((select array[s->>'is_redacted', s->>'line_label', s->>'quantity', (s->'links')::text] from pg_temp.seen('1041', '0002') s),
  array['true', null, null, '[{"role": "purchase_out", "is_hidden": true, "ownership": "linked"}]'], 'without it nothing but that there is one');
-- The reader's role lists the holding wallet for ten years.
insert into public.workspace_role_wallet_whitelist (role_id, wallet_id, viewing_window, custom_days) values (pg_temp.id('0052'), pg_temp.id('0101'), 'custom', 3650);
select is(pg_temp.seen('1011', '0003'), null::jsonb, 'a lot paid from a wallet the reader has no access to is not shown at all');
select pg_temp.buy('7006', jsonb_build_array(pg_temp.line('1061', 1, 100, '1'), pg_temp.line('1062', 1, 150, '2')), p_ref => 'R6');
select is(pg_temp.seen('1061', '0003')->>'purchase_has_hidden_lines', 'false', 'a purchase the reader sees whole');
select pg_temp.coupons('{2061}', '{1062}', '{7}', null, null, '0102');
select is(pg_temp.seen('1062', '0003'), null::jsonb, 'a coupon into such a wallet hides its line');
select is(pg_temp.seen('1061', '0003')->>'purchase_has_hidden_lines', 'true', 'and the other line says that one is missing');
select is(pg_temp.seen('1061')->>'purchase_has_hidden_lines', 'false', 'but not to somebody who sees both');
insert into public.workspace_role_wallet_whitelist (role_id, wallet_id, viewing_window, custom_days) values (pg_temp.id('0052'), pg_temp.id('0102'), 'custom', 3650);
select is(pg_temp.seen('1011', '0003')->'links'->0->>'amount', '1000', 'with access to the wallet the reader sees the payment');
select is(pg_temp.outcome($$select private.read_finance_instruments_overview(pg_temp.id('0011'), pg_temp.id('0002'))$$),
  '42501: Insufficient permissions', 'another workspace is closed');
select is(pg_temp.outcome($$select private.create_finance_instrument_purchase(pg_temp.id('0011'), pg_temp.id('0001'), pg_temp.id('7009'),
    (select product_id from ids), date '2026-01-10', jsonb_build_array(pg_temp.line('1099', 1, 100)))$$), 'P0002: Resource not found', 'a product elsewhere does not exist here');

-- 8. Rights
select is((select string_agg(distinct p.proname, ', ') from pg_proc p, unnest(array['anon', 'authenticated']) r
    where p.pronamespace = 'private'::regnamespace and p.proname in ('create_finance_instrument_purchase', 'record_finance_instrument_coupon_payment',
      'finance_instrument_link_view', 'read_finance_instruments_overview') and has_function_privilege(r, p.oid, 'execute')), null, 'clients cannot call the functions');
set local role service_role;
select lives_ok($$select private.read_finance_instruments_overview('16821000-0000-4000-8000-000000000010', '16821000-0000-4000-8000-000000000001')$$, 'the server can read');
select lives_ok($$select private.create_finance_instrument_purchase('16821000-0000-4000-8000-000000000010', '16821000-0000-4000-8000-000000000001',
  '16821000-0000-4000-8000-000000007005', (select id from private.finance_instrument_products where ws_id = '16821000-0000-4000-8000-000000000010'),
  date '2026-01-10', '[{"id":"16821000-0000-4000-8000-000000001051","quantity":1}]', 0)$$, 'and save, at face value when no price is given');
reset role;

select * from finish();
rollback;
