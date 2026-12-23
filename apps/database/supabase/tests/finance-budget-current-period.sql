begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

create function pg_temp.fbp(n integer) returns uuid language sql immutable
as $$ select ('00223010-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.spent(n integer, at timestamptz) returns numeric language sql
as $$ select spent from private.get_finance_budget_periods(pg_temp.fbp(10), at) where budget_id = pg_temp.fbp(n) $$;

insert into public.users(id) values (pg_temp.fbp(1));
insert into public.workspaces(id, name, creator_id, timezone) values
  (pg_temp.fbp(10), 'Budget periods', pg_temp.fbp(1), 'Asia/Ho_Chi_Minh'),
  (pg_temp.fbp(11), 'Other workspace', pg_temp.fbp(1), 'auto');
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fbp(20), pg_temp.fbp(10), 'Main', 'VND'),
  (pg_temp.fbp(21), pg_temp.fbp(10), 'Savings', 'VND'),
  (pg_temp.fbp(22), pg_temp.fbp(11), 'Other', 'VND');
insert into public.finance_budgets(id, ws_id, name, amount, period, start_date, end_date, currency) values
  (pg_temp.fbp(30), pg_temp.fbp(10), 'Monthly', 5000000, 'monthly', '2026-11-01', null, 'VND'),
  (pg_temp.fbp(31), pg_temp.fbp(10), 'Yearly', 90000000, 'yearly', '2026-11-01', null, 'VND'),
  (pg_temp.fbp(32), pg_temp.fbp(10), 'Custom', 90000000, 'custom', '2026-11-01', null, 'VND'),
  (pg_temp.fbp(33), pg_temp.fbp(10), 'Mid-month', 5000000, 'monthly', '2026-11-15', '2026-12-10', 'VND'),
  (pg_temp.fbp(34), pg_temp.fbp(11), 'Other', 5000000, 'monthly', '2026-11-01', null, 'VND');
insert into public.wallet_transactions(id, wallet_id, amount, taken_at) values
  (pg_temp.fbp(40), pg_temp.fbp(20), -4000000, '2026-11-05 05:00:00+00'),
  -- 1 December 06:30 in the workspace, still 30 November in UTC.
  (pg_temp.fbp(41), pg_temp.fbp(20), -1000000, '2026-11-30 23:30:00+00'),
  (pg_temp.fbp(42), pg_temp.fbp(20), -3000000, '2026-12-15 05:00:00+00'),
  -- 1 January 00:00 in the workspace.
  (pg_temp.fbp(43), pg_temp.fbp(20), -500000, '2026-12-31 17:00:00+00'),
  (pg_temp.fbp(44), pg_temp.fbp(20), 9000000, '2026-12-16 05:00:00+00'),
  (pg_temp.fbp(45), pg_temp.fbp(20), -7000000, '2026-12-17 05:00:00+00'),
  (pg_temp.fbp(46), pg_temp.fbp(21), 7000000, '2026-12-17 05:00:00+00'),
  (pg_temp.fbp(47), pg_temp.fbp(22), -200000, '2026-12-17 05:00:00+00');
insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
values (pg_temp.fbp(45), pg_temp.fbp(46));

select is(pg_temp.spent(30, '2026-11-20 05:00+00'), 4000000::numeric, 'a monthly budget counts its first month');
select is(pg_temp.spent(30, '2026-12-20 05:00+00'), 4000000::numeric, 'a new month starts from zero, on the local date, without transfers');
select is(pg_temp.spent(30, '2026-11-30 16:59:59+00'), 4000000::numeric, 'the old month lasts until local midnight');
select is(pg_temp.spent(30, '2026-12-31 17:00:00+00'), 500000::numeric, 'January starts at local midnight');
select is(pg_temp.spent(30, '2027-02-10 05:00+00'), 0::numeric, 'a month without spending is empty');
select is(pg_temp.spent(31, '2026-12-20 05:00+00'), 8000000::numeric, 'a yearly budget adds up its year');
select is(pg_temp.spent(31, '2027-01-02 05:00+00'), 500000::numeric, 'a yearly budget restarts in January');
select is(pg_temp.spent(32, '2027-02-10 05:00+00'), 8500000::numeric, 'a custom budget never restarts');
select results_eq(
  $$ select period_start, period_end, spent from private.get_finance_budget_periods(pg_temp.fbp(10), '2026-11-20 05:00+00') where budget_id = pg_temp.fbp(33) $$,
  $$ values ('2026-11-15'::date, '2026-11-30'::date, 0::numeric) $$,
  'a period begins no earlier than the budget');
select results_eq(
  $$ select period_start, period_end, spent from private.get_finance_budget_periods(pg_temp.fbp(10), '2027-03-01 05:00+00') where budget_id = pg_temp.fbp(33) $$,
  $$ values ('2026-12-01'::date, '2026-12-10'::date, 1000000::numeric) $$,
  'an ended budget keeps showing its last period');
select results_eq(
  $$ select period_start, period_end from private.get_finance_budget_periods(pg_temp.fbp(10), '2026-10-01 05:00+00') where budget_id = pg_temp.fbp(30) $$,
  $$ values ('2026-11-01'::date, '2026-11-30'::date) $$,
  'a budget that has not begun shows its first period');
select results_eq(
  $$ select budget_id, spent from private.get_finance_budget_periods(pg_temp.fbp(11), '2026-12-20 05:00+00') $$,
  $$ values (pg_temp.fbp(34), 200000::numeric) $$,
  'budgets and spending stay inside the workspace, without a named time zone too');

delete from public.currency_exchange_rates;
insert into public.currency_exchange_rates(base_currency, target_currency, rate, date) values
  ('USD', 'VND', 20000, '2026-12-01'), ('USD', 'VND', 25000, '2026-12-10');
insert into public.workspaces(id, name, creator_id, timezone) values
  (pg_temp.fbp(12), 'Two currencies', pg_temp.fbp(1), 'Asia/Ho_Chi_Minh');
insert into public.workspace_configs(ws_id, id, value) values (pg_temp.fbp(12), 'DEFAULT_CURRENCY', 'VND')
on conflict (ws_id, id) do update set value = excluded.value;
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fbp(23), pg_temp.fbp(12), 'Main', 'VND'),
  (pg_temp.fbp(24), pg_temp.fbp(12), 'Dollars', 'USD');
insert into public.finance_budgets(id, ws_id, name, amount, period, start_date, wallet_id) values
  (pg_temp.fbp(35), pg_temp.fbp(12), 'All wallets', 5000000, 'monthly', '2026-12-01', null),
  (pg_temp.fbp(36), pg_temp.fbp(12), 'Dollar wallet', 5000000, 'monthly', '2026-12-01', pg_temp.fbp(24));
insert into public.wallet_transactions(wallet_id, amount, taken_at) values
  (pg_temp.fbp(23), -10000, '2026-12-05 05:00:00+00'),
  (pg_temp.fbp(24), -2, '2026-12-05 05:00:00+00'),
  (pg_temp.fbp(24), -2, '2026-12-12 05:00:00+00');
select is((select spent from private.get_finance_budget_periods(pg_temp.fbp(12), '2026-12-20 05:00+00') where budget_id = pg_temp.fbp(35)),
  100000::numeric, 'spending in another currency is converted at the rate of its day');
select is((select spent from private.get_finance_budget_periods(pg_temp.fbp(12), '2026-12-20 05:00+00') where budget_id = pg_temp.fbp(36)),
  90000::numeric, 'a budget of one wallet uses the same currency as the others');

-- The public function reads the clock, so give it a transaction from today.
insert into public.wallet_transactions(wallet_id, amount, taken_at) values
  (pg_temp.fbp(22), -4500000, now());
set local role service_role;
select results_eq(
  $$ select spent >= 4500000, is_near_threshold from public.get_budget_status(pg_temp.fbp(11)) $$,
  $$ values (true, true) $$, 'status uses the current period');
reset role;
select ok(not has_function_privilege('anon', 'public.get_budget_status(uuid)', 'execute'), 'anon cannot read budget status');
select ok(not has_function_privilege('authenticated', 'public.get_budget_status(uuid)', 'execute'), 'members cannot bypass the Finance API');
select ok(not has_function_privilege('authenticated', 'private.get_finance_budget_periods(uuid,timestamptz)', 'execute'), 'members cannot read budget periods directly');
select * from finish();
rollback;
