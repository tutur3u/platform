\ir helpers/local-dblink.inc

select plan(3);

create function pg_temp.ftr(n integer) returns uuid language sql immutable
as $$ select ('00223031-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

create function pg_temp.clear_transfer_race() returns void language sql as $$
  delete from public.wallet_transactions where id in (pg_temp.ftr(30), pg_temp.ftr(31), pg_temp.ftr(32));
  delete from private.workspace_wallets where id in (pg_temp.ftr(20), pg_temp.ftr(21));
  -- A new user also gets a personal workspace.
  delete from public.workspaces where creator_id = pg_temp.ftr(1);
  delete from public.users where id = pg_temp.ftr(1);
$$;

-- Two separate sessions need committed rows, so this fixture cleans up itself.
begin;
select pg_temp.clear_transfer_race();
insert into public.users(id) values (pg_temp.ftr(1));
insert into public.workspaces(id, name, creator_id) values (pg_temp.ftr(10), 'Transfer race', pg_temp.ftr(1));
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.ftr(20), pg_temp.ftr(10), 'Cash', 'VND'),
  (pg_temp.ftr(21), pg_temp.ftr(10), 'Bank', 'VND');
insert into public.wallet_transactions(id, wallet_id, amount, taken_at) values
  (pg_temp.ftr(30), pg_temp.ftr(20), -5, now()),
  (pg_temp.ftr(31), pg_temp.ftr(21), 5, now()),
  (pg_temp.ftr(32), pg_temp.ftr(20), -5, now());
commit;

select extensions.dblink_connect('transfer_first', pg_temp.fixture_dblink_connstr());
select extensions.dblink_connect('transfer_second', pg_temp.fixture_dblink_connstr());

-- Both requests want transaction 31: one as the receiver, one as the sender.
create function pg_temp.link_at_once()
returns table (waited boolean, refusal text)
language plpgsql as $$
declare
  first_pid integer;
  second_pid integer;
  give_up_at timestamptz;
  link constant text := 'insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id) values (%L, %L)';
begin
  select pid into first_pid from extensions.dblink('transfer_first', 'select pg_backend_pid()') as t(pid integer);
  select pid into second_pid from extensions.dblink('transfer_second', 'select pg_backend_pid()') as t(pid integer);
  perform extensions.dblink_exec('transfer_first', 'begin');
  perform extensions.dblink_exec('transfer_first', format(link, pg_temp.ftr(30), pg_temp.ftr(31)));
  perform extensions.dblink_send_query('transfer_second', format(link, pg_temp.ftr(31), pg_temp.ftr(32)));
  give_up_at := clock_timestamp() + interval '5 seconds';
  loop
    waited := first_pid = any(pg_blocking_pids(second_pid));
    exit when waited or clock_timestamp() >= give_up_at;
    perform pg_sleep(0.02);
  end loop;
  perform extensions.dblink_exec('transfer_first', 'commit');
  perform * from extensions.dblink_get_result('transfer_second', false) as t(status text);
  refusal := split_part(extensions.dblink_error_message('transfer_second'), chr(10), 1);
  perform * from extensions.dblink_get_result('transfer_second', false) as t(status text);
  return next;
end;
$$;

select * from pg_temp.link_at_once() \gset race_
select ok(:'race_waited'::boolean, 'the second request waits for the first');
select is(:'race_refusal'::text, 'ERROR:  A transaction can belong to one transfer only',
  'the second request is refused once the first is stored');
select is(
  (select count(*) from public.workspace_wallet_transfers
   where pg_temp.ftr(31) in (from_transaction_id, to_transaction_id)),
  1::bigint, 'one transfer is stored');

select extensions.dblink_disconnect('transfer_first');
select extensions.dblink_disconnect('transfer_second');

begin;
select pg_temp.clear_transfer_race();
commit;

select * from finish();
