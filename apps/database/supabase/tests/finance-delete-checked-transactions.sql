begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

create function pg_temp.fdc(n integer) returns uuid language sql immutable
as $$ select ('00223204-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.remove(transactions integer[], wallets integer[], confidential boolean)
returns integer language sql as $$
  select private.delete_wallet_transactions_checked(
    pg_temp.fdc(10),
    array(select pg_temp.fdc(n) from unnest(transactions) n),
    array(select pg_temp.fdc(n) from unnest(wallets) n),
    confidential)
$$;
grant execute on function pg_temp.fdc(integer), pg_temp.remove(integer[], integer[], boolean) to service_role;

insert into public.users(id) values (pg_temp.fdc(1));
insert into public.workspaces(id, name, creator_id) values
  (pg_temp.fdc(10), 'Checked deletes', pg_temp.fdc(1)), (pg_temp.fdc(11), 'Elsewhere', pg_temp.fdc(1));
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fdc(20), pg_temp.fdc(10), 'Cash', 'VND'),
  (pg_temp.fdc(21), pg_temp.fdc(10), 'Bank', 'VND'),
  (pg_temp.fdc(22), pg_temp.fdc(11), 'Elsewhere', 'VND');
insert into public.wallet_transactions(id, wallet_id, amount, taken_at, is_amount_confidential) values
  (pg_temp.fdc(30), pg_temp.fdc(20), -5, now(), false),
  (pg_temp.fdc(31), pg_temp.fdc(21), 5, now(), false),
  (pg_temp.fdc(32), pg_temp.fdc(20), -1, now(), false),
  (pg_temp.fdc(33), pg_temp.fdc(20), -1, now(), true),
  (pg_temp.fdc(34), pg_temp.fdc(22), -1, now(), false),
  (pg_temp.fdc(35), pg_temp.fdc(20), -1, now(), false);
insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
values (pg_temp.fdc(30), pg_temp.fdc(31));

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select throws_ok('select pg_temp.remove(array[30], array[20, 21], true)',
  'P0001', 'TRANSACTIONS_CHANGED', 'one side of a transfer needs the other on the list');
select throws_ok('select pg_temp.remove(array[30, 31], array[20], true)',
  'P0001', 'TRANSACTIONS_CHANGED', 'every row has to be in a wallet that was checked');
select throws_ok('select pg_temp.remove(array[32, 33], array[20], false)',
  'P0001', 'TRANSACTIONS_CHANGED', 'a confidential row needs the permission');
select throws_ok('select pg_temp.remove(array[34], array[22], true)',
  'P0001', 'TRANSACTIONS_CHANGED', 'a row of another workspace is refused');
select throws_ok('select pg_temp.remove(array[32, 99], array[20], true)',
  'P0001', 'TRANSACTIONS_CHANGED', 'a missing row refuses the whole request');
select is((select count(*) from public.wallet_transactions
   where id in (select pg_temp.fdc(n) from generate_series(30, 35) n)),
  6::bigint, 'a refused request deletes nothing');

select is(pg_temp.remove(array[30, 31], array[20, 21], false), 2, 'a whole transfer can go');
select is(pg_temp.remove(array[32], array[20], false), 1, 'an ordinary row can go');
select is(pg_temp.remove(array[33], array[20], true), 1, 'a confidential row can go with the permission');
select is((select count(*) from public.wallet_transactions
   where id in (select pg_temp.fdc(n) from generate_series(30, 35) n)),
  2::bigint, 'and nothing else goes with them');
reset role;

-- A row of an existing chain never goes without the rows it is linked to.
insert into public.wallet_transactions(id, wallet_id, amount, taken_at) values
  (pg_temp.fdc(36), pg_temp.fdc(20), -5, now()),
  (pg_temp.fdc(37), pg_temp.fdc(21), 5, now()),
  (pg_temp.fdc(38), pg_temp.fdc(20), 5, now());
alter table public.workspace_wallet_transfers disable trigger guard_wallet_transfer_single_link_tr;
insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
values (pg_temp.fdc(36), pg_temp.fdc(37)), (pg_temp.fdc(36), pg_temp.fdc(38));
alter table public.workspace_wallet_transfers enable trigger guard_wallet_transfer_single_link_tr;
select throws_ok('select pg_temp.remove(array[36, 37], array[20, 21], true)',
  'P0001', 'TRANSACTIONS_CHANGED', 'a transfer of a chain needs the whole chain on the list');
select is((select count(*) from public.wallet_transactions
   where id in (select pg_temp.fdc(n) from generate_series(36, 38) n)),
  3::bigint, 'so the chain stays whole');

select ok(not has_function_privilege('authenticated',
    'private.delete_wallet_transactions_checked(uuid,uuid[],uuid[],boolean)', 'execute')
  and not has_function_privilege('anon',
    'private.delete_wallet_transactions_checked(uuid,uuid[],uuid[],boolean)', 'execute'),
  'members cannot call it');
select ok(not (select prosecdef from pg_proc
   where oid = 'private.delete_wallet_transactions_checked(uuid,uuid[],uuid[],boolean)'::regprocedure),
  'it has no rights of its own');
select * from finish();
rollback;
