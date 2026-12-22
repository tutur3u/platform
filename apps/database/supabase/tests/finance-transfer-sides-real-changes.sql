begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(27);

create function pg_temp.fsr(n integer) returns uuid language sql immutable
as $$ select ('00124000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.amounts(first_n integer, last_n integer) returns numeric[] language sql
as $$
  select array_agg(amount::numeric order by id)
  from public.wallet_transactions
  where id between pg_temp.fsr(first_n) and pg_temp.fsr(last_n)
$$;

insert into public.users(id) values (pg_temp.fsr(1));
insert into public.workspaces(id, name, creator_id)
values (pg_temp.fsr(10), 'Transfer sides', pg_temp.fsr(1));
insert into public.workspace_users(id, ws_id, full_name) values
  (pg_temp.fsr(11), pg_temp.fsr(10), 'First contact'),
  (pg_temp.fsr(12), pg_temp.fsr(10), 'Second contact');
insert into public.transaction_categories(id, ws_id, name, is_expense)
values (pg_temp.fsr(15), pg_temp.fsr(10), 'Moved money', false);
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fsr(20), pg_temp.fsr(10), 'Cash', 'VND'),
  (pg_temp.fsr(21), pg_temp.fsr(10), 'Bank', 'VND'),
  (pg_temp.fsr(22), pg_temp.fsr(10), 'Travel', 'USD');

-- 30-31: one currency. 32-33: two currencies. 34-35-36: two transfers that
-- share 35. 37: no transfer. 38-39: one currency, less the fee of the bank.
-- 44-45: two currencies. 46: sends to the payment of invoice 51.
insert into public.wallet_transactions(id, wallet_id, amount, category_id, creator_id, taken_at)
values
  (pg_temp.fsr(30), pg_temp.fsr(20), -50, null, pg_temp.fsr(11), now()),
  (pg_temp.fsr(31), pg_temp.fsr(21), 50, pg_temp.fsr(15), pg_temp.fsr(11), now()),
  (pg_temp.fsr(32), pg_temp.fsr(20), -25000, null, pg_temp.fsr(11), now()),
  (pg_temp.fsr(33), pg_temp.fsr(22), 1, pg_temp.fsr(15), pg_temp.fsr(11), now()),
  (pg_temp.fsr(34), pg_temp.fsr(20), -70, null, pg_temp.fsr(11), now()),
  (pg_temp.fsr(35), pg_temp.fsr(21), 70, pg_temp.fsr(15), pg_temp.fsr(11), now()),
  (pg_temp.fsr(36), pg_temp.fsr(20), 20, pg_temp.fsr(15), pg_temp.fsr(11), now()),
  (pg_temp.fsr(37), pg_temp.fsr(20), 10, pg_temp.fsr(15), pg_temp.fsr(11), now()),
  (pg_temp.fsr(38), pg_temp.fsr(20), -100, null, pg_temp.fsr(11), now()),
  (pg_temp.fsr(39), pg_temp.fsr(21), 98, pg_temp.fsr(15), pg_temp.fsr(11), now()),
  (pg_temp.fsr(44), pg_temp.fsr(20), -26000, null, pg_temp.fsr(11), now()),
  (pg_temp.fsr(45), pg_temp.fsr(22), 1, pg_temp.fsr(15), pg_temp.fsr(11), now()),
  (pg_temp.fsr(46), pg_temp.fsr(20), -300, null, pg_temp.fsr(11), now());
insert into public.finance_invoices(id, ws_id, wallet_id, category_id, price) values
  (pg_temp.fsr(50), pg_temp.fsr(10), pg_temp.fsr(21), pg_temp.fsr(15), 200),
  (pg_temp.fsr(51), pg_temp.fsr(10), pg_temp.fsr(21), pg_temp.fsr(15), 300);
alter table public.workspace_wallet_transfers disable trigger user;
insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id) values
  (pg_temp.fsr(30), pg_temp.fsr(31)),
  (pg_temp.fsr(32), pg_temp.fsr(33)),
  (pg_temp.fsr(34), pg_temp.fsr(35)),
  (pg_temp.fsr(35), pg_temp.fsr(36)),
  (pg_temp.fsr(38), pg_temp.fsr(39)),
  (pg_temp.fsr(44), pg_temp.fsr(45)),
  (pg_temp.fsr(46), (
    select transaction_id from public.finance_invoices where id = pg_temp.fsr(51)
  ));
alter table public.workspace_wallet_transfers enable trigger user;

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

-- Fields that the two sides do not share.
update public.wallet_transactions set creator_id = pg_temp.fsr(12)
where creator_id = pg_temp.fsr(11);
select is(pg_temp.amounts(34, 36), array[-70, 70, 20]::numeric[],
  'another creator changes no amount in two transfers');
select is(pg_temp.amounts(30, 33), array[-50, 50, -25000, 1]::numeric[],
  'or in one transfer');
select is(pg_temp.amounts(38, 39), array[-100, 98]::numeric[],
  'and a transfer with a fee keeps both of its amounts');

update public.wallet_transactions set description = 'Note'
where id in (pg_temp.fsr(35), pg_temp.fsr(38), pg_temp.fsr(39));
select is(pg_temp.amounts(34, 39), array[-70, 70, 20, 10, -100, 98]::numeric[],
  'nor does a description');
delete from public.workspace_users where id = pg_temp.fsr(12);
select is(
  (select count(creator_id) from public.wallet_transactions
   where id between pg_temp.fsr(30) and pg_temp.fsr(39)),
  0::bigint, 'deleting the contact clears the creator');
select is(pg_temp.amounts(30, 39),
  array[-50, 50, -25000, 1, -70, 70, 20, 10, -100, 98]::numeric[],
  'and changes no amount');

update public.transaction_categories set is_expense = true where id = pg_temp.fsr(15);
select is(pg_temp.amounts(37, 37), array[-10]::numeric[],
  'an income category that becomes an expense turns its transactions');
select is(pg_temp.amounts(30, 33), array[-50, 50, -25000, 1]::numeric[],
  'but not the receiving side of a transfer');
select is(pg_temp.amounts(34, 36), array[-70, 70, 20]::numeric[],
  'or a transaction in two transfers');
update public.transaction_categories set is_expense = false where id = pg_temp.fsr(15);
select is(pg_temp.amounts(30, 39),
  array[-50, 50, -25000, 1, -70, 70, 20, 10, -100, 98]::numeric[],
  'switching back turns only the ordinary transaction');

-- The amount.
update public.wallet_transactions set amount = -60 where id = pg_temp.fsr(30);
select is(pg_temp.amounts(30, 31), array[-60, 60]::numeric[],
  'the sending side passes its amount on');
update public.wallet_transactions set amount = 80 where id = pg_temp.fsr(31);
select is(pg_temp.amounts(30, 31), array[-80, 80]::numeric[],
  'and so does the receiving side');
update public.wallet_transactions set amount = 90 where id = pg_temp.fsr(30);
select is(pg_temp.amounts(30, 31), array[-90, 90]::numeric[],
  'a positive amount on the sending side becomes negative');
update public.wallet_transactions set amount = -95 where id = pg_temp.fsr(31);
select is(pg_temp.amounts(30, 31), array[-95, 95]::numeric[],
  'a negative amount on the receiving side becomes positive');
update public.wallet_transactions set amount = 2 where id = pg_temp.fsr(33);
select is(pg_temp.amounts(32, 33), array[-25000, 2]::numeric[],
  'an amount does not cross to another currency');

update public.wallet_transactions set wallet_id = pg_temp.fsr(21) where id = pg_temp.fsr(33);
select is(pg_temp.amounts(32, 33), array[-25000, 2]::numeric[],
  'another wallet changes neither amount');

update public.wallet_transactions set amount = -75 where id = pg_temp.fsr(34);
select is(pg_temp.amounts(34, 36), array[-75, 70, 20]::numeric[],
  'an amount is not passed on to a transaction in two transfers');
update public.wallet_transactions set amount = 72 where id = pg_temp.fsr(35);
select is(pg_temp.amounts(34, 36), array[-75, 72, 20]::numeric[],
  'or from one');

-- Both sides in one statement, as the transfer form stores them.
update public.wallet_transactions own set amount = sent.amount
from (values
  (pg_temp.fsr(30), -120), (pg_temp.fsr(31), 120),
  (pg_temp.fsr(44), -52000), (pg_temp.fsr(45), 2)
) sent(id, amount)
where own.id = sent.id;
select is(pg_temp.amounts(30, 31), array[-120, 120]::numeric[],
  'both sides keep the amount they are given together');
select is(pg_temp.amounts(44, 45), array[-52000, 2]::numeric[],
  'and so do both amounts of two currencies');

update public.wallet_transactions
set wallet_id = pg_temp.fsr(21), amount = 53000
where id = pg_temp.fsr(45);
select is(pg_temp.amounts(44, 45), array[-53000, 53000]::numeric[],
  'a new wallet and amount pass the amount on when the currencies now match');

-- The price of an invoice sets the amount of its payment.
update public.finance_invoices set price = price + 50
where id in (pg_temp.fsr(50), pg_temp.fsr(51));
select is(
  (select amount::numeric from public.wallet_transactions
   where invoice_id = pg_temp.fsr(50)),
  250::numeric, 'a new invoice price reaches its payment');
select is(
  (select array_agg(amount::numeric order by amount) from public.wallet_transactions
   where id = pg_temp.fsr(46) or invoice_id = pg_temp.fsr(51)),
  array[-350, 350]::numeric[], 'and the other side when the payment is in a transfer');

-- The report setting.
update public.wallet_transactions set report_opt_in = false where id = pg_temp.fsr(30);
select is(
  (select report_opt_in from public.wallet_transactions where id = pg_temp.fsr(31)),
  false, 'the report setting reaches the other side');
update public.wallet_transactions set report_opt_in = false where id = pg_temp.fsr(34);
update public.wallet_transactions set report_opt_in = false where id = pg_temp.fsr(38);
select is(pg_temp.amounts(38, 39), array[-100, 98]::numeric[],
  'without the amount');
select is(
  (select count(*) from public.wallet_transactions
   where id in (pg_temp.fsr(35), pg_temp.fsr(36)) and not report_opt_in),
  2::bigint, 'of every transfer the transaction is in');

select results_eq(
  $$select w.balance::numeric from private.workspace_wallets w
    where w.ws_id = pg_temp.fsr(10) order by w.id$$,
  $$select coalesce(sum(t.amount), 0)::numeric from private.workspace_wallets w
    left join public.wallet_transactions t on t.wallet_id = w.id
    where w.ws_id = pg_temp.fsr(10) group by w.id order by w.id$$,
  'every wallet balance is still the sum of its transactions');

select * from finish();
rollback;
