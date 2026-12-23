begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(23);

create function pg_temp.fbc(n integer) returns uuid language sql immutable
as $$ select ('00223050-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.budget_currency(n integer) returns text language sql
as $$ select currency from public.finance_budgets where id = pg_temp.fbc(n) $$;
create function pg_temp.period(n integer) returns table (spent numeric, is_incomplete boolean) language sql
as $$
  select period.spent, period.is_incomplete
  from public.finance_budgets budget
  cross join lateral private.get_finance_budget_periods(budget.ws_id, '2026-12-20 05:00+00') period
  where budget.id = pg_temp.fbc(n) and period.budget_id = budget.id
$$;

delete from public.currency_exchange_rates;
insert into public.currency_exchange_rates(base_currency, target_currency, rate, date) values
  ('USD', 'VND', 20000, '2026-12-01'), ('USD', 'VND', 25000, '2026-12-10'),
  ('USD', 'JPY', 100, '2026-12-08');
insert into public.users(id) values (pg_temp.fbc(1));
insert into public.workspaces(id, name, creator_id, timezone) values
  (pg_temp.fbc(10), 'Changes currency', pg_temp.fbc(1), 'Asia/Ho_Chi_Minh'),
  (pg_temp.fbc(11), 'No wallets', pg_temp.fbc(1), 'Asia/Ho_Chi_Minh'),
  (pg_temp.fbc(12), 'No rates', pg_temp.fbc(1), 'Asia/Ho_Chi_Minh'),
  (pg_temp.fbc(13), 'Only dong', pg_temp.fbc(1), 'Asia/Ho_Chi_Minh');
insert into public.workspace_configs(ws_id, id, value) values
  (pg_temp.fbc(10), 'DEFAULT_CURRENCY', 'USD'),
  (pg_temp.fbc(11), 'DEFAULT_CURRENCY', 'JPY')
on conflict (ws_id, id) do update set value = excluded.value;
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.fbc(20), pg_temp.fbc(10), 'Local', 'VND'),
  (pg_temp.fbc(21), pg_temp.fbc(10), 'Dollars', 'USD'),
  (pg_temp.fbc(22), pg_temp.fbc(12), 'Local', 'VND'),
  (pg_temp.fbc(23), pg_temp.fbc(12), 'Euros', 'EUR'),
  (pg_temp.fbc(24), pg_temp.fbc(13), 'Local', 'VND');
delete from public.workspace_configs where ws_id in (pg_temp.fbc(12), pg_temp.fbc(13)) and id = 'DEFAULT_CURRENCY';
insert into public.wallet_transactions(wallet_id, amount, taken_at) values
  (pg_temp.fbc(20), -5000000, '2026-12-05 05:00:00+00');

insert into public.finance_budgets(id, ws_id, name, amount, period, start_date, wallet_id) values
  (pg_temp.fbc(33), pg_temp.fbc(11), 'No wallets', 100, 'monthly', '2026-12-01', null),
  (pg_temp.fbc(38), pg_temp.fbc(10), 'Dong wallet', 100, 'monthly', '2026-12-01', pg_temp.fbc(20)),
  (pg_temp.fbc(39), pg_temp.fbc(12), 'No workspace currency', 100, 'monthly', '2026-12-01', null),
  (pg_temp.fbc(40), pg_temp.fbc(13), 'Only the wallet names one', 5000000, 'monthly', '2026-12-01', null);
insert into public.finance_budgets(id, ws_id, name, amount, period, start_date, currency) values
  (pg_temp.fbc(30), pg_temp.fbc(10), 'Entered in dong', 5000000, 'monthly', '2026-12-01', 'VND'),
  (pg_temp.fbc(31), pg_temp.fbc(10), 'Entered in dollars', 300, 'monthly', '2026-12-01', 'USD'),
  (pg_temp.fbc(32), pg_temp.fbc(10), 'Entered in yen', 30000, 'monthly', '2026-12-01', 'JPY');

-- What an application that sends no currency shows next to the limit.
select is(pg_temp.budget_currency(33), 'JPY', 'a budget without a currency takes the one of the workspace');
select is(pg_temp.budget_currency(38), 'USD', 'also when its wallet uses another one');
select is(pg_temp.budget_currency(40), 'VND', 'without one it takes the currency of the Finance totals');
select is(pg_temp.budget_currency(39), 'USD', 'and dollars when nothing names a currency');
select is(pg_temp.budget_currency(31), 'USD', 'a currency that is sent stays');

-- The first expense in dollars makes the report currency USD.
insert into public.wallet_transactions(wallet_id, amount, taken_at) values
  (pg_temp.fbc(21), -1, '2026-12-12 05:00:00+00');
select is(private.finance_report_currency(pg_temp.fbc(10)), 'USD', 'the report currency changes');
select is(pg_temp.budget_currency(30), 'VND', 'the budget keeps its currency');
select results_eq($$ select * from pg_temp.period(30) $$, $$ values (5025000::numeric, false) $$,
  'spending is added in the currency of the budget, at the rate of its day');
select results_eq($$ select * from pg_temp.period(31) $$, $$ values (251::numeric, false) $$,
  'a budget in another currency adds the same spending in its own');
-- 5,000,000 dong at 100 / 20,000 (yen from its first stored rate), and 1 dollar at 100.
select results_eq($$ select * from pg_temp.period(32) $$, $$ values (25100::numeric, false) $$,
  'two currencies that are both not dollars are converted through dollars');
select results_eq(
  $$ select budget_id, currency, is_incomplete from private.get_finance_budget_periods(pg_temp.fbc(11), '2026-12-20 05:00+00') p join public.finance_budgets b on b.id = p.budget_id $$,
  $$ values (pg_temp.fbc(33), 'JPY', false) $$, 'a budget without spending is complete');

insert into public.wallet_transactions(wallet_id, amount, taken_at) values
  (pg_temp.fbc(22), -40000, '2026-12-05 05:00:00+00'),
  (pg_temp.fbc(23), -10, '2026-12-06 05:00:00+00');
insert into public.finance_budgets(id, ws_id, name, amount, period, start_date, wallet_id, currency) values
  (pg_temp.fbc(34), pg_temp.fbc(12), 'All', 50000, 'monthly', '2026-12-01', null, 'VND'),
  (pg_temp.fbc(35), pg_temp.fbc(12), 'Local', 50000, 'monthly', '2026-12-01', pg_temp.fbc(22), 'VND'),
  (pg_temp.fbc(36), pg_temp.fbc(12), 'In euros', 50, 'monthly', '2026-12-01', null, 'EUR');
select results_eq($$ select * from pg_temp.period(34) $$, $$ values (40000::numeric, true) $$,
  'spending without a rate is left out and the total marked');
select results_eq($$ select * from pg_temp.period(35) $$, $$ values (40000::numeric, false) $$,
  'other budgets of the workspace are not marked');
select results_eq($$ select * from pg_temp.period(36) $$, $$ values (10::numeric, true) $$,
  'a budget currency without a rate counts only its own spending');

-- The public function reads the clock, so these amounts are from today.
insert into public.wallet_transactions(wallet_id, amount, taken_at) values
  (pg_temp.fbc(20), -6000000, now());
set local role service_role;
select results_eq(
  $$ select currency, is_over_budget, is_incomplete from public.get_budget_status(pg_temp.fbc(10)) where budget_id = pg_temp.fbc(30) $$,
  $$ values ('VND', true, false) $$, 'the limit still warns after the report currency changed');
insert into public.finance_budgets(id, ws_id, name, amount, period, start_date)
values (pg_temp.fbc(37), pg_temp.fbc(13), 'From an older application', 10, 'monthly', '2026-12-01');
reset role;
select is(pg_temp.budget_currency(37), 'VND', 'the Finance API can save a budget without a currency');

select throws_ok(
  $$ update public.finance_budgets set currency = null where id = pg_temp.fbc(30) $$,
  '23502', null, 'a budget always has a currency');
select throws_ok(
  $$ update public.finance_budgets set currency = 'vnd' where id = pg_temp.fbc(30) $$,
  '23514', null, 'a currency is stored in capitals');

select ok(not has_function_privilege('anon', 'public.get_budget_status(uuid)', 'execute'), 'anon cannot read budget status');
select ok(not has_function_privilege('authenticated', 'public.get_budget_status(uuid)', 'execute'), 'members cannot bypass the Finance API');
select ok(not has_function_privilege('authenticated', 'private.get_finance_budget_periods(uuid,timestamptz)', 'execute'), 'members cannot read budget periods directly');
select ok(not has_function_privilege('authenticated', 'private.set_finance_budget_currency()', 'execute'), 'members cannot call the trigger function');
select ok(has_function_privilege('service_role', 'public.get_budget_status(uuid)', 'execute'), 'the Finance API can read budget status');
select * from finish();
rollback;
