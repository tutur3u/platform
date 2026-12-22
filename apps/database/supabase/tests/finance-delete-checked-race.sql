\ir helpers/local-dblink.inc

select plan(6);

create function pg_temp.fcr(n integer) returns uuid language sql immutable
as $$ select ('00223205-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

create function pg_temp.clear_checked_race() returns void language sql as $$
  -- A new user also gets a personal workspace.
  delete from public.workspaces where creator_id = pg_temp.fcr(1);
  delete from public.users where id = pg_temp.fcr(1);
$$;

-- Two separate sessions need committed rows, so this fixture cleans up itself.
begin;
select pg_temp.clear_checked_race();
insert into public.users(id) values (pg_temp.fcr(1));
insert into public.workspaces(id, name, creator_id) values (pg_temp.fcr(10), 'Checked delete race', pg_temp.fcr(1));
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fcr(20), pg_temp.fcr(10), 'Cash', 'VND'),
  (pg_temp.fcr(21), pg_temp.fcr(10), 'Bank', 'VND');
insert into public.wallet_transactions(id, wallet_id, amount, taken_at) values
  (pg_temp.fcr(30), pg_temp.fcr(20), -5, now()),
  (pg_temp.fcr(31), pg_temp.fcr(21), 5, now()),
  (pg_temp.fcr(32), pg_temp.fcr(20), -1, now());
commit;

select extensions.dblink_connect('checked_first', pg_temp.fixture_dblink_connstr());
select extensions.dblink_connect('checked_second', pg_temp.fixture_dblink_connstr());

-- Changes a row in one session while another session deletes it after its checks.
create function pg_temp.change_and_delete(change_statement text, deleted integer)
returns table (waited boolean, refusal text)
language plpgsql as $$
declare
  first_pid integer;
  second_pid integer;
  give_up_at timestamptz;
begin
  select pid into first_pid from extensions.dblink('checked_first', 'select pg_backend_pid()') as t(pid integer);
  select pid into second_pid from extensions.dblink('checked_second', 'select pg_backend_pid()') as t(pid integer);
  perform extensions.dblink_exec('checked_first', 'begin');
  perform extensions.dblink_exec('checked_first', change_statement);
  perform extensions.dblink_send_query('checked_second', format(
    'select private.delete_wallet_transactions_checked(%L, array[%L]::uuid[], array[%L]::uuid[], false)::text',
    pg_temp.fcr(10), pg_temp.fcr(deleted), pg_temp.fcr(20)));
  give_up_at := clock_timestamp() + interval '5 seconds';
  loop
    waited := first_pid = any(pg_blocking_pids(second_pid));
    exit when waited or clock_timestamp() >= give_up_at;
    perform pg_sleep(0.02);
  end loop;
  perform extensions.dblink_exec('checked_first', 'commit');
  perform * from extensions.dblink_get_result('checked_second', false) as t(deleted text);
  refusal := split_part(extensions.dblink_error_message('checked_second'), chr(10), 1);
  perform * from extensions.dblink_get_result('checked_second', false) as t(deleted text);
  return next;
end;
$$;

-- A delete that checked first and locked later would miss both changes.
select * from pg_temp.change_and_delete(
  format('insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id) values (%L, %L)',
    pg_temp.fcr(30), pg_temp.fcr(31)), 30) \gset transfer_
select ok(:'transfer_waited'::boolean, 'a delete waits for a transfer being stored');
select is(:'transfer_refusal'::text, 'ERROR:  TRANSACTIONS_CHANGED', 'and is refused, because the other side was not checked');

select * from pg_temp.change_and_delete(
  format('update public.wallet_transactions set is_amount_confidential = true where id = %L', pg_temp.fcr(32)), 32) \gset hidden_
select ok(:'hidden_waited'::boolean, 'a delete waits for a row being made confidential');
select is(:'hidden_refusal'::text, 'ERROR:  TRANSACTIONS_CHANGED', 'and is refused without that permission');

select is(
  (select count(*) from public.wallet_transactions where id in (pg_temp.fcr(30), pg_temp.fcr(31), pg_temp.fcr(32))),
  3::bigint, 'every row is still there');
select is(
  (select count(*) from public.workspace_wallet_transfers where from_transaction_id = pg_temp.fcr(30)),
  1::bigint, 'and so is the transfer');

select extensions.dblink_disconnect('checked_first');
select extensions.dblink_disconnect('checked_second');

begin;
select pg_temp.clear_checked_race();
commit;

select * from finish();
