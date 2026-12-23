-- Finance instruments, products, rate tables, lots and coupons from one file.
-- Amounts are invented.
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
$$ select ('16823000-0000-4000-8000-00000000' || p)::uuid $$;

insert into public.users (id) values (pg_temp.id('0001')), (pg_temp.id('0002')), (pg_temp.id('0003'));
insert into public.workspaces (id, name, personal, creator_id) values
  (pg_temp.id('0010'), 'Synthetic Import WS', false, pg_temp.id('0001')),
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

-- Two versions of the rates, a purchase of two lines with one payment, a lot of
-- its own, and coupons.
create temporary table f as select jsonb_build_object(
  'products', jsonb_build_array(jsonb_build_object('key', 'p', 'issuer_name', 'Synthetic Bank', 'product_name', 'Synthetic CD',
    'currency', 'VND', 'holding_wallet_id', pg_temp.id('0101'), 'face_value', 100)),
  'rate_tables', '[
    {"product": "p", "effective_from": "2026-01-01", "bands": [{"min_days": 1, "max_days": 1830}],
     "tiers": [{"min_amount": 0, "max_amount": 400}, {"min_amount": 401, "max_amount": null}],
     "cells": [{"band_index": 0, "tier_index": 0, "annual_rate": 7.7}, {"band_index": 0, "tier_index": 1, "annual_rate": 8.1}]},
    {"product": "p", "effective_from": "2025-01-01", "bands": [{"min_days": 1, "max_days": 1830}],
     "tiers": [{"min_amount": 0, "max_amount": null}], "cells": [{"band_index": 0, "tier_index": 0, "annual_rate": 7.1}]}]'::jsonb,
  'lots', '[
    {"product": "p", "purchase": "x", "bank_reference": "R1", "line": "1", "quantity": 3, "price_paid": 330, "purchase_date": "2026-01-10", "tier_index": 1},
    {"product": "p", "purchase": "x", "bank_reference": "R1", "line": "2", "quantity": 2, "price_paid": 500, "purchase_date": "2026-01-10", "tier_index": 1},
    {"product": "p", "bank_reference": "R2", "line": "1", "quantity": 1, "purchase_date": "2025-06-10"}]'::jsonb,
  'coupons', '[
    {"product": "p", "bank_reference": "R1", "line": "1", "pay_date": "2026-03-10", "amount_total": 31},
    {"product": "p", "bank_reference": "R2", "line": "1", "pay_date": "2025-09-10", "amount_per_certificate": 4}]'::jsonb) as v;
create function pg_temp.import(p_file jsonb, p_apply boolean default false, p_digest text default null, p_actor text default '0001', p_ws text default '0010')
returns jsonb language sql as $$ select private.import_finance_instruments(pg_temp.id(p_ws), pg_temp.id(p_actor), p_file, p_apply, p_digest) $$;
create function pg_temp.file(p_path text[], p_value jsonb) returns jsonb language sql as $$ select jsonb_set(v, p_path, p_value) from f $$;
-- 'new new existing | ...' for products, rate tables, lots and coupons.
create function pg_temp.says(p jsonb) returns text language sql as $$
  select string_agg((select coalesce(string_agg(concat_ws(':', e->>'status', e->'needs', e->'fields', e->>'problem'), ' ' order by (e->>'position')::int), '-')
    from jsonb_array_elements(p->n) e), ' | ' order by o) from unnest(array['products', 'rate_tables', 'lots', 'coupons']) with ordinality u (n, o) $$;
create function pg_temp.rows() returns bigint language sql as $$
  select (select count(*) from private.finance_instrument_products) + (select count(*) from private.finance_rate_tables)
    + (select count(*) from private.finance_instrument_lots) + (select count(*) from private.finance_instrument_coupons) $$;
create temporary table n as select pg_temp.rows() as before;

-- 1. Looking
create temporary table shown as select pg_temp.import(v) as v from f;
select is(pg_temp.says(v), 'new | new new | new new new | new new', 'everything is new') from shown;
select is(v->'new', '8'::jsonb, 'eight entries') from shown;
select is(jsonb_path_exists(v, '$.*[*].id') or jsonb_path_exists(v, '$.*[*].new_id'), false, 'without ids, because nothing was made') from shown;
select is(pg_temp.rows(), before, 'nothing is saved') from n;
select is((pg_temp.import(f.v))->>'digest', shown.v->>'digest', 'looking again shows the same') from f, shown;

-- 2. Saving
select is(pg_temp.outcome($$select pg_temp.import(v, true) from f$$), 'P0409: Import is no longer what was shown; look at it again before saving', 'nothing is saved unseen');
select is(pg_temp.outcome($$select pg_temp.import(pg_temp.file('{lots,0,price_paid}', '333'), true, v->>'digest') from shown$$),
  'P0409: Import is no longer what was shown; look at it again before saving', 'nor another file than the one shown');
create temporary table saved as select pg_temp.import(f.v, true, shown.v->>'digest') as v from f, shown;
select is(v->>'saved', 'true', 'what was shown is saved') from saved;
select is(pg_temp.rows(), before + 8, 'all of it') from n;
select is((select array_agg(concat_ws(' ', l.line_label, l.quantity, coalesce(l.price_per_certificate, l.face_value), l.tier_index) order by l.bank_reference, l.line_label)
    from private.finance_instrument_lots l), array['1 3 110 1', '2 2 250 1', '1 1 100 0'], 'with line, price and tier');
select is((select count(distinct purchase_id) || ' ' || count(purchase_id) from private.finance_instrument_lots), '1 2', 'the two lines are one purchase');
select is((select array_agg(concat_ws(' ', status, effective_from, effective_to) order by effective_from) from private.finance_rate_tables),
  array['superseded 2025-01-01 2025-12-31', 'active 2026-01-01'], 'the versions follow each other, in whatever order the file has them');
select is((select array_agg(amount || ' ' || amount_per_certificate order by pay_date) from private.finance_instrument_coupons), array['4 4', '31 10'], 'coupons in total or per certificate');
select is((select count(*) from public.wallet_transactions), 0::bigint, 'and no wallet changes');
select is((select v->'lots'->0->>'id' from saved), (select id::text from private.finance_instrument_lots where bank_reference = 'R1' and line_label = '1'), 'the answer names the lots');

-- 3. The same file again
select is(pg_temp.says(pg_temp.import(v)), 'existing | existing existing | existing existing existing | existing existing', 'everything is already there') from f;
select is((select r->>'saved' from f, shown, pg_temp.import(f.v, true, shown.v->>'digest') r), 'false', 'saving again is a repeated request');
select is(pg_temp.rows(), before + 8, 'and makes nothing twice') from n;
select is(pg_temp.says(pg_temp.import(pg_temp.file('{rate_tables,0,cells}', '[{"band_index": 0, "tier_index": 1, "annual_rate": 8.1000}, {"band_index": 0, "tier_index": 0, "annual_rate": 7.70}]'))),
  'existing | existing existing | existing existing existing | existing existing', 'the same rates written another way are the same');

-- 4. The same key with other values
select is(pg_temp.says(pg_temp.import(pg_temp.file('{lots,0}', '{"product": "p", "bank_reference": " R1 ", "line": " 1", "quantity": 2, "price_paid": 220, "purchase_date": "2026-01-11", "tier_index": 0}'))),
  'existing | existing existing | conflict:["quantity", "price_paid", "purchase_date", "tier_index"] existing existing | existing existing', 'a line with other values names them');
select is(pg_temp.says(pg_temp.import(pg_temp.file('{coupons,0,amount_total}', '32'))), 'existing | existing existing | existing existing existing | conflict:["amount"] existing', 'so does a coupon');
select is(pg_temp.says(pg_temp.import(pg_temp.file('{rate_tables,1,cells,0,annual_rate}', '7.2'))), 'existing | existing conflict:["rates"] | existing existing existing | existing existing', 'and a rate table');
select is(pg_temp.says(pg_temp.import(pg_temp.file('{products,0,face_value}', '200'))),
  'conflict:["face_value"] | incomplete:["product"] incomplete:["product"] | incomplete:["product"] incomplete:["product"] incomplete:["product"] | incomplete:["lot"] incomplete:["lot"]',
  'and a product, which the rest waits for');
select is(pg_temp.outcome($$select pg_temp.import(pg_temp.file('{coupons,0,amount_total}', '32'), true, 'any')$$),
  '22023: Import has 1 entries that need attention; nothing was saved', 'a file with a conflict is not saved');

-- 5. New lines next to old ones
create temporary table g as select jsonb_set(v, '{lots}', (v->'lots') || '[
  {"product": "p", "purchase": "x", "bank_reference": "R1", "line": "3", "quantity": 1, "price_paid": 170, "purchase_date": "2026-01-10", "tier_index": 1}]') as v from f;
select is(pg_temp.says(pg_temp.import(v)), 'existing | existing existing | existing existing existing new | existing existing', 'only the added line is new') from g;
select is((select count(*) from private.finance_instrument_lots), 3::bigint, 'looking left nothing behind');
select is(pg_temp.outcome($q$do $do$ begin perform pg_temp.import(v, true, pg_temp.import(v)->>'digest') from g;
  if (select count(distinct purchase_id) || ' ' || count(purchase_id) from private.finance_instrument_lots) <> '1 3' then raise 'apart'; end if; end $do$ $q$),
  'accepted', 'it joins the purchase that is there');
select private.void_finance_instrument_event(pg_temp.id('0010'), pg_temp.id('0001'), 'coupon', id) from private.finance_instrument_coupons where amount = 31;
select private.void_finance_instrument_event(pg_temp.id('0010'), pg_temp.id('0001'), 'lot', id) from private.finance_instrument_lots where bank_reference = 'R1' and line_label = '1';
select is(pg_temp.says(pg_temp.import(v)), 'existing | existing existing | new existing existing | new existing', 'a voided line can be imported again') from f;

-- 6. What is missing
create function pg_temp.lot(p_more jsonb) returns text language sql as $$
  select split_part(pg_temp.says(pg_temp.import(pg_temp.file('{lots}', jsonb_build_array(
    '{"product": "p", "bank_reference": "R3", "line": "1", "quantity": 3, "price_paid": 330, "purchase_date": "2026-01-10", "tier_index": 1}'::jsonb || p_more)) - 'coupons')), ' | ', 3) $$;
select is(pg_temp.lot('{}'), 'new', 'a complete line');
select is(pg_temp.lot('{"line": " "}'), 'incomplete:["line"]', 'a line needs a number');
select is(pg_temp.lot('{"line": null, "tier_index": null}'), 'incomplete:["line", "tier"]', 'and a tier when the table has several');
select is(pg_temp.lot('{"tier_index": null, "purchase_date": "2025-06-10"}'), 'new', 'one tier needs no choice');
select is(pg_temp.lot('{"tier_index": 5}'), 'error:Rate table has no such tier', 'a tier that does not exist');
select is(pg_temp.lot('{"price_paid": 331}'), 'error:Price paid must divide evenly by the quantity; enter certificates with different prices as separate lots', 'an uneven price');
select is(pg_temp.lot('{"purchase_date": "2024-06-10"}'), 'error:Import line has no rate table for its purchase date', 'a day before the first table');
select is(pg_temp.lot('{"product": "q"}'), 'incomplete:["product"]', 'a product that is not in the file');
select is(split_part(pg_temp.says(pg_temp.import(pg_temp.file('{lots}', (select v->'lots' || jsonb_build_array(v->'lots'->1) from f)))), ' | ', 3),
  'new existing existing error:Import file has this entry twice', 'the same line twice');
select is(split_part(pg_temp.says(pg_temp.import(pg_temp.file('{coupons}', (select jsonb_build_array(v->'coupons'->0, v->'coupons'->0, v->'coupons'->0 || '{"sequence": 2}') from f)))), ' | ', 4),
  'new error:Import file has this entry twice new', 'the same coupon twice, unless it says it is a second one');
select is(split_part(pg_temp.says(pg_temp.import(pg_temp.file('{coupons,0,pay_date}', '"2026-01-01"'))), ' | ', 4),
  'error:Coupon pay_date cannot precede lot purchase_date existing', 'a coupon before the purchase');

-- 7. A lot entered by hand
select private.create_finance_instrument_lot(p_ws_id => pg_temp.id('0010'), p_actor_id => pg_temp.id('0001'), p_id => pg_temp.id('1001'),
  p_product_id => (select id from private.finance_instrument_products), p_quantity => 3, p_purchase_date => '2026-01-10', p_price_paid => 330, p_tier_index => 1);
select is(pg_temp.import(v)->'lots'->0->>'similar_lot_id', pg_temp.id('1001')::text, 'is pointed out, because it may be the same') from f;
select is(pg_temp.import(pg_temp.file('{lots,0,price_paid}', '333'))->'lots'->0->'similar_lot_id', null, 'but not one with another price');

-- 8. After a partial sale
select private.dispose_finance_instrument_lot(pg_temp.id('0010'), pg_temp.id('0001'), pg_temp.id('3001'),
  (select id from private.finance_instrument_lots where bank_reference = 'R1' and line_label = '2'), date '2026-02-10', 1, 'Synthetic Buyer', pg_temp.id('0102'));
select is(split_part(pg_temp.says(pg_temp.import(v)), ' | ', 3), 'new existing existing', 'the line still is what was bought') from f;
create temporary table h as select pg_temp.file('{coupons}', '[{"product": "p", "bank_reference": "R1", "line": "2", "pay_date": "2026-03-10", "amount_total": 9}]') as v;
select is((select r->>'saved' from h, pg_temp.import(v, true, pg_temp.import(v)->>'digest') r), 'true', 'a coupon after the sale');
select is((select l.quantity || ' ' || c.amount from private.finance_instrument_coupons c join private.finance_instrument_lots l on l.id = c.lot_id where c.amount = 9), '1 9', 'goes to what is left');
select is(pg_temp.says(pg_temp.import(v)), 'existing | existing existing | existing existing existing | existing', 'and is found there again') from h;

-- 9. Older rates added later, and dates that do not fit
create function pg_temp.table(p_from text, p_to text default null) returns text language sql as $$
  select split_part(pg_temp.says(pg_temp.import(pg_temp.file('{rate_tables}', (select jsonb_build_array(v->'rate_tables'->1 || jsonb_build_object('effective_from', p_from, 'effective_to', p_to)) from f)))), ' | ', 2) $$;
select is(pg_temp.table('2024-01-01'), 'new', 'a version before all others ends when the next one starts');
select is(pg_temp.table('2025-03-01'), 'error:Import rate table overlaps a version that is already there', 'one inside another version does not fit');
select is(pg_temp.table('2024-01-01', '2025-02-01'), 'error:Import rate table overlaps a version that is already there', 'nor one that ends too late');

-- 10. Who may
select is(pg_temp.outcome($$select pg_temp.import(v, false, null, '0003') from f$$), '42501: Insufficient permissions', 'reading is not enough');
select is(pg_temp.outcome($$select pg_temp.import(pg_temp.file('{lots,0}', v->'lots'->0 || '{"line": "9", "is_confidential": true}'), false, null, '0002') from f$$),
  '42501: Insufficient permissions for confidential instruments', 'a hidden line needs its right');
select is(split_part(pg_temp.says(pg_temp.import(pg_temp.file('{lots,0,is_confidential}', 'true'))), ' | ', 3),
  'conflict:["is_confidential"] existing existing', 'a line that should be hidden and is not is pointed out');
select is(split_part(pg_temp.says(pg_temp.import(v, false, null, '0001', '0011')), ' | ', 1), 'error:Resource not found', 'a wallet elsewhere does not exist here') from f;
select private.update_finance_instrument_lot(p_ws_id => pg_temp.id('0010'), p_actor_id => pg_temp.id('0001'),
  p_lot_id => (select id from private.finance_instrument_lots where bank_reference = 'R2'), p_is_confidential => true);
select is((select r->'lots'->2 from pg_temp.import(pg_temp.file('{lots,2,quantity}', '2'), false, null, '0002') r),
  '{"status": "error", "problem": "Import line is already entered and hidden from you", "position": 3}', 'a hidden line gives none of its values away');
select is(pg_temp.outcome($$select pg_temp.import(jsonb_build_object('lots', (select jsonb_agg(i) from generate_series(1, 201) i)))$$),
  '22023: Import takes at most 10 products, 20 rate tables, 200 lots and 500 coupons', 'a file has a limit');
select is(pg_temp.outcome($$select pg_temp.import('{"lots": {}}')$$),
  '22023: Import takes at most 10 products, 20 rate tables, 200 lots and 500 coupons', 'and lists');
select is(pg_temp.import('{}') - 'digest', '{"products": [], "rate_tables": [], "lots": [], "coupons": [], "new": 0, "problems": 0, "saved": false}', 'an empty file does nothing');
select is((select string_agg(distinct p.proname, ', ') from pg_proc p, unnest(array['anon', 'authenticated']) r
    where p.pronamespace = 'private'::regnamespace and p.proname in ('import_finance_instruments', 'finance_rate_grid_key')
      and has_function_privilege(r, p.oid, 'execute')), null, 'clients cannot call the functions');
grant select on f to service_role;
set local role service_role;
select is((select (r->>'saved') from f, private.import_finance_instruments('16823000-0000-4000-8000-000000000010', '16823000-0000-4000-8000-000000000001', v, true,
    private.import_finance_instruments('16823000-0000-4000-8000-000000000010', '16823000-0000-4000-8000-000000000001', v)->>'digest') r),
  'true', 'the rights of the server are enough');
reset role;

select * from finish();
rollback;
