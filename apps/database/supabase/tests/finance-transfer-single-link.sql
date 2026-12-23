begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

create function pg_temp.fts(n integer) returns uuid language sql immutable
as $$ select ('00223030-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

insert into public.users(id) values (pg_temp.fts(1));
insert into public.workspaces(id, name, creator_id) values (pg_temp.fts(10), 'Transfers', pg_temp.fts(1));
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fts(20), pg_temp.fts(10), 'Cash', 'VND'),
  (pg_temp.fts(21), pg_temp.fts(10), 'Bank', 'VND');
insert into public.wallet_transactions(id, wallet_id, amount, taken_at)
select pg_temp.fts(30 + n), pg_temp.fts(20 + n % 2), case when n % 2 = 0 then -5 else 5 end, now()
from generate_series(0, 6) n;

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

select lives_ok(
  $$insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
    values (pg_temp.fts(30), pg_temp.fts(31))$$,
  'two free transactions can become a transfer');
select throws_ok(
  $$insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
    values (pg_temp.fts(30), pg_temp.fts(33))$$,
  '23505', 'A transaction can belong to one transfer only',
  'the sending side cannot send again');
select throws_ok(
  $$insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
    values (pg_temp.fts(31), pg_temp.fts(32))$$,
  '23505', 'A transaction can belong to one transfer only',
  'the receiving side cannot become a sending side');
select throws_ok(
  $$insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
    values (pg_temp.fts(31), pg_temp.fts(30))$$,
  '23505', 'A transaction can belong to one transfer only',
  'the same pair cannot be linked the other way round');
select throws_ok(
  $$insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
    values (pg_temp.fts(32), pg_temp.fts(33)), (pg_temp.fts(33), pg_temp.fts(34))$$,
  '23505', 'A transaction can belong to one transfer only',
  'one statement cannot chain transfers either');
select lives_ok(
  $$insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
    values (pg_temp.fts(30), pg_temp.fts(31))
    on conflict (from_transaction_id, to_transaction_id)
    do update set to_transaction_id = excluded.to_transaction_id$$,
  'an import can repeat the same link');

-- A chain stored before this rule stays readable and is not repaired.
reset role;
alter table public.workspace_wallet_transfers disable trigger guard_wallet_transfer_single_link_tr;
insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
values (pg_temp.fts(34), pg_temp.fts(35)), (pg_temp.fts(35), pg_temp.fts(36));
alter table public.workspace_wallet_transfers enable trigger guard_wallet_transfer_single_link_tr;
select is(
  (select count(*) from public.workspace_wallet_transfers
   where from_transaction_id in (pg_temp.fts(34), pg_temp.fts(35))),
  2::bigint, 'existing chains are left alone');
select lives_ok(
  $$insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
    values (pg_temp.fts(35), pg_temp.fts(36))
    on conflict (from_transaction_id, to_transaction_id)
    do update set to_transaction_id = excluded.to_transaction_id$$,
  'an import can repeat a link of an existing chain');
select throws_ok(
  $$insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
    values (pg_temp.fts(36), pg_temp.fts(32))$$,
  '23505', 'A transaction can belong to one transfer only',
  'but a chain cannot grow');
select throws_ok(
  $$update public.workspace_wallet_transfers set to_transaction_id = pg_temp.fts(32)
    where from_transaction_id = pg_temp.fts(35)$$,
  '23505', 'A transaction can belong to one transfer only',
  'or move one of its links elsewhere');

select ok(
  not has_function_privilege('authenticated', 'private.guard_wallet_transfer_single_link()', 'execute')
  and not has_function_privilege('anon', 'private.guard_wallet_transfer_single_link()', 'execute'),
  'members cannot call the guard');
select * from finish();
rollback;
