-- Finance instruments, links to existing transactions: one payment for several
-- lots, a confirmed rest, links added, replaced and taken off later. Amounts are
-- invented.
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
$$ select ('16819000-0000-4000-8000-00000000' || p)::uuid $$;

insert into public.users (id) values (pg_temp.id('0001')), (pg_temp.id('0002')), (pg_temp.id('0003'));
insert into public.workspaces (id, name, personal, creator_id) values
  (pg_temp.id('0010'), 'Synthetic Links WS', false, pg_temp.id('0001')),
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

create function pg_temp.pay(p_id text, p_amount numeric, p_wallet text default '0102', p_hidden boolean default false)
returns void language sql as $$
  insert into public.wallet_transactions (id, amount, taken_at, wallet_id,
    is_amount_confidential, is_description_confidential, is_category_confidential)
  values (pg_temp.id(p_id), p_amount, '2026-01-10', pg_temp.id(p_wallet), p_hidden, p_hidden, p_hidden)
$$;
select private.create_finance_instrument_product(
  pg_temp.id('0010'), pg_temp.id('0001'), 'Synthetic Bank', 'Synthetic CD', pg_temp.id('0101'));
create temporary table ids as select id as product_id from private.finance_instrument_products
  where ws_id = pg_temp.id('0010');
select private.create_finance_rate_table(
  pg_temp.id('0010'), pg_temp.id('0001'), (select product_id from ids), date '2025-01-01', null,
  '[{"min_days":1,"max_days":1830}]', '[{"min_amount":0,"max_amount":null}]',
  '[{"band_index":0,"tier_index":0,"annual_rate":7.7}]', 'active');
create function pg_temp.buy(p_id text, p_quantity integer, p_price bigint, p_link text default null,
  p_wallet text default null, p_hidden boolean default false) returns jsonb language sql as $$
  select private.create_finance_instrument_lot(
    p_ws_id => pg_temp.id('0010'), p_actor_id => pg_temp.id('0001'), p_id => pg_temp.id(p_id),
    p_product_id => (select product_id from ids), p_quantity => p_quantity, p_purchase_date => date '2026-01-10',
    p_is_confidential => p_hidden, p_funding_wallet_id => pg_temp.id(p_wallet),
    p_link_from_transaction_id => pg_temp.id(p_link), p_price_paid => p_price)
$$;
create function pg_temp.link(p_entry text, p_tx text, p_replaces text default null, p_rest bigint default null,
  p_role text default 'purchase_out', p_actor text default '0001') returns jsonb language sql as $$
  select private.link_finance_instrument_transaction(pg_temp.id('0010'), pg_temp.id(p_actor), p_role,
    (select array_agg(pg_temp.id(e)) from regexp_split_to_table(p_entry, ',') e), pg_temp.id(p_tx), pg_temp.id(p_replaces), p_rest)
$$;
create function pg_temp.void(p_kind text, p_id text) returns jsonb language sql as $$
  select private.void_finance_instrument_event(pg_temp.id('0010'), pg_temp.id('0001'), p_kind, pg_temp.id(p_id))
$$;
create function pg_temp.paid_by(p_entry text) returns uuid language sql as $$
  select transaction_id from private.finance_instrument_transactions
  where pg_temp.id(p_entry) in (lot_id, coupon_id) and role in ('purchase_out', 'coupon')
$$;
create function pg_temp.rest(p_tx text) returns bigint language sql as $$
  select amount from private.finance_instrument_link_rests where transaction_id = pg_temp.id(p_tx)
$$;

-- 1. Today's entry functions keep today's rule
select pg_temp.pay('9001', -300), pg_temp.pay('9002', -1000), pg_temp.pay('9003', -300);
select lives_ok($$select pg_temp.buy('1001', 3, 300, '9001')$$, 'a lot links a payment of exactly its price');
select is((select explained_amount from private.finance_instrument_transactions where lot_id = pg_temp.id('1001')),
  300::bigint, 'the link knows what the lot explains');
select is(pg_temp.outcome($$select pg_temp.buy('1002', 3, 300, '9002')$$),
  '22023: Invalid purchase_out transaction leg', 'a larger payment is refused as before');
select is(pg_temp.outcome($$select pg_temp.buy('1002', 3, 330, '9001')$$),
  '22023: Linked transaction is smaller than the entries it would pay for', 'a used payment cannot pay for more');
select is(current_setting('tuturuuu.instrument_settles_rest', true) is distinct from '1', true,
  'nothing leaves the permission for a rest behind');

-- 2. One payment for several lots, and the rest a person confirms
select pg_temp.buy('1011', 3, 330), pg_temp.buy('1012', 2, 500), pg_temp.buy('1013', 1, 170), pg_temp.buy('1014', 1, 171);
select is(pg_temp.outcome($$select pg_temp.link('1011', '9002')$$),
  '22000: Linked transaction has a rest of 670 that no entry explains', 'a rest nobody confirmed is refused');
select is(pg_temp.outcome($$select pg_temp.link('1011', '9002', null, 669)$$),
  '22000: Linked transaction has a rest of 670 that no entry explains', 'a confirmation must name the exact rest');
select lives_ok($$select pg_temp.link('1011', '9002', null, 670)$$, 'the exact rest can be confirmed');
select is((select confirmed_by from private.finance_instrument_link_rests where transaction_id = pg_temp.id('9002')),
  pg_temp.id('0001'), 'who confirmed the rest is stored');
select is(pg_temp.link('1011', '9002', null, 670)->>'idempotent_replay', 'true', 'the same request again changes nothing');
select is(pg_temp.outcome($$select pg_temp.buy('1015', 1, 600, '9002')$$),
  '22023: Linked transaction has a rest that no entry explains', 'an ordinary entry cannot leave a rest either');
select is(pg_temp.link('1012', '9002', null, 170)->>'rest', '170', 'a second lot takes its part, the new rest is confirmed');
select is(pg_temp.rest('9002'), 170::bigint, 'only the new rest is stored');
select is(pg_temp.outcome($$select pg_temp.link('1014', '9002')$$),
  '22023: Linked transaction is smaller than the entries it would pay for', 'one more than the rest is refused');
select lives_ok($$select pg_temp.link('1013', '9002')$$, 'the lot that takes the last part needs no confirmation');
select is(pg_temp.rest('9002'), null::bigint, 'and no rest is left');
select is((select sum(explained_amount) from private.finance_instrument_transactions where transaction_id = pg_temp.id('9002')),
  1000::numeric, 'three lots explain the whole payment');
select throws_ok($$delete from public.wallet_transactions where id = pg_temp.id('9002')$$, '55000', null,
  'a shared payment cannot be deleted');
select lives_ok($$select pg_temp.void('lot', '1013')$$, 'one of the lots can be voided');
select is(pg_temp.rest('9002'), null::bigint, 'its part is open and not confirmed by anybody');
select is(exists (select 1 from public.wallet_transactions where id = pg_temp.id('9002')), true, 'the payment stays');
select lives_ok($$select pg_temp.link('1012', '9002', null, 170)$$, 'the open part can be confirmed on a link that stays');
select is(pg_temp.rest('9002'), 170::bigint, 'and is stored');
select lives_ok($$select pg_temp.buy('1016', 1, 170, '9002')$$, 'an ordinary entry may take exactly the rest');
select is(pg_temp.rest('9002'), null::bigint, 'the confirmation goes with it');

-- 3. Replace and take off
select is(pg_temp.outcome($$select pg_temp.link('1001', '9003')$$),
  'P0409: Linked transaction of this entry is another one; reload and choose again', 'a link is never replaced unasked');
select is(pg_temp.outcome($$select pg_temp.link('1001', '9003', '9002')$$),
  'P0409: Linked transaction of this entry is another one; reload and choose again', 'the link to replace must be the current one');
select is(pg_temp.outcome($$select pg_temp.link('1014', '9003', '9001', 129)$$),
  'P0409: Linked transaction of this entry is another one; reload and choose again', 'nothing to replace is told too');
select is(pg_temp.link('1001', '9003', '9001')->>'replaced_transaction_id', pg_temp.id('9001')::text, 'a named link is replaced');
select is(pg_temp.paid_by('1001'), pg_temp.id('9003'), 'the lot has the new payment');
select is((select count(*) from private.finance_instrument_transactions where transaction_id = pg_temp.id('9001')),
  0::bigint, 'the old payment is free');
select lives_ok($$delete from public.wallet_transactions where id = pg_temp.id('9001')$$, 'and can be deleted');
select is(pg_temp.outcome($$select pg_temp.link('1001', null)$$),
  'P0409: Linked transaction of this entry is another one; reload and choose again', 'taking a link off names it too');
select lives_ok($$select pg_temp.link('1001', null, '9003')$$, 'a link can be taken off');
select is(pg_temp.paid_by('1001'), null::uuid, 'the lot has no payment');
select is(pg_temp.link('1001', null, '9003')->>'idempotent_replay', 'true', 'taking it off again changes nothing');
select lives_ok($$select pg_temp.buy('1021', 1, 200, null, '0102')$$, 'a lot can make its own payment');
select is(pg_temp.outcome(format($$select private.link_finance_instrument_transaction(pg_temp.id('0010'),
    pg_temp.id('0001'), 'purchase_out', array[pg_temp.id('1021')], pg_temp.id('9003'), %L, 100)$$, pg_temp.paid_by('1021'))),
  '55000: Linked transaction was made with this entry; void the entry to change it', 'a payment the app made is not replaced');
select is(pg_temp.outcome(format($$select private.link_finance_instrument_transaction(pg_temp.id('0010'),
    pg_temp.id('0001'), 'purchase_out', array[pg_temp.id('1001')], %L)$$, pg_temp.paid_by('1021'))),
  '23505: Linked transaction already belongs to another kind of entry', 'a payment the app made is not shared');

select is(pg_temp.outcome($$select pg_temp.link('1001,1021', '9003', null, null)$$),
  '55000: Linked transaction was made with this entry; void the entry to change it', 'one entry that cannot be linked stops the others');
select is(pg_temp.paid_by('1001'), null::uuid, 'and nothing is linked');
select is(pg_temp.outcome($$select pg_temp.link('1001,1001', '9003')$$),
  '22023: Linked transaction needs 1 to 200 different entries', 'an entry is named once');
select is(pg_temp.outcome($$select private.link_finance_instrument_transaction(pg_temp.id('0010'), pg_temp.id('0001'),
    'purchase_out', '{}', pg_temp.id('9003'))$$),
  '22023: Linked transaction needs 1 to 200 different entries', 'no entry is no request');

-- 4. The same checks as on creation
select pg_temp.pay('9011', 300), pg_temp.pay('9012', -300, '0101'), pg_temp.pay('9013', -300, '0103'),
  pg_temp.pay('9014', -300, '0104'), pg_temp.pay('9015', -300, '0102', true), pg_temp.pay('9016', -300);
select is(pg_temp.outcome($$select pg_temp.link('1001', '9011')$$), '22023: Invalid purchase_out transaction leg', 'money in is no payment');
select is(pg_temp.outcome($$select pg_temp.link('1001', '9012')$$), '22023: Invalid purchase_out transaction leg', 'the holding wallet does not pay');
select is(pg_temp.outcome($$select pg_temp.link('1001', '9013')$$), '22023: Wallet currency must match the product currency', 'another currency is refused');
select is(pg_temp.outcome($$select pg_temp.link('1001', '9014')$$), 'P0002: Resource not found', 'a transaction elsewhere does not exist here');
select is(pg_temp.outcome($$select pg_temp.link('1001', '9015')$$),
  '22023: Non-confidential lot cannot link a confidential transaction', 'a hidden payment does not fit a lot everybody sees');
select is(pg_temp.outcome($$select pg_temp.link('1001', '9016', null, null, 'sale_return')$$),
  '22023: Linked transaction role must be purchase_out, purchase_in or coupon', 'a sale is not linked later');
select is(pg_temp.outcome($$select pg_temp.link('1001', '9016', null, null, 'purchase_out', '0003')$$),
  '42501: Insufficient permissions', 'reading is not enough');
select is(pg_temp.outcome($$select private.link_finance_instrument_transaction(pg_temp.id('0011'), pg_temp.id('0001'),
    'purchase_out', array[pg_temp.id('1001')], pg_temp.id('9014'))$$), 'P0002: Resource not found', 'a lot elsewhere does not exist here');
select is(pg_temp.outcome($$select pg_temp.link('1013', '9016', null, 130)$$),
  '55000: Linked transaction needs an entry that is in force', 'a void lot gets no payment');
select lives_ok($$select pg_temp.buy('1031', 3, 300, null, null, true)$$, 'a hidden lot');
select is(pg_temp.outcome($$select pg_temp.link('1031', '9015', null, null, 'purchase_out', '0002')$$),
  '42501: Insufficient permissions for confidential instruments', 'a hidden lot needs the right to change it');
select lives_ok($$select pg_temp.link('1031', '9015')$$, 'with the right it links a hidden payment');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled)
  values (pg_temp.id('0051'), pg_temp.id('0010'), 'update_confidential_transactions', true);
select is(pg_temp.outcome($$select pg_temp.link('1031', '9015', null, 5, 'purchase_out', '0002')$$),
  '42501: Insufficient permissions for confidential instruments', 'who may not see a hidden amount is not told its rest');
delete from public.workspace_role_permissions
  where role_id = pg_temp.id('0051') and permission = 'update_confidential_transactions';
select is(pg_temp.outcome($$select pg_temp.link('1031', null, '9015', null, 'purchase_out', '0002')$$),
  '42501: Insufficient permissions for confidential instruments', 'and only with the right it is taken off again');

-- 5. After a partial sale the payment stays with the lot that was bought
select private.dispose_finance_instrument_lot(pg_temp.id('0010'), pg_temp.id('0001'), pg_temp.id('3001'),
  pg_temp.id('1001'), date '2026-02-10', 1, 'Synthetic Buyer', pg_temp.id('0102'));
select lives_ok($$select private.link_finance_instrument_transaction(pg_temp.id('0010'), pg_temp.id('0001'), 'purchase_out', array[l.id],
    pg_temp.id('9016')) from private.finance_instrument_lots l where l.parent_lot_id = pg_temp.id('1001')$$,
  'linking from the lot that is left links the whole purchase');
select is((select array[lot_id::text, explained_amount::text] from private.finance_instrument_transactions
    where transaction_id = pg_temp.id('9016')), array[pg_temp.id('1001')::text, '300'], 'for all three certificates');

-- 6. Coupons
create function pg_temp.coupon(p_id text, p_lot text, p_each bigint, p_link text default null, p_day date default '2026-03-10')
returns jsonb language sql as $$
  select private.record_finance_instrument_coupon(p_ws_id => pg_temp.id('0010'), p_actor_id => pg_temp.id('0001'),
    p_id => pg_temp.id(p_id), p_lot_id => pg_temp.id(p_lot), p_pay_date => p_day,
    p_amount_per_certificate => p_each, p_link_transaction_id => pg_temp.id(p_link))
$$;
select pg_temp.pay('9021', 50), pg_temp.pay('9022', 30), pg_temp.pay('9023', 50, '0101');
select lives_ok($$select pg_temp.coupon('2001', '1011', 10), pg_temp.coupon('2002', '1012', 10)$$, 'two coupons without a wallet');
select is(pg_temp.outcome($$select pg_temp.coupon('2003', '1014', 10, '9021')$$),
  '22023: Linked transaction amount must match the coupon amount', 'an ordinary coupon still needs its exact amount');
select is(pg_temp.outcome($$select pg_temp.link('2001', '9021', null, null, 'coupon')$$),
  '22000: Linked transaction has a rest of 20 that no entry explains', 'one of two coupons does not explain their receipt');
select lives_ok($$select pg_temp.link('2002,2001', '9021', null, null, 'coupon')$$, 'one receipt pays the coupons of two lots in one step');
select is((select array[receiving_wallet_id, transaction_id] from private.finance_instrument_coupons where id = pg_temp.id('2002')),
  array[pg_temp.id('0102'), pg_temp.id('9021')], 'the coupon knows its wallet and transaction');
select lives_ok($$select pg_temp.link('2001', '9022', '9021', null, 'coupon')$$, 'a coupon link can be replaced');
select is((select transaction_id from private.finance_instrument_coupons where id = pg_temp.id('2001')), pg_temp.id('9022'), 'on the coupon too');
select is(pg_temp.outcome($$select pg_temp.link('1014', '9022', null, null, 'coupon')$$), 'P0002: Resource not found', 'a lot is no coupon');
select pg_temp.pay('9024', -171);
select is(pg_temp.outcome($$select pg_temp.link('1014', '9024'), pg_temp.link('2001', '9024', '9022', null, 'coupon')$$),
  '22023: Invalid coupon transaction leg', 'a purchase and a coupon do not share a transaction');
select lives_ok($$select pg_temp.void('coupon', '2001')$$, 'a linked coupon can be voided');
select is(exists (select 1 from public.wallet_transactions where id = pg_temp.id('9022')), true, 'its receipt stays');

-- 7. Hiding a lot whose payment also pays for a lot everybody sees
create function pg_temp.hide(p_lot text) returns jsonb language sql as $$
  select private.update_finance_instrument_lot(p_ws_id => pg_temp.id('0010'), p_actor_id => pg_temp.id('0001'),
    p_lot_id => pg_temp.id(p_lot), p_is_confidential => true)
$$;
select is(pg_temp.outcome($$select pg_temp.hide('1011')$$),
  '55000: Cannot mark lot confidential while it shares a transaction with a lot that is not; take the link off first',
  'a shared payment is not hidden for the other lot');
select is((select is_amount_confidential from public.wallet_transactions where id = pg_temp.id('9002')), false, 'and stays as it was');
select lives_ok($$select pg_temp.hide('1001')$$, 'a lot with a payment of its own can be hidden, sold part included');
select is((select is_amount_confidential from public.wallet_transactions where id = pg_temp.id('9016')), true, 'its payment is hidden with it');

-- 8. Purchase and line
update private.finance_instrument_lots set purchase_id = pg_temp.id('7001'), line_label = '1', bank_reference = 'R1' where id = pg_temp.id('1011');
select throws_ok($$update private.finance_instrument_lots set purchase_id = pg_temp.id('7002') where id = pg_temp.id('1011')$$, '55000', null, 'a purchase is fixed');
select throws_ok($$update private.finance_instrument_lots set line_label = '2' where id = pg_temp.id('1011')$$, '55000', null, 'a line is fixed');
select throws_ok($$update private.finance_instrument_lots set line_label = '1', bank_reference = 'R1' where id = pg_temp.id('1012')$$, '23505', null, 'a line is entered once');
select lives_ok($$update private.finance_instrument_lots set line_label = '1', bank_reference = 'R2' where id = pg_temp.id('1012')$$, 'another confirmation has a line 1 too');
select throws_ok($$update private.finance_instrument_lots set line_label = ' 3' where id = pg_temp.id('1014')$$, '23514', null, 'a line has no spaces around it');

-- 9. Rights
select is((select string_agg(r || ' ' || p, ', ') from unnest(array['anon', 'authenticated']) r,
    unnest(array['select', 'insert', 'update', 'delete']) p
    where has_table_privilege(r, 'private.finance_instrument_link_rests', p)), null, 'clients cannot use the table of rests');
select is((select relrowsecurity from pg_class where oid = 'private.finance_instrument_link_rests'::regclass), true, 'row security is on');
select is((select string_agg(p.proname, ', ') from pg_proc p, unnest(array['anon', 'authenticated']) r
    where p.pronamespace = 'private'::regnamespace and p.proname in ('link_finance_instrument_transaction',
      'finance_instrument_settle_link', 'trg_finance_instrument_tx_rest_reset', 'trg_finance_instrument_lot_hide_guard')
      and has_function_privilege(r, p.oid, 'execute')), null, 'clients cannot call the functions');
select is(has_function_privilege('service_role', 'private.link_finance_instrument_transaction(uuid,uuid,text,uuid[],uuid,uuid,bigint)', 'execute'), true, 'the server can');
set local role service_role;
select lives_ok($$select private.link_finance_instrument_transaction('16819000-0000-4000-8000-000000000010',
  '16819000-0000-4000-8000-000000000001', 'purchase_out', array['16819000-0000-4000-8000-000000001014'::uuid], '16819000-0000-4000-8000-000000009024')$$,
  'and its own rights are enough');
select lives_ok($$select private.void_finance_instrument_event('16819000-0000-4000-8000-000000000010',
  '16819000-0000-4000-8000-000000000001', 'lot', '16819000-0000-4000-8000-000000001014')$$, 'for voiding as well');
reset role;

-- 10. A workspace takes everything with it
select lives_ok($$delete from public.workspaces where id = pg_temp.id('0010')$$, 'the workspace can be deleted');
set constraints all immediate;
select is((select count(*) from private.finance_instrument_link_rests where ws_id = pg_temp.id('0010')), 0::bigint, 'with its confirmed rests');

select * from finish();
rollback;
