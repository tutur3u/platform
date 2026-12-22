begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create function pg_temp.fcl(n integer) returns uuid language sql immutable
as $$ select ('00223011-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.report(ws integer, first date, last date, step text, zone text default null, confidential boolean default true, actor integer default 1)
returns jsonb language sql
as $$ select private.get_income_expense_chart_summary_v2(pg_temp.fcl(ws), pg_temp.fcl(actor), first, last, confidential, step, zone) $$;

insert into public.users(id) values (pg_temp.fcl(1)), (pg_temp.fcl(2));
insert into public.workspaces(id, name, creator_id, timezone) values
  (pg_temp.fcl(10), 'Hanoi', pg_temp.fcl(1), 'Asia/Ho_Chi_Minh'),
  (pg_temp.fcl(11), 'Everywhere', pg_temp.fcl(1), 'auto');
delete from public.workspace_default_permissions where ws_id in (pg_temp.fcl(10), pg_temp.fcl(11));
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fcl(20), pg_temp.fcl(10), 'Main', 'VND'),
  (pg_temp.fcl(21), pg_temp.fcl(10), 'Savings', 'VND'),
  (pg_temp.fcl(22), pg_temp.fcl(11), 'Main', 'VND');
insert into public.wallet_transactions(id, wallet_id, amount, taken_at, is_amount_confidential) values
  -- 31 December 2025, 23:59 and 1 January 2026, 00:30 in Hanoi.
  (pg_temp.fcl(30), pg_temp.fcl(20), -100, '2025-12-31 16:59:00+00', false),
  (pg_temp.fcl(31), pg_temp.fcl(20), -20, '2025-12-31 17:30:00+00', false),
  (pg_temp.fcl(32), pg_temp.fcl(20), 500, '2026-02-10 05:00:00+00', false),
  (pg_temp.fcl(33), pg_temp.fcl(20), -7, '2026-02-10 05:00:00+00', true),
  (pg_temp.fcl(34), pg_temp.fcl(20), -300, '2026-02-11 05:00:00+00', false),
  (pg_temp.fcl(35), pg_temp.fcl(21), 300, '2026-02-11 05:00:00+00', false),
  -- 1 January 2027, 00:00 in Hanoi.
  (pg_temp.fcl(36), pg_temp.fcl(20), -900, '2026-12-31 17:00:00+00', false),
  (pg_temp.fcl(40), pg_temp.fcl(22), -11, '2025-12-31 17:30:00+00', false);
insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
values (pg_temp.fcl(34), pg_temp.fcl(35));

delete from public.currency_exchange_rates;
insert into public.currency_exchange_rates(base_currency, target_currency, rate, date) values
  ('USD', 'VND', 20000, '2026-03-01'), ('USD', 'VND', 25000, '2026-03-10');
insert into public.workspaces(id, name, creator_id, timezone) values
  (pg_temp.fcl(12), 'Two currencies', pg_temp.fcl(1), 'Asia/Ho_Chi_Minh');
delete from public.workspace_default_permissions where ws_id = pg_temp.fcl(12);
insert into public.workspace_configs(ws_id, id, value) values (pg_temp.fcl(12), 'DEFAULT_CURRENCY', 'VND')
on conflict (ws_id, id) do update set value = excluded.value;
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fcl(23), pg_temp.fcl(12), 'Main', 'VND'),
  (pg_temp.fcl(24), pg_temp.fcl(12), 'Dollars', 'USD');
insert into public.wallet_transactions(wallet_id, amount, taken_at) values
  (pg_temp.fcl(23), 1000000, '2026-02-10 05:00:00+00'),
  (pg_temp.fcl(24), -2, '2026-03-05 05:00:00+00'),
  (pg_temp.fcl(24), -2, '2026-03-12 05:00:00+00');

set local role service_role;
select is(pg_temp.report(10, '2026-01-01', '2026-12-31', 'monthly')->'total_expense', '27'::jsonb,
  'this year leaves out last December and next January');
select is(pg_temp.report(10, '2026-01-01', '2026-12-31', 'monthly')->'total_income', '500'::jsonb,
  'transfers are not income');
select is(jsonb_array_length(pg_temp.report(10, '2026-01-01', '2026-12-31', 'monthly')->'data'), 12,
  'a year has twelve months');
select is(pg_temp.report(10, '2026-01-01', '2026-12-31', 'monthly')#>'{data,0}',
  '{"period": "2026-01-01", "total_income": 0, "total_expense": 20}'::jsonb,
  'spending just after midnight belongs to January');
select is(pg_temp.report(10, '2025-12-31', '2026-01-01', 'daily')->'data',
  '[{"period": "2025-12-31", "total_income": 0, "total_expense": 100}, {"period": "2026-01-01", "total_income": 0, "total_expense": 20}]'::jsonb,
  'days change at local midnight');
select is(pg_temp.report(10, '2026-01-01', '2026-12-31', 'monthly')->'opening_balance', '-100'::jsonb,
  'the opening balance stops at local midnight');
select is(pg_temp.report(10, '2026-01-01', '2026-12-31', 'monthly')->'closing_balance', '373'::jsonb,
  'the closing balance includes the whole last day');
select is(pg_temp.report(10, '2026-01-01', '2026-12-31', 'monthly', confidential => false)->'total_expense', '20'::jsonb,
  'confidential amounts stay out when not requested');
select is(pg_temp.report(10, '2026-01-01', '2026-01-01', 'daily', 'America/New_York')->'total_expense', '20'::jsonb,
  'a named workspace zone wins over the viewer');
select is(pg_temp.report(11, '2026-01-01', '2026-01-01', 'daily', 'Asia/Ho_Chi_Minh')->'total_expense', '11'::jsonb,
  'an automatic workspace uses the viewer zone');
select is(pg_temp.report(11, '2026-01-01', '2026-01-01', 'daily', 'Not/AZone')->'total_expense', '0'::jsonb,
  'an unknown viewer zone means UTC');
select is(pg_temp.report(12, '2026-03-01', '2026-03-31', 'monthly') - '{data,average_income,average_expense}'::text[],
  '{"currency": "VND", "is_estimated": true, "opening_balance": 1000000, "closing_balance": 910000, "total_income": 0, "total_expense": 90000, "net_total": -90000}'::jsonb,
  'currencies are converted at the rate of each day');
select is(pg_temp.report(12, '2026-02-01', '2026-02-28', 'monthly')->'is_estimated', 'false'::jsonb,
  'a range without a converted amount is exact');
select is(pg_temp.report(10, '2026-01-01', '2026-12-31', 'monthly')->>'currency', 'VND',
  'the report names its currency');
select throws_ok($$ select pg_temp.report(10, '2026-01-01', '2026-12-31', 'monthly', actor => 2) $$, '42501', null,
  'someone outside the workspace is refused');
reset role;
select ok(not has_function_privilege('authenticated', 'private.get_income_expense_chart_summary_v2(uuid,uuid,date,date,boolean,text,text)', 'execute')
  and not has_function_privilege('anon', 'private.get_income_expense_chart_summary_v2(uuid,uuid,date,date,boolean,text,text)', 'execute'),
  'only the Finance API can call it');
select * from finish();
rollback;
