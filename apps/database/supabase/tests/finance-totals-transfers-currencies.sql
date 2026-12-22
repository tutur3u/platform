begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(26);

create function pg_temp.tot(n integer) returns uuid language sql immutable
as $$ select ('00223021-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

insert into public.users(id) values (pg_temp.tot(1));
insert into public.workspaces(id, name, creator_id) values (pg_temp.tot(10), 'Mixed', pg_temp.tot(1));
delete from public.workspace_default_permissions where ws_id = pg_temp.tot(10);
insert into public.workspace_configs(ws_id, id, value) values (pg_temp.tot(10), 'DEFAULT_CURRENCY', 'VND')
on conflict (ws_id, id) do update set value = excluded.value;
delete from public.currency_exchange_rates;
insert into public.currency_exchange_rates(base_currency, target_currency, rate, date) values
  ('USD', 'VND', 20000, current_date - 10),
  ('USD', 'VND', 22000, current_date - 7),
  ('USD', 'VND', 25000, current_date);
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.tot(20), pg_temp.tot(10), 'Cash', 'VND'),
  (pg_temp.tot(21), pg_temp.tot(10), 'Savings', 'VND'),
  (pg_temp.tot(22), pg_temp.tot(10), 'Dollars', 'USD');
insert into public.transaction_categories(id, ws_id, name, is_expense) values
  (pg_temp.tot(40), pg_temp.tot(10), 'Food', true);
insert into public.wallet_transactions(id, wallet_id, category_id, amount, taken_at) values
  (pg_temp.tot(30), pg_temp.tot(20), pg_temp.tot(40), -100000, now()),
  (pg_temp.tot(31), pg_temp.tot(20), null, 1000000, now()),
  (pg_temp.tot(32), pg_temp.tot(20), null, -10000000, now()),
  (pg_temp.tot(33), pg_temp.tot(21), null, 10000000, now()),
  (pg_temp.tot(34), pg_temp.tot(22), pg_temp.tot(40), -2, now());
insert into public.workspace_wallet_transfers(from_transaction_id, to_transaction_id)
values (pg_temp.tot(32), pg_temp.tot(33));

-- Every version of the breakdowns has defaults, so a short call fits several.
-- A unique name selects the older ones.
alter function public.get_category_breakdown(uuid, timestamptz, timestamptz, boolean, text, text, boolean)
  rename to tot_category_breakdown_7;
alter function public.get_monthly_category_breakdown(uuid, timestamptz, timestamptz, boolean)
  rename to tot_monthly_category_breakdown_4;

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', pg_temp.tot(1))::text, true);
set local role authenticated;

select results_eq(
  $$select total_transactions, total_income, total_expense, net_total, has_redacted_amounts
    from public.get_transaction_stats('00223021-0000-4000-8000-000000000010',
      p_wallet_ids => array['00223021-0000-4000-8000-000000000020', '00223021-0000-4000-8000-000000000021']::uuid[])$$,
  $$values (4::bigint, 1000000::numeric, -100000::numeric, 900000::numeric, false)$$,
  'stats: a transfer is listed but is neither income nor spending');
select results_eq(
  $$select total_income, total_expense, net_total, has_redacted_amounts
    from public.get_transaction_stats('00223021-0000-4000-8000-000000000010')$$,
  $$values (1000000::numeric, -150000::numeric, 850000::numeric, true)$$,
  'stats: mixed currencies are converted to the workspace currency and marked');
select results_eq(
  $$select total_expense, has_redacted_amounts
    from public.get_transaction_stats('00223021-0000-4000-8000-000000000010',
      p_wallet_ids => array['00223021-0000-4000-8000-000000000022']::uuid[])$$,
  $$values (-2::numeric, false)$$,
  'stats: one wallet stays in its own currency');
select is(
  (select total_income from public.get_transaction_stats('00223021-0000-4000-8000-000000000010',
    p_wallet_ids => array['00223021-0000-4000-8000-000000000021']::uuid[])),
  0::numeric, 'stats: the receiving wallet has no income from a transfer');

select results_eq(
  $$select sum(total_income), sum(total_expense), sum(net_total), sum(transaction_count), bool_or(has_redacted_amounts)
    from public.get_transactions_by_period('00223021-0000-4000-8000-000000000010', 'monthly')$$,
  $$values (1000000::numeric, -150000::numeric, 850000::numeric, 5::numeric, true)$$,
  'periods: the same totals');
select is(
  (select row->>'amount' from public.get_transactions_by_period('00223021-0000-4000-8000-000000000010', 'monthly'),
    jsonb_array_elements(transactions) row where row->>'id' = '00223021-0000-4000-8000-000000000034')::numeric,
  -2::numeric, 'periods: rows keep the amount of their own wallet');

select results_eq(
  $$select total_transactions, total_income, total_expense, has_redacted_amounts
    from public.get_transaction_stats('00223021-0000-4000-8000-000000000010', p_transaction_type => 'income')$$,
  $$values (2::bigint, 1000000::numeric, 0::numeric, false)$$,
  'stats: a converted expense does not mark a total of income');
select results_eq(
  $$select total_transactions, total_income, total_expense, has_redacted_amounts
    from public.get_transaction_stats('00223021-0000-4000-8000-000000000010', p_transaction_type => 'expense')$$,
  $$values (3::bigint, 0::numeric, -150000::numeric, true)$$,
  'stats: a converted expense marks a total of expenses');
select results_eq(
  $$select income.transaction_count, income.total_expense, income.has_redacted_amounts, jsonb_array_length(income.transactions),
      expense.transaction_count, expense.total_income, expense.has_redacted_amounts, jsonb_array_length(expense.transactions)
    from public.get_transactions_by_period('00223021-0000-4000-8000-000000000010', 'monthly', p_transaction_type => 'income') income,
      public.get_transactions_by_period('00223021-0000-4000-8000-000000000010', 'monthly', p_transaction_type => 'expense') expense$$,
  $$values (2::bigint, 0::numeric, false, 2, 3::bigint, 0::numeric, true, 3)$$,
  'periods: the same rule for a type');

select results_eq(
  $$select category_name, sum(total) from public.tot_category_breakdown_7(
      '00223021-0000-4000-8000-000000000010', _transaction_type => 'all', _anchor_to_latest => true)
    group by 1 order by 1$$,
  $$values ('Food'::text, 150000::numeric), ('Uncategorized'::text, 1000000::numeric)$$,
  'older breakdown: no uncategorized transfer, converted amounts');
select is(
  (select sum(total) from public.tot_monthly_category_breakdown_4('00223021-0000-4000-8000-000000000010')),
  150000::numeric, 'older monthly breakdown: the same spending');
select is(
  (select sum(amount) from public.get_spending_trends('00223021-0000-4000-8000-000000000010')),
  150000::double precision, 'trends: the same spending');

reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select is(
  (select sum(total) from private.get_category_breakdown(pg_temp.tot(10), pg_temp.tot(1))),
  150000::numeric, 'Finance API breakdown: the same spending');
select is(
  (select sum(total) from private.get_category_breakdown(pg_temp.tot(10), pg_temp.tot(1),
    _wallet_ids => array[pg_temp.tot(22)])),
  2::numeric, 'Finance API breakdown: one wallet stays in its own currency');
select is(private.finance_report_currency(pg_temp.tot(10)), 'VND', 'mixed wallets report in the workspace currency');
select is(private.finance_report_currency(pg_temp.tot(10), array[pg_temp.tot(22)]), 'USD', 'one wallet reports in its own currency');
reset role;

create function pg_temp.converted(at timestamptz) returns numeric language plpgsql as $$
begin
  update public.wallet_transactions set taken_at = at where id = pg_temp.tot(34);
  return (select flow_amount from private.visible_finance_flows(pg_temp.tot(10), pg_temp.tot(1)) where id = pg_temp.tot(34));
end $$;
select is(pg_temp.converted(now() - interval '5 days'), -44000::numeric,
  'a day without a rate uses the last rate before it, not the latest');
select is(pg_temp.converted(now() - interval '20 days'), -40000::numeric,
  'a day before the first rate uses the first one');
update public.workspaces set timezone = 'Asia/Ho_Chi_Minh' where id = pg_temp.tot(10);
select is(pg_temp.converted((current_date - 7)::timestamp at time zone 'UTC' - interval '3 hours'), -44000::numeric,
  'the day is the one of the workspace');
select results_eq(
  $$select * from private.finance_transaction_rates('00223021-0000-4000-8000-000000000010',
      array['00223021-0000-4000-8000-000000000030', '00223021-0000-4000-8000-000000000034']::uuid[])
    order by transaction_id$$,
  $$values ('00223021-0000-4000-8000-000000000030'::uuid, 'VND'::text, 1::numeric),
    ('00223021-0000-4000-8000-000000000034'::uuid, 'VND'::text, 22000::numeric)$$,
  'every row has a rate: 1 in the report currency, else the one of its day');

insert into private.currencies(code, name) values ('XTS', 'Test currency') on conflict (code) do nothing;
delete from public.workspace_configs where ws_id = pg_temp.tot(10) and id = 'DEFAULT_CURRENCY';
select is(private.finance_report_currency(pg_temp.tot(10)), 'VND',
  'without a workspace currency, the one with the most transactions');
insert into private.workspace_wallets(id, ws_id, name, currency) values (pg_temp.tot(23), pg_temp.tot(10), 'Empty', 'XTS');
select is(private.finance_report_currency(pg_temp.tot(10), array[pg_temp.tot(20), pg_temp.tot(21), pg_temp.tot(23)]), 'VND',
  'an empty wallet does not decide the currency');
update private.workspace_wallets set currency = 'XTS' where id = pg_temp.tot(22);
select results_eq(
  $$select sum(flow_amount), bool_or(flow_estimated)
    from private.visible_finance_flows('00223021-0000-4000-8000-000000000010', '00223021-0000-4000-8000-000000000001')$$,
  $$values (900000::numeric, true)$$,
  'an amount without a rate is left out and marks the total');
update private.workspace_wallets set currency = 'USD' where ws_id = pg_temp.tot(10);
select is(private.finance_report_currency(pg_temp.tot(10)), 'USD',
  'wallets that share a currency keep it, whatever the workspace currency');
select ok(not has_function_privilege('authenticated', 'private.visible_finance_flows(uuid,uuid,boolean,uuid[])', 'execute')
  and not has_function_privilege('authenticated', 'private.finance_report_wallets(uuid,uuid[])', 'execute')
  and not has_function_privilege('authenticated', 'private.finance_day_rates(uuid,uuid[])', 'execute')
  and not has_function_privilege('authenticated', 'private.finance_transaction_rates(uuid,uuid[],uuid[])', 'execute')
  and not has_function_privilege('authenticated', 'private.finance_workspace_zone(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'private.finance_report_currency(uuid,uuid[])', 'execute'),
  'members cannot call the rule directly');
select ok(not has_function_privilege('anon', 'public.get_transaction_stats(uuid,uuid,uuid[],uuid[],uuid[],uuid[],text,text,timestamptz,timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.get_spending_trends(uuid,integer,text)', 'execute'),
  'signed-out callers stay refused');
select * from finish();
rollback;
