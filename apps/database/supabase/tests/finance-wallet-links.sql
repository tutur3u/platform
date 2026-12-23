begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

create function pg_temp.fwl(n integer) returns uuid language sql immutable
as $$ select ('00223123-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

insert into auth.users(id) values (pg_temp.fwl(1));
insert into public.users(id) values (pg_temp.fwl(1)) on conflict do nothing;
insert into public.workspaces(id, name, creator_id, personal) values
  (pg_temp.fwl(10), 'Wallet links', pg_temp.fwl(1), false),
  (pg_temp.fwl(11), 'Deleted with its links', pg_temp.fwl(1), false);
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fwl(21), pg_temp.fwl(10), 'Pays a debt', 'VND'),
  (pg_temp.fwl(22), pg_temp.fwl(10), 'SePay', 'VND'),
  (pg_temp.fwl(23), pg_temp.fwl(10), 'Ordinary', 'VND'),
  (pg_temp.fwl(24), pg_temp.fwl(11), 'SePay', 'VND');
insert into public.wallet_transactions(id, wallet_id, amount, taken_at) values
  (pg_temp.fwl(31), pg_temp.fwl(21), -40, now()),
  (pg_temp.fwl(32), pg_temp.fwl(21), -2, now()),
  (pg_temp.fwl(33), pg_temp.fwl(23), -3, now()),
  (pg_temp.fwl(34), pg_temp.fwl(24), -5, now()),
  (pg_temp.fwl(35), pg_temp.fwl(24), -6, now());
insert into private.workspace_debt_loans(id, ws_id, name, type, principal_amount, creator_id) values
  (pg_temp.fwl(41), pg_temp.fwl(10), 'Bank', 'debt', 100, pg_temp.fwl(1)),
  (pg_temp.fwl(43), pg_temp.fwl(11), 'Bank', 'debt', 100, pg_temp.fwl(1));
insert into private.workspace_debt_loan_transactions(id, debt_loan_id, transaction_id, amount) values
  (pg_temp.fwl(42), pg_temp.fwl(41), pg_temp.fwl(31), 40),
  (pg_temp.fwl(44), pg_temp.fwl(43), pg_temp.fwl(34), 5),
  (pg_temp.fwl(45), pg_temp.fwl(43), pg_temp.fwl(35), 6);
insert into public.sepay_webhook_endpoints(id, ws_id, token_hash, token_prefix) values
  (pg_temp.fwl(51), pg_temp.fwl(10), 'finance-wallet-links-10', 'fwl'),
  (pg_temp.fwl(52), pg_temp.fwl(11), 'finance-wallet-links-11', 'fwl');
insert into public.sepay_webhook_events(
  id, ws_id, wallet_id, endpoint_id, transfer_type, transfer_amount, transaction_date, payload
) values
  (pg_temp.fwl(61), pg_temp.fwl(10), pg_temp.fwl(22), pg_temp.fwl(51), 'in', 7, now(), '{}'),
  (pg_temp.fwl(62), pg_temp.fwl(11), pg_temp.fwl(24), pg_temp.fwl(52), 'in', 7, now(), '{}');

select throws_ok('delete from private.workspace_wallets where id = pg_temp.fwl(21)',
  '23503', 'WALLET_HAS_DEBT_PAYMENTS', 'a wallet that pays a debt stays');
select is((select total_paid from private.workspace_debt_loans where id = pg_temp.fwl(41)),
  40::bigint, 'the debt keeps its payment');
select throws_ok('delete from private.workspace_wallets where id = pg_temp.fwl(22)',
  '23503', 'WALLET_HAS_SEPAY_EVENTS', 'a wallet with a SePay event stays');
select is((select count(*) from public.sepay_webhook_events where id = pg_temp.fwl(61)),
  1::bigint, 'the event stays');
select lives_ok('delete from private.workspace_wallets where id = pg_temp.fwl(23)',
  'an ordinary wallet can go');

-- One transaction can still be deleted. Its payment goes with it.
select lives_ok('delete from public.wallet_transactions where id = pg_temp.fwl(31)',
  'a transaction that pays a debt can go');
select is((select count(*) from private.workspace_debt_loan_transactions where id = pg_temp.fwl(42)),
  0::bigint, 'with its link to the debt');
select is((select total_paid from private.workspace_debt_loans where id = pg_temp.fwl(41)),
  0::bigint, 'which the debt no longer counts');
select lives_ok('delete from private.workspace_wallets where id = pg_temp.fwl(21)',
  'then its wallet can go');

delete from public.sepay_webhook_events where id = pg_temp.fwl(61);
select lives_ok('delete from private.workspace_wallets where id = pg_temp.fwl(22)',
  'a wallet without events left can go');

select lives_ok('delete from public.workspaces where id = pg_temp.fwl(11)',
  'a workspace with both can go');
select is(
  (select count(*) from public.sepay_webhook_events where id = pg_temp.fwl(62))
  + (select count(*) from private.workspace_debt_loan_transactions where debt_loan_id = pg_temp.fwl(43)),
  0::bigint, 'with the event and the payments');
select is(
  (select count(*) from (values ('anon'), ('authenticated')) r(role)
   where has_function_privilege(r.role, 'private.guard_wallet_delete()', 'execute')),
  0::bigint, 'members cannot call the check');
select * from finish();
rollback;
