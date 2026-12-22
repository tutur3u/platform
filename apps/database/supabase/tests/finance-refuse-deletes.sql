begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(51);

create function pg_temp.frd(n integer) returns uuid language sql immutable
as $$ select ('00223050-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.refusal_detail(statement text) returns text language plpgsql as $$
declare refusal text;
begin
  execute statement;
  return null;
exception when foreign_key_violation then
  get stacked diagnostics refusal = pg_exception_detail;
  return refusal;
end;
$$;
grant execute on function pg_temp.frd(integer) to authenticated, service_role;

insert into auth.users(id) values (pg_temp.frd(1)), (pg_temp.frd(2)), (pg_temp.frd(3));
insert into public.users(id) values (pg_temp.frd(1)), (pg_temp.frd(2)), (pg_temp.frd(3)) on conflict do nothing;
insert into public.workspaces(id, name, creator_id, personal) values
  (pg_temp.frd(10), 'Refused deletes', pg_temp.frd(1), false),
  (pg_temp.frd(11), 'Deleted directly', pg_temp.frd(1), false),
  (pg_temp.frd(12), 'Deleted by its owner', pg_temp.frd(1), false),
  (pg_temp.frd(13), 'Owner account deleted', pg_temp.frd(3), false),
  (pg_temp.frd(14), 'Deleted in the opposite order', pg_temp.frd(1), false),
  (pg_temp.frd(15), 'Payments go with their category', pg_temp.frd(1), false),
  (pg_temp.frd(16), 'Payments go with their wallet', pg_temp.frd(1), false);
insert into public.workspace_members(ws_id, user_id, type)
values (pg_temp.frd(10), pg_temp.frd(2), 'MEMBER') on conflict do nothing;
delete from public.workspace_default_permissions where ws_id = pg_temp.frd(10);

-- The same records in each workspace: a transfer between two wallets, a
-- transfer inside one wallet, an invoice with its payment, and one paid into
-- another wallet.
create function pg_temp.fill(ws integer, base integer) returns void language plpgsql as $$
begin
  insert into private.workspace_wallets(id, ws_id, name, currency) values
    (pg_temp.frd(base + 1), pg_temp.frd(ws), 'Cash', 'VND'),
    (pg_temp.frd(base + 2), pg_temp.frd(ws), 'Bank', 'VND'),
    (pg_temp.frd(base + 3), pg_temp.frd(ws), 'Till', 'VND'),
    (pg_temp.frd(base + 5), pg_temp.frd(ws), 'Counter', 'VND'),
    (pg_temp.frd(base + 6), pg_temp.frd(ws), 'Card', 'VND');
  insert into public.transaction_categories(id, ws_id, name, is_expense) values
    (pg_temp.frd(base + 11), pg_temp.frd(ws), 'Rent', true),
    (pg_temp.frd(base + 12), pg_temp.frd(ws), 'Tuition', false),
    (pg_temp.frd(base + 13), pg_temp.frd(ws), 'Unused', false),
    (pg_temp.frd(base + 15), pg_temp.frd(ws), 'Budgeted', true),
    (pg_temp.frd(base + 16), pg_temp.frd(ws), 'Books', false);
  insert into public.finance_budgets(ws_id, name, amount, category_id, start_date) values
    (pg_temp.frd(ws), 'Monthly', 100, pg_temp.frd(base + 15), current_date);
  insert into public.workspace_users(id, ws_id, full_name) values
    (pg_temp.frd(base + 21), pg_temp.frd(ws), 'Invoiced contact'),
    (pg_temp.frd(base + 22), pg_temp.frd(ws), 'Contact without invoices');
  insert into public.wallet_transactions(id, wallet_id, category_id, amount, taken_at) values
    (pg_temp.frd(base + 31), pg_temp.frd(base + 1), null, -5, now()),
    (pg_temp.frd(base + 32), pg_temp.frd(base + 2), null, 5, now()),
    (pg_temp.frd(base + 33), pg_temp.frd(base + 3), null, -2, now()),
    (pg_temp.frd(base + 34), pg_temp.frd(base + 3), null, 2, now()),
    (pg_temp.frd(base + 35), pg_temp.frd(base + 1), pg_temp.frd(base + 11), -9, now());
  insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id) values
    (pg_temp.frd(base + 31), pg_temp.frd(base + 32)),
    (pg_temp.frd(base + 33), pg_temp.frd(base + 34));
  -- Storing an invoice creates its payment.
  insert into public.finance_invoices(id, ws_id, wallet_id, category_id, customer_id, price) values
    (pg_temp.frd(base + 41), pg_temp.frd(ws), pg_temp.frd(base + 1), pg_temp.frd(base + 12), pg_temp.frd(base + 21), 100),
    (pg_temp.frd(base + 43), pg_temp.frd(ws), pg_temp.frd(base + 5), pg_temp.frd(base + 16), null, 60);
  update public.wallet_transactions set wallet_id = pg_temp.frd(base + 6)
  where invoice_id = pg_temp.frd(base + 43);
end;
$$;
select pg_temp.fill(10, 100);
select pg_temp.fill(11, 200);
select pg_temp.fill(12, 300);
select pg_temp.fill(13, 400);
select pg_temp.fill(14, 500);
select pg_temp.fill(15, 600);
select pg_temp.fill(16, 700);
create function pg_temp.payment(invoice integer) returns uuid language sql stable
as $$ select transaction_id from public.finance_invoices where id = pg_temp.frd(invoice) $$;
select isnt(pg_temp.payment(141), null, 'the invoice has a payment');

-- Wallets
select throws_ok('delete from private.workspace_wallets where id = pg_temp.frd(101)',
  '23503', 'WALLET_HAS_TRANSFERS', 'the sending wallet stays');
select throws_ok('delete from private.workspace_wallets where id = pg_temp.frd(102)',
  '23503', 'WALLET_HAS_TRANSFERS', 'the receiving wallet stays');
select is((select count(*) from public.wallet_transactions where wallet_id in (pg_temp.frd(101), pg_temp.frd(102))),
  4::bigint, 'a refused wallet keeps its transactions');
select lives_ok('delete from private.workspace_wallets where id = pg_temp.frd(103)',
  'a wallet whose transfers stay inside it can go');
select is((select count(*) from public.wallet_transactions where id in (pg_temp.frd(133), pg_temp.frd(134))),
  0::bigint, 'its own transactions go with it');

select throws_ok('delete from private.workspace_wallets where id = pg_temp.frd(105)',
  '23503', 'WALLET_HAS_INVOICES', 'the wallet of an invoice paid elsewhere stays');
select throws_ok('delete from private.workspace_wallets where id = pg_temp.frd(106)',
  '23503', 'WALLET_HAS_INVOICES', 'the wallet of a payment for an invoice elsewhere stays');
select is(
  (select count(*) from public.finance_invoices i join public.wallet_transactions t on t.id = i.transaction_id
   where i.id = pg_temp.frd(143)),
  1::bigint, 'the invoice and its payment stay');

-- An invoice and its payment name each other. Either side alone is enough.
create temporary table paid_elsewhere as select pg_temp.payment(143) as id;
update public.wallet_transactions set invoice_id = null where id = (select id from paid_elsewhere);
select throws_ok('delete from private.workspace_wallets where id = pg_temp.frd(106)',
  '23503', 'WALLET_HAS_INVOICES', 'the wallet stays when only the invoice names the payment');
update public.wallet_transactions set invoice_id = pg_temp.frd(143) where id = (select id from paid_elsewhere);

-- Categories
select throws_ok('delete from public.transaction_categories where id = pg_temp.frd(111)',
  '23503', 'TRANSACTION_CATEGORY_IN_USE', 'a category of a transaction stays');
update public.wallet_transactions set category_id = pg_temp.frd(111) where id = pg_temp.payment(141);
select throws_ok('delete from public.transaction_categories where id = pg_temp.frd(112)',
  '23503', 'TRANSACTION_CATEGORY_IN_USE', 'a category only an invoice uses stays');
select throws_ok('delete from public.transaction_categories where id = pg_temp.frd(115)',
  '23503', 'TRANSACTION_CATEGORY_IN_USE', 'a category of a budget stays');
select throws_ok('delete from public.transaction_categories where ws_id = pg_temp.frd(10)',
  '23503', 'TRANSACTION_CATEGORY_IN_USE', 'one used category refuses the whole statement');
select lives_ok('delete from public.transaction_categories where id = pg_temp.frd(113)',
  'an unused category can go');

-- Clients delete categories and invoices through the API.
select is(
  (select count(*) from (values ('anon'), ('authenticated')) r(role)
   cross join (values ('public.transaction_categories'), ('public.finance_invoices'),
     ('public.wallet_transactions'), ('private.workspace_wallets')) t(name)
   where has_table_privilege(r.role, t.name, 'DELETE')),
  0::bigint, 'signed-in clients cannot delete finance records directly');
select is(
  (select count(*) from (values ('public.transaction_categories'), ('public.finance_invoices'),
     ('public.wallet_transactions'), ('private.workspace_wallets')) t(name)
   where has_table_privilege('service_role', t.name, 'DELETE')),
  4::bigint, 'the API still can');
select ok(
  has_table_privilege('authenticated', 'public.transaction_categories', 'SELECT')
  and has_table_privilege('authenticated', 'public.transaction_categories', 'INSERT')
  and has_table_privilege('authenticated', 'public.transaction_categories', 'UPDATE'),
  'members keep their other rights on categories');
select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'sub', pg_temp.frd(2))::text, true);
set local role authenticated;
select throws_ok('delete from public.transaction_categories where id = pg_temp.frd(111)',
  '42501', null, 'a member cannot delete a category directly');
select throws_ok('delete from public.finance_invoices where id = pg_temp.frd(141)',
  '42501', null, 'or an invoice');
reset role;
select set_config('request.jwt.claims', '{}', true);

-- Contacts
select throws_ok('delete from public.workspace_users where id = pg_temp.frd(121)',
  '23503', 'CONTACT_HAS_INVOICES', 'a contact with invoices stays');
select lives_ok('delete from public.workspace_users where id = pg_temp.frd(122)',
  'a contact without invoices can go');

-- Payments
select throws_ok('delete from public.wallet_transactions where id = pg_temp.payment(141)',
  '23503', 'PAYMENT_HAS_INVOICE', 'the payment of an invoice stays');
select is(pg_temp.refusal_detail('delete from public.wallet_transactions where id = pg_temp.payment(141)'),
  pg_temp.frd(141)::text, 'the refusal names the invoice');
select lives_ok('delete from public.wallet_transactions where id = pg_temp.frd(135)',
  'an ordinary transaction can go');
select lives_ok('delete from public.wallet_transactions where id = pg_temp.frd(131)',
  'a transfer can go');
select is((select count(*) from public.wallet_transactions where id = pg_temp.frd(132)),
  0::bigint, 'with its other side');

-- An inventory link is cleared by deleting the payment it created.
insert into public.wallet_transactions(id, wallet_id, amount, taken_at)
values (pg_temp.frd(151), pg_temp.frd(101), 7, now());
insert into private.inventory_finance_entries(
  id, ws_id, provider, entry_kind, source_key, amount_minor, amount, currency,
  occurred_at, provider_status, reconciliation_status, wallet_transaction_id
) values
  (pg_temp.frd(152), pg_temp.frd(10), 'polar', 'sale', 'sale:free', 7, 7, 'VND', now(), 'completed', 'linked', pg_temp.frd(151)),
  (pg_temp.frd(153), pg_temp.frd(10), 'polar', 'sale', 'sale:invoiced', 100, 100, 'VND', now(), 'completed', 'linked', pg_temp.payment(141));
select is(private.bulk_unlink_inventory_finance_entries(pg_temp.frd(10), array[pg_temp.frd(152)], null),
  1, 'an inventory link can be cleared');
select throws_ok(
  'select private.bulk_unlink_inventory_finance_entries(pg_temp.frd(10), array[pg_temp.frd(153)], null)',
  '23503', 'PAYMENT_HAS_INVOICE', 'unless its payment belongs to an invoice');

-- Merging moves the invoices before the old contact goes.
insert into public.workspace_users(id, ws_id, full_name)
values (pg_temp.frd(161), pg_temp.frd(10), 'Merged contact');
select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'sub', pg_temp.frd(1))::text, true);
select is(
  (public.merge_workspace_users(pg_temp.frd(121), pg_temp.frd(161), pg_temp.frd(10))->>'success')::boolean,
  true, 'two contacts can be merged');
select set_config('request.jwt.claims', '{}', true);
select is((select customer_id from public.finance_invoices where id = pg_temp.frd(141)),
  pg_temp.frd(161), 'the invoice moves to the remaining contact');

-- Deleting an invoice removes its payment.
create temporary table deleted_payment as select pg_temp.payment(141) as id;
select lives_ok('delete from public.finance_invoices where id = pg_temp.frd(141)', 'an invoice can go');
select is((select count(*) from public.wallet_transactions where id = (select id from deleted_payment)),
  0::bigint, 'with its payment');
select lives_ok('delete from public.transaction_categories where id = pg_temp.frd(112)',
  'a category can go once nothing uses it');

-- A wallet whose only use is an invoice paid into it.
insert into private.workspace_wallets(id, ws_id, name, currency)
values (pg_temp.frd(104), pg_temp.frd(10), 'Closed', 'VND');
insert into public.transaction_categories(id, ws_id, name, is_expense)
values (pg_temp.frd(114), pg_temp.frd(10), 'Course', false);
insert into public.finance_invoices(id, ws_id, wallet_id, category_id, customer_id, price)
values (pg_temp.frd(142), pg_temp.frd(10), pg_temp.frd(104), pg_temp.frd(114), pg_temp.frd(161), 50);
select throws_ok('delete from private.workspace_wallets where id = pg_temp.frd(104)',
  '23503', 'WALLET_HAS_INVOICES', 'a wallet with an invoice stays');
delete from public.finance_invoices where id = pg_temp.frd(142);
select lives_ok('delete from private.workspace_wallets where id = pg_temp.frd(104)',
  'it can go once its invoice is gone');

-- Whole workspaces
select lives_ok('delete from public.workspaces where id = pg_temp.frd(11)',
  'a workspace with all of these records can go');
select is(public.delete_owned_workspace(pg_temp.frd(12), pg_temp.frd(1), 'Deleted by its owner'),
  'deleted', 'its owner can delete it');
select lives_ok('delete from auth.users where id = pg_temp.frd(3)',
  'an account that owns a workspace can be deleted');
select is((select count(*) from public.finance_invoices where ws_id = pg_temp.frd(13)),
  2::bigint, 'which leaves the workspace and its records in place');
select lives_ok('delete from public.workspaces where id = pg_temp.frd(13)',
  'and that workspace can still be deleted afterwards');

-- Foreign keys fire in the order of their trigger names, which a restored
-- database can change. Here wallets and invoices go last.
-- A table with deferred checks still waiting cannot be altered.
set constraints all immediate;
set constraints all deferred;
-- Makes these tables follow a deleted parent row in this order.
create function pg_temp.fire_in_order(parent regclass, children regclass[]) returns void language plpgsql as $$
declare
  target record;
begin
  for target in
    select conrelid::regclass as tbl, conname, pg_get_constraintdef(oid) as definition
    from pg_constraint
    where contype = 'f' and confrelid = parent and conrelid = any(children)
    order by array_position(children, conrelid::regclass), conname
  loop
    execute format('alter table %s drop constraint %I', target.tbl, target.conname);
    execute format('alter table %s add constraint %I %s', target.tbl, target.conname, target.definition);
  end loop;
end;
$$;
select pg_temp.fire_in_order('public.workspaces',
  array['private.workspace_wallets', 'public.finance_invoices']::regclass[]);
create function pg_temp.fires_at(tbl regclass, parent regclass default 'public.workspaces') returns text language sql stable as $$
  select min(t.tgname::text collate "C") from pg_trigger t join pg_constraint c on c.oid = t.tgconstraint
  where t.tgrelid = parent and c.conrelid = tbl
    and t.tgfoid = 'pg_catalog."RI_FKey_cascade_del"'::regproc
$$;
select ok(
  greatest(pg_temp.fires_at('public.transaction_categories'), pg_temp.fires_at('public.workspace_users')) collate "C"
  < least(pg_temp.fires_at('private.workspace_wallets'), pg_temp.fires_at('public.finance_invoices')) collate "C",
  'categories and contacts now go before wallets and invoices');
select lives_ok('delete from public.workspaces where id = pg_temp.frd(14)',
  'a workspace can go in that order too');

-- A payment can also go before its invoice: with its category, while the wallet
-- is still there, or with its wallet. Only a deleted workspace does this.
select throws_ok('delete from public.wallet_transactions where id = pg_temp.payment(643)',
  '23503', 'PAYMENT_HAS_INVOICE', 'on its own, such a payment stays');
set constraints all immediate;
set constraints all deferred;
select pg_temp.fire_in_order('public.transaction_categories',
  array['public.wallet_transactions', 'public.finance_invoices']::regclass[]);
select pg_temp.fire_in_order('private.workspace_wallets',
  array['public.wallet_transactions', 'public.finance_invoices']::regclass[]);
select ok(
  pg_temp.fires_at('public.wallet_transactions', 'public.transaction_categories') collate "C"
    < pg_temp.fires_at('public.finance_invoices', 'public.transaction_categories') collate "C"
  and pg_temp.fires_at('public.wallet_transactions', 'private.workspace_wallets') collate "C"
    < pg_temp.fires_at('public.finance_invoices', 'private.workspace_wallets') collate "C",
  'payments now go before invoices');
select lives_ok('delete from public.workspaces where id = pg_temp.frd(15)',
  'a workspace can go when payments go with their category');
set constraints all immediate;
set constraints all deferred;
select pg_temp.fire_in_order('public.workspaces',
  array['public.transaction_categories', 'public.workspace_users', 'public.finance_invoices']::regclass[]);
select ok(
  pg_temp.fires_at('private.workspace_wallets') collate "C"
  < least(pg_temp.fires_at('public.transaction_categories'), pg_temp.fires_at('public.workspace_users'),
    pg_temp.fires_at('public.finance_invoices')) collate "C",
  'wallets now go before categories, contacts and invoices');
select lives_ok('delete from public.workspaces where id = pg_temp.frd(16)',
  'a workspace can go when payments go with their wallet');
select is(
  (select count(*) from public.wallet_transactions t
   where t.id in (select pg_temp.frd(n) from generate_series(200, 799) n))
  + (select count(*) from public.finance_invoices
     where ws_id in (pg_temp.frd(11), pg_temp.frd(12), pg_temp.frd(13), pg_temp.frd(14),
       pg_temp.frd(15), pg_temp.frd(16))),
  0::bigint, 'nothing of these workspaces is left');

select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   cross join (values ('anon'), ('authenticated')) r(role)
   where n.nspname = 'private'
     and p.proname in ('guard_wallet_delete', 'guard_transaction_category_delete', 'guard_contact_delete', 'guard_payment_delete')
     and has_function_privilege(r.role, p.oid, 'execute')),
  0::bigint, 'members cannot call the checks');
select is(
  (select count(*) from pg_trigger where not tgisinternal and tgenabled = 'O'
   and tgname in ('guard_wallet_delete_tr', 'guard_transaction_category_delete_tr', 'guard_contact_delete_tr', 'guard_payment_delete_tr')),
  4::bigint, 'all four checks are on');
select * from finish();
rollback;
