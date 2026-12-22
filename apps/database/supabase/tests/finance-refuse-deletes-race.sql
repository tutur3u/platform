\ir helpers/local-dblink.inc

select plan(8);

create function pg_temp.fdr(n integer) returns uuid language sql immutable
as $$ select ('00223051-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

create function pg_temp.clear_delete_race() returns void language sql as $$
  -- A new user also gets a personal workspace.
  delete from public.workspaces where creator_id = pg_temp.fdr(1);
  delete from public.users where id = pg_temp.fdr(1);
$$;

-- Two separate sessions need committed rows, so this fixture cleans up itself.
begin;
select pg_temp.clear_delete_race();
insert into public.users(id) values (pg_temp.fdr(1));
insert into public.workspaces(id, name, creator_id) values (pg_temp.fdr(10), 'Delete race', pg_temp.fdr(1));
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fdr(20), pg_temp.fdr(10), 'Cash', 'VND'),
  (pg_temp.fdr(21), pg_temp.fdr(10), 'Bank', 'VND');
insert into public.transaction_categories(id, ws_id, name, is_expense) values
  (pg_temp.fdr(40), pg_temp.fdr(10), 'Rent', true),
  (pg_temp.fdr(41), pg_temp.fdr(10), 'Tuition', false);
insert into public.workspace_users(id, ws_id, full_name) values
  (pg_temp.fdr(50), pg_temp.fdr(10), 'Contact');
insert into public.wallet_transactions(id, wallet_id, amount, taken_at) values
  (pg_temp.fdr(30), pg_temp.fdr(20), -5, now()),
  (pg_temp.fdr(31), pg_temp.fdr(21), 5, now());
commit;

select extensions.dblink_connect('delete_first', pg_temp.fixture_dblink_connstr());
select extensions.dblink_connect('delete_second', pg_temp.fixture_dblink_connstr());

-- Stores a use of a record in one session while another session deletes it.
create function pg_temp.use_and_delete(use_statement text, delete_statement text)
returns table (waited boolean, refusal text)
language plpgsql as $$
declare
  first_pid integer;
  second_pid integer;
  give_up_at timestamptz;
begin
  select pid into first_pid from extensions.dblink('delete_first', 'select pg_backend_pid()') as t(pid integer);
  select pid into second_pid from extensions.dblink('delete_second', 'select pg_backend_pid()') as t(pid integer);
  perform extensions.dblink_exec('delete_first', 'begin');
  perform extensions.dblink_exec('delete_first', use_statement);
  perform extensions.dblink_send_query('delete_second', delete_statement);
  give_up_at := clock_timestamp() + interval '5 seconds';
  loop
    waited := first_pid = any(pg_blocking_pids(second_pid));
    exit when waited or clock_timestamp() >= give_up_at;
    perform pg_sleep(0.02);
  end loop;
  perform extensions.dblink_exec('delete_first', 'commit');
  perform * from extensions.dblink_get_result('delete_second', false) as t(status text);
  refusal := split_part(extensions.dblink_error_message('delete_second'), chr(10), 1);
  perform * from extensions.dblink_get_result('delete_second', false) as t(status text);
  return next;
end;
$$;

select * from pg_temp.use_and_delete(
  format('insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id) values (%L, %L)',
    pg_temp.fdr(30), pg_temp.fdr(31)),
  format('delete from private.workspace_wallets where id = %L', pg_temp.fdr(21))) \gset wallet_
select ok(:'wallet_waited'::boolean, 'deleting a wallet waits for a transfer being stored');
select is(:'wallet_refusal'::text, 'ERROR:  WALLET_HAS_TRANSFERS', 'and is then refused');

select * from pg_temp.use_and_delete(
  format('insert into public.wallet_transactions(id, wallet_id, category_id, amount, taken_at) values (%L, %L, %L, -1, now())',
    pg_temp.fdr(32), pg_temp.fdr(20), pg_temp.fdr(40)),
  format('delete from public.transaction_categories where id = %L', pg_temp.fdr(40))) \gset category_
select ok(:'category_waited'::boolean, 'deleting a category waits for a transaction being stored');
select is(:'category_refusal'::text, 'ERROR:  TRANSACTION_CATEGORY_IN_USE', 'and is then refused');

select * from pg_temp.use_and_delete(
  format('insert into public.finance_invoices(id, ws_id, wallet_id, category_id, customer_id, price) values (%L, %L, %L, %L, %L, 100)',
    pg_temp.fdr(60), pg_temp.fdr(10), pg_temp.fdr(20), pg_temp.fdr(41), pg_temp.fdr(50)),
  format('delete from public.workspace_users where id = %L', pg_temp.fdr(50))) \gset contact_
select ok(:'contact_waited'::boolean, 'deleting a contact waits for an invoice being stored');
select is(:'contact_refusal'::text, 'ERROR:  CONTACT_HAS_INVOICES', 'and is then refused');

select is(
  (select count(*) from public.wallet_transactions t
   join private.workspace_wallets w on w.id = t.wallet_id where w.ws_id = pg_temp.fdr(10)),
  4::bigint, 'every transaction is still there');
select is(
  (select count(*) from public.finance_invoices where ws_id = pg_temp.fdr(10)),
  1::bigint, 'and so is the invoice');

select extensions.dblink_disconnect('delete_first');
select extensions.dblink_disconnect('delete_second');

begin;
select pg_temp.clear_delete_race();
commit;

select * from finish();
