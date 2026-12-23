-- Deleting a sale is one statement on finance_invoices. When a record still needs
-- the invoice, nothing changes; otherwise lines, promotions and payment go with
-- it and the stock comes back once. Synthetic fixtures.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);

create function pg_temp.sid(n int) returns uuid language sql immutable as
  $$ select ('00000000-0000-4000-8000-0000005a1' || lpad(n::text, 3, '0'))::uuid $$;

insert into public.users(id, display_name) values (pg_temp.sid(1), 'Synthetic sale owner') on conflict (id) do nothing;
insert into public.workspaces(id, name, creator_id, personal) values (pg_temp.sid(2), 'Sale delete fixture', pg_temp.sid(1), false);
insert into public.workspace_users(id, ws_id, full_name) values (pg_temp.sid(3), pg_temp.sid(2), 'Synthetic buyer');
insert into private.inventory_owners(id, ws_id, name) values (pg_temp.sid(4), pg_temp.sid(2), 'Owner');
insert into private.inventory_units(id, ws_id, name) values (pg_temp.sid(5), pg_temp.sid(2), 'Piece');
insert into private.inventory_warehouses(id, ws_id, name) values (pg_temp.sid(6), pg_temp.sid(2), 'Counter');
insert into public.product_categories(id, ws_id, name) values (pg_temp.sid(7), pg_temp.sid(2), 'Drinks');
insert into public.workspace_products(id, ws_id, name, owner_id, category_id)
  values (pg_temp.sid(8), pg_temp.sid(2), 'Coffee', pg_temp.sid(4), pg_temp.sid(7));
insert into private.inventory_products(product_id, unit_id, warehouse_id, amount, price)
  values (pg_temp.sid(8), pg_temp.sid(5), pg_temp.sid(6), 7, 100);
insert into private.workspace_promotions(id, ws_id, name, code, value, use_ratio)
  values (pg_temp.sid(9), pg_temp.sid(2), 'Synthetic reward', 'REWARD', 25, true);
insert into private.workspace_wallets(id, ws_id, name) values (pg_temp.sid(10), pg_temp.sid(2), 'Till');
insert into public.transaction_categories(id, ws_id, name, is_expense) values (pg_temp.sid(11), pg_temp.sid(2), 'Sales', false);

insert into public.finance_invoices(id, ws_id, wallet_id, category_id, customer_id, price, notice)
  values (pg_temp.sid(20), pg_temp.sid(2), pg_temp.sid(10), pg_temp.sid(11), pg_temp.sid(3), 200, 'Synthetic sale');
insert into public.finance_invoice_products(invoice_id, product_id, unit_id, warehouse_id, amount, price)
  values (pg_temp.sid(20), pg_temp.sid(8), pg_temp.sid(5), pg_temp.sid(6), 2, 100);
insert into public.finance_invoice_promotions(invoice_id, promo_id, code, value, use_ratio)
  values (pg_temp.sid(20), pg_temp.sid(9), 'REWARD', 25, true);

-- A locked fee that needs the invoice.
insert into public.fee_locks(id, ws_id, student_id, period_month, status, revision, locked_at)
  values (pg_temp.sid(12), pg_temp.sid(2), pg_temp.sid(3), '2026-12-01', 'locked', 1, now());
insert into public.fee_lock_revisions(fee_lock_id, ws_id, revision, total_amount, snapshot)
  values (pg_temp.sid(12), pg_temp.sid(2), 1, 200, '{}');
insert into public.fee_lock_invoice_links(ws_id, invoice_id, fee_lock_id, fee_lock_revision, suggested_total, charged_total)
  values (pg_temp.sid(2), pg_temp.sid(20), pg_temp.sid(12), 1, 200, 200);

-- Invoices, lines, promotions, payments and the stock that is left.
create function pg_temp.state() returns text language sql as $$
  select concat_ws(',',
    (select count(*) from public.finance_invoices where id = pg_temp.sid(20)),
    (select count(*) from public.finance_invoice_products where invoice_id = pg_temp.sid(20)),
    (select count(*) from public.finance_invoice_promotions where invoice_id = pg_temp.sid(20)),
    (select count(*) from public.wallet_transactions where wallet_id = pg_temp.sid(10)),
    (select amount::int from private.inventory_products where product_id = pg_temp.sid(8)))
$$;

select is(pg_temp.state(), '1,1,1,1,5', 'the sale has one line, one promotion and one payment, and took its stock');

set local role service_role;
select throws_ok($$delete from public.finance_invoices where id = '00000000-0000-4000-8000-0000005a1020' and ws_id = '00000000-0000-4000-8000-0000005a1002'$$,
  '23503', null, 'a sale that a locked fee needs is not deleted');
reset role;
select is(pg_temp.state(), '1,1,1,1,5', 'a refused delete keeps the sale, its lines, promotion, payment and stock');

delete from public.fee_lock_invoice_links where invoice_id = pg_temp.sid(20);
set local role service_role;
select results_eq($$delete from public.finance_invoices where id = '00000000-0000-4000-8000-0000005a1020' and ws_id = '00000000-0000-4000-8000-0000005a1009' returning 1$$,
  $$select 1 where false$$, 'another workspace deletes nothing');
select results_eq($$delete from public.finance_invoices where id = '00000000-0000-4000-8000-0000005a1020' and ws_id = '00000000-0000-4000-8000-0000005a1002' returning 1$$,
  $$select 1$$, 'the retry deletes the sale');
reset role;
select is(pg_temp.state(), '0,0,0,0,7', 'everything goes with the sale and the stock comes back');

set local role service_role;
select results_eq($$delete from public.finance_invoices where id = '00000000-0000-4000-8000-0000005a1020' and ws_id = '00000000-0000-4000-8000-0000005a1002' returning 1$$,
  $$select 1 where false$$, 'a second delete finds no sale');
select lives_ok($$insert into public.product_stock_changes(product_id, unit_id, warehouse_id, amount, creator_id) values
  ('00000000-0000-4000-8000-0000005a1008', '00000000-0000-4000-8000-0000005a1005', '00000000-0000-4000-8000-0000005a1006', 2, '00000000-0000-4000-8000-0000005a1003')$$,
  'the stock history can be written afterwards');
reset role;
select is(pg_temp.state(), '0,0,0,0,7', 'neither a second delete nor the history changes the stock again');

select * from finish();
rollback;
