-- One rule decides which transactions and fields a member may see. Each reader
-- must agree with the transaction list: closed wallets, the viewing window and
-- confidential fields stay hidden, also when a caller filters, sorts or sums.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.vis_id(n integer) returns uuid
language sql immutable
as $$ select ('82230000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- Sign the next statements in as a member (authenticated) or as server code.
create function pg_temp.vis_as(p_role text, n integer) returns void
language sql
as $$
  select set_config('request.jwt.claims', case
    when n is null then json_build_object('role', p_role)::text
    else json_build_object('role', p_role, 'sub', ('82230000-0000-4000-8000-' || lpad(n::text, 12, '0')))::text
  end, true)
$$;

-- 1 creator, 2 limited member, 3 finance manager without confidential access,
-- 4 statistics viewer, 5 outsider, 6 expense-only member
insert into auth.users (id) select pg_temp.vis_id(n) from generate_series(1, 6) n
on conflict (id) do nothing;
insert into public.users (id) select pg_temp.vis_id(n) from generate_series(1, 6) n
on conflict (id) do nothing;
insert into public.workspaces (id, name, personal, creator_id)
values (pg_temp.vis_id(10), 'Visibility workspace', false, pg_temp.vis_id(1));
delete from public.workspace_default_permissions where ws_id = pg_temp.vis_id(10);
insert into public.workspace_members (ws_id, user_id, type)
select pg_temp.vis_id(10), pg_temp.vis_id(n), 'MEMBER' from unnest(array[1, 2, 3, 4, 6]) n
on conflict (ws_id, user_id) do update set type = excluded.type;

insert into private.workspace_wallets (id, ws_id, name) values
  (pg_temp.vis_id(20), pg_temp.vis_id(10), 'Open wallet'),
  (pg_temp.vis_id(21), pg_temp.vis_id(10), 'Closed wallet');
insert into public.transaction_categories (id, ws_id, name, is_expense) values
  (pg_temp.vis_id(40), pg_temp.vis_id(10), 'Food', true),
  (pg_temp.vis_id(41), pg_temp.vis_id(10), 'Salary', false),
  (pg_temp.vis_id(42), pg_temp.vis_id(10), 'Secret', true);

insert into public.workspace_roles (id, ws_id, name) values
  (pg_temp.vis_id(30), pg_temp.vis_id(10), 'Limited'),
  (pg_temp.vis_id(31), pg_temp.vis_id(10), 'Limited, shorter window'),
  (pg_temp.vis_id(32), pg_temp.vis_id(10), 'Manager'),
  (pg_temp.vis_id(33), pg_temp.vis_id(10), 'Statistics'),
  (pg_temp.vis_id(34), pg_temp.vis_id(10), 'Expenses only');
insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled) values
  (pg_temp.vis_id(10), pg_temp.vis_id(30), 'view_transactions', true),
  (pg_temp.vis_id(10), pg_temp.vis_id(32), 'view_transactions', true),
  (pg_temp.vis_id(10), pg_temp.vis_id(32), 'manage_finance', true),
  (pg_temp.vis_id(10), pg_temp.vis_id(33), 'view_finance_stats', true),
  (pg_temp.vis_id(10), pg_temp.vis_id(34), 'view_expenses', true)
on conflict (ws_id, permission, role_id) do update set enabled = excluded.enabled;
insert into public.workspace_role_members (role_id, user_id) values
  (pg_temp.vis_id(30), pg_temp.vis_id(2)),
  (pg_temp.vis_id(31), pg_temp.vis_id(2)),
  (pg_temp.vis_id(32), pg_temp.vis_id(3)),
  (pg_temp.vis_id(33), pg_temp.vis_id(4)),
  (pg_temp.vis_id(34), pg_temp.vis_id(6));
insert into public.workspace_role_wallet_whitelist (role_id, wallet_id, viewing_window) values
  (pg_temp.vis_id(30), pg_temp.vis_id(20), '7_days'),
  (pg_temp.vis_id(31), pg_temp.vis_id(20), '1_day'),
  (pg_temp.vis_id(34), pg_temp.vis_id(20), '7_days');

insert into public.wallet_transactions (
  id, wallet_id, category_id, amount, description, taken_at,
  is_amount_confidential, is_category_confidential, is_description_confidential
) values
  (pg_temp.vis_id(101), pg_temp.vis_id(20), pg_temp.vis_id(40), -10, 'lunch', now() - interval '2 days', false, false, false),
  (pg_temp.vis_id(102), pg_temp.vis_id(20), pg_temp.vis_id(41), 50, 'pay', now() - interval '2 days', false, false, false),
  (pg_temp.vis_id(103), pg_temp.vis_id(20), pg_temp.vis_id(40), -777, 'bonus', now() - interval '2 days', true, false, false),
  (pg_temp.vis_id(104), pg_temp.vis_id(20), pg_temp.vis_id(42), -20, 'plain', now() - interval '3 days', false, true, false),
  (pg_temp.vis_id(105), pg_temp.vis_id(20), pg_temp.vis_id(40), -30, 'lawsuit', now() - interval '3 days', false, false, true),
  (pg_temp.vis_id(106), pg_temp.vis_id(20), pg_temp.vis_id(40), -1000, 'old', now() - interval '20 days', false, false, false),
  (pg_temp.vis_id(107), pg_temp.vis_id(21), pg_temp.vis_id(40), -5000, 'closed', now() - interval '2 days', false, false, false);

-- ---------------------------------------------------------------------------
-- The limited member: rows 101 to 105, without the hidden fields
-- ---------------------------------------------------------------------------
select pg_temp.vis_as('authenticated', 2);
set local role authenticated;

select is(
  (select array_agg(id order by id) from public.get_wallet_transactions_with_permissions('82230000-0000-4000-8000-000000000010')),
  array(select ('82230000-0000-4000-8000-000000000' || n)::uuid from generate_series(101, 105) n order by n),
  'list: only the open wallet, inside the widest viewing window');
select results_eq(
  $$select total_transactions, total_income, total_expense, net_total, has_redacted_amounts
    from public.get_transaction_stats('82230000-0000-4000-8000-000000000010')$$,
  $$values (5::bigint, 50::numeric, -60::numeric, -10::numeric, true)$$,
  'stats: same rows as the list, so the viewing window applies');
select results_eq(
  $$select total_transactions, total_expense, has_redacted_amounts
    from public.get_transaction_stats('82230000-0000-4000-8000-000000000010', p_transaction_type => 'expense')$$,
  $$values (3::bigint, -60::numeric, true)$$,
  'stats: the expense filter does not count a hidden amount, but reports it');
select results_eq(
  $$select total_transactions, total_income, has_redacted_amounts
    from public.get_transaction_stats('82230000-0000-4000-8000-000000000010', p_transaction_type => 'income')$$,
  $$values (1::bigint, 50::numeric, true)$$,
  'stats: the income filter answers the same way, so it does not tell the type');
select results_eq(
  $$select total_transactions, total_expense, has_redacted_amounts
    from public.get_transaction_stats('82230000-0000-4000-8000-000000000010', p_transaction_type => 'expense', p_search_query => 'lunch')$$,
  $$values (1::bigint, -10::numeric, false)$$,
  'stats: a hidden amount outside the other filters is not reported');
select is(
  (select total_transactions from public.get_transaction_stats('82230000-0000-4000-8000-000000000010', p_search_query => 'lawsuit')),
  0::bigint, 'stats: search does not confirm a hidden description');
select is(
  (select total_transactions from public.get_transaction_stats('82230000-0000-4000-8000-000000000010', p_search_query => 'lunch')),
  1::bigint, 'stats: search still finds a visible description');
select is(
  (select total_transactions from public.get_transaction_stats('82230000-0000-4000-8000-000000000010',
    p_category_ids => array['82230000-0000-4000-8000-000000000042']::uuid[])),
  0::bigint, 'stats: the category filter does not confirm a hidden category');

select is(
  (select count(*) from public.get_wallet_transactions_with_permissions('82230000-0000-4000-8000-000000000010', p_search_query => 'lawsuit')),
  0::bigint, 'list: search does not confirm a hidden description');
select is(
  (select count(*) from public.get_wallet_transactions_with_permissions('82230000-0000-4000-8000-000000000010', p_search_query => '[CONFIDENTIAL]')),
  0::bigint, 'list: search does not match the placeholder either');
select is(
  (select count(*) from public.get_wallet_transactions_with_permissions('82230000-0000-4000-8000-000000000010',
    p_category_ids => array['82230000-0000-4000-8000-000000000042']::uuid[])),
  0::bigint, 'list: the category filter does not confirm a hidden category');
select is(
  (select max(total_count) from public.get_wallet_transactions_with_permissions('82230000-0000-4000-8000-000000000010',
    p_category_ids => array['82230000-0000-4000-8000-000000000040']::uuid[], p_include_count => true)),
  3::bigint, 'list: a visible category still filters, and the count agrees');
select results_eq(
  $$select amount, category_id, category_name, description
    from public.get_wallet_transactions_with_permissions('82230000-0000-4000-8000-000000000010')
    where id in ('82230000-0000-4000-8000-000000000103', '82230000-0000-4000-8000-000000000104', '82230000-0000-4000-8000-000000000105')
    order by id$$,
  $$values
    (null::numeric, '82230000-0000-4000-8000-000000000040'::uuid, 'Food'::text, 'bonus'::text),
    (-20::numeric, null::uuid, null::text, 'plain'::text),
    (-30::numeric, '82230000-0000-4000-8000-000000000040'::uuid, 'Food'::text, '[CONFIDENTIAL]'::text)$$,
  'list: hidden fields are redacted, the others are not');
select is(
  (select array_agg(t.id order by t.ordinality) from public.get_wallet_transactions_with_permissions(
    '82230000-0000-4000-8000-000000000010', p_order_by => 'amount', p_order_direction => 'ASC') with ordinality t),
  array[
    '82230000-0000-4000-8000-000000000105', '82230000-0000-4000-8000-000000000104',
    '82230000-0000-4000-8000-000000000101', '82230000-0000-4000-8000-000000000102',
    '82230000-0000-4000-8000-000000000103']::uuid[],
  'list: sorting by amount does not place a hidden amount by its size');

select results_eq(
  $$select sum(transaction_count)::bigint, sum(total_income), sum(total_expense), bool_or(has_redacted_amounts)
    from public.get_transactions_by_period('82230000-0000-4000-8000-000000000010')$$,
  $$values (5::bigint, 50::numeric, -60::numeric, true)$$,
  'periods: same rows and totals as the list');
select results_eq(
  $$select sum(transaction_count)::bigint, sum(total_expense), bool_or(has_redacted_amounts),
      sum((select count(*) from jsonb_array_elements(p.transactions) e where e ->> 'amount' is null))::bigint
    from public.get_transactions_by_period('82230000-0000-4000-8000-000000000010', p_transaction_type => 'expense') p$$,
  $$values (3::bigint, -60::numeric, true, 0::bigint)$$,
  'periods: the expense filter leaves a hidden amount out, but reports it');
select is(
  (select count(*) from public.get_transactions_by_period('82230000-0000-4000-8000-000000000010', p_transaction_type => 'expense', p_search_query => 'bonus')),
  0::bigint, 'periods: a period with only hidden amounts is not returned for a type');
select is(
  (select count(*) from public.get_transactions_by_period('82230000-0000-4000-8000-000000000010', p_search_query => 'lawsuit')),
  0::bigint, 'periods: search does not confirm a hidden description');
select is(
  (select count(*) from public.get_transactions_by_period('82230000-0000-4000-8000-000000000010',
    p_category_ids => array['82230000-0000-4000-8000-000000000042']::uuid[])),
  0::bigint, 'periods: the category filter does not confirm a hidden category');
select is(
  (select count(*) from public.get_transactions_by_period('82230000-0000-4000-8000-000000000010') p,
    jsonb_array_elements(p.transactions) row
    where row ->> 'description' = 'lawsuit' or row ->> 'category' = 'Secret'
      or row ->> 'category_id' = '82230000-0000-4000-8000-000000000042' or (row ->> 'amount')::numeric = -777),
  0::bigint, 'periods: embedded rows are redacted');

select is(
  (select sum(amount)::numeric from public.get_spending_trends('82230000-0000-4000-8000-000000000010')),
  60::numeric, 'spending trends: only visible amounts');
select results_eq(
  $$select category_name, sum(total) from public.get_category_breakdown(
      '82230000-0000-4000-8000-000000000010', null::timestamptz, null::timestamptz, true, 'expense', 'monthly', false, 'UTC', null::uuid[])
    group by 1 order by 1$$,
  $$values ('Food'::text, 40::numeric), ('Uncategorized'::text, 20::numeric)$$,
  'current breakdown: only visible amounts and categories');
reset role;

-- Every overload has defaults, so a call with fewer arguments fits more than one.
-- A unique name selects the older versions.
alter function public.get_category_breakdown(uuid,timestamptz,timestamptz,boolean,text,text) rename to vis_category_breakdown_6;
alter function public.get_category_breakdown(uuid,timestamptz,timestamptz,boolean,text,text,boolean) rename to vis_category_breakdown_7;
alter function public.get_monthly_category_breakdown(uuid,timestamptz,timestamptz,boolean) rename to vis_monthly_category_breakdown_4;
set local role authenticated;
select results_eq(
  $$select category_name, sum(total) from public.vis_category_breakdown_6(
      '82230000-0000-4000-8000-000000000010', null::timestamptz, null::timestamptz, true, 'expense', 'monthly')
    group by 1 order by 1$$,
  $$values ('Food'::text, 40::numeric), ('Uncategorized'::text, 20::numeric)$$,
  'older breakdown (6 arguments): only visible amounts and categories');
select results_eq(
  $$select category_name, sum(total) from public.vis_category_breakdown_7(
      '82230000-0000-4000-8000-000000000010', null::timestamptz, null::timestamptz, true, 'expense', 'monthly', true)
    group by 1 order by 1$$,
  $$values ('Food'::text, 40::numeric), ('Uncategorized'::text, 20::numeric)$$,
  'older breakdown (7 arguments): only visible amounts and categories');
select results_eq(
  $$select category_name, sum(total) from public.vis_monthly_category_breakdown_4(
      '82230000-0000-4000-8000-000000000010', null::timestamptz, null::timestamptz, true)
    group by 1 order by 1$$,
  $$values ('Food'::text, 40::numeric), ('Uncategorized'::text, 20::numeric)$$,
  'older monthly breakdown: only visible amounts and categories');
reset role;
alter function public.vis_category_breakdown_6(uuid,timestamptz,timestamptz,boolean,text,text) rename to get_category_breakdown;
alter function public.vis_category_breakdown_7(uuid,timestamptz,timestamptz,boolean,text,text,boolean) rename to get_category_breakdown;
alter function public.vis_monthly_category_breakdown_4(uuid,timestamptz,timestamptz,boolean) rename to get_monthly_category_breakdown;

-- An expense-only member sees no income, and no closed wallet.
select pg_temp.vis_as('authenticated', 6);
set local role authenticated;
select results_eq(
  $$select total_transactions, total_income, total_expense
    from public.get_transaction_stats('82230000-0000-4000-8000-000000000010')$$,
  $$values (4::bigint, 0::numeric, -60::numeric)$$,
  'stats: an expense-only member gets no income');
select is(
  (select array_agg(id order by id) from public.get_wallet_transactions_with_permissions('82230000-0000-4000-8000-000000000010') where amount is null),
  array['82230000-0000-4000-8000-000000000103']::uuid[],
  'list: an expense-only member keeps a hidden expense, without its amount');
reset role;

-- ---------------------------------------------------------------------------
-- Members whose view must not shrink
-- ---------------------------------------------------------------------------
select pg_temp.vis_as('authenticated', 3);
set local role authenticated;
select results_eq(
  $$select total_transactions, total_income, total_expense, has_redacted_amounts
    from public.get_transaction_stats('82230000-0000-4000-8000-000000000010')$$,
  $$values (7::bigint, 50::numeric, -6060::numeric, true)$$,
  'a finance manager reads every wallet without a window, but no hidden amount');
select is(
  (select sum(amount)::numeric from public.get_spending_trends('82230000-0000-4000-8000-000000000010')),
  6060::numeric, 'a finance manager keeps complete spending trends');
select throws_ok(
  $$select * from public.get_transaction_count_by_tag('82230000-0000-4000-8000-000000000010')$$,
  '42501', 'permission denied for function get_transaction_count_by_tag',
  'a finance manager cannot read tag totals that include hidden amounts');
reset role;

select pg_temp.vis_as('authenticated', 1);
set local role authenticated;
select results_eq(
  $$select total_transactions, total_income, total_expense, has_redacted_amounts
    from public.get_transaction_stats('82230000-0000-4000-8000-000000000010')$$,
  $$values (7::bigint, 50::numeric, -6837::numeric, false)$$,
  'the creator reads everything');
select is(
  (select total_transactions from public.get_transaction_stats('82230000-0000-4000-8000-000000000010',
    p_search_query => 'lawsuit', p_category_ids => array['82230000-0000-4000-8000-000000000040']::uuid[], p_transaction_type => 'expense')),
  1::bigint, 'the creator can search and filter confidential rows');
select is(
  (select count(*) from public.get_wallet_transactions_with_permissions('82230000-0000-4000-8000-000000000010',
    p_category_ids => array['82230000-0000-4000-8000-000000000042']::uuid[])),
  1::bigint, 'the creator can filter by a confidential category');
reset role;

-- Statistics viewers keep workspace-wide charts, without hidden amounts.
select pg_temp.vis_as('authenticated', 4);
set local role authenticated;
select results_eq(
  $$select category_name, sum(total) from public.get_category_breakdown(
      '82230000-0000-4000-8000-000000000010', null::timestamptz, null::timestamptz, true, 'expense', 'monthly', false, 'UTC', null::uuid[])
    group by 1 order by 1$$,
  $$values ('Food'::text, 6040::numeric), ('Uncategorized'::text, 20::numeric)$$,
  'a statistics viewer keeps the workspace-wide breakdown');
select throws_ok(
  $$select * from public.get_transaction_stats('82230000-0000-4000-8000-000000000010')$$,
  '42501', null, 'a statistics viewer still cannot read transaction stats');
select throws_ok(
  $$select * from public.get_spending_trends('82230000-0000-4000-8000-000000000010')$$,
  'P0001', 'Permission denied', 'a statistics viewer still cannot read spending trends');
reset role;

select pg_temp.vis_as('authenticated', 5);
set local role authenticated;
select is(
  (select count(*) from public.get_wallet_transactions_with_permissions('82230000-0000-4000-8000-000000000010')),
  0::bigint, 'an outsider gets an empty list');
select throws_ok(
  $$select * from public.get_transaction_stats('82230000-0000-4000-8000-000000000010')$$,
  '42501', null, 'an outsider cannot read transaction stats');
reset role;

-- ---------------------------------------------------------------------------
-- Functions these migrations add. Keep last: without them the file stops here.
-- ---------------------------------------------------------------------------
select pg_temp.vis_as('service_role', null);
set local role service_role;
select results_eq(
  $$select name::text, amount::numeric, transaction_count from private.get_transaction_categories_with_amount(
      '82230000-0000-4000-8000-000000000010', '82230000-0000-4000-8000-000000000002')$$,
  $$values ('Food'::text, 40::numeric, 3::bigint), ('Salary'::text, 50::numeric, 1::bigint), ('Secret'::text, 0::numeric, 0::bigint)$$,
  'category totals: a limited member gets only visible amounts and categories');
select results_eq(
  $$select name::text, amount::numeric, transaction_count from private.get_transaction_categories_with_amount(
      '82230000-0000-4000-8000-000000000010', '82230000-0000-4000-8000-000000000001')$$,
  $$select name::text, amount::numeric, transaction_count from public.get_transaction_categories_with_amount_by_workspace(
      '82230000-0000-4000-8000-000000000010') order by name$$,
  'category totals: the creator gets the same totals as before');
select throws_ok(
  $$select * from private.get_transaction_categories_with_amount(
      '82230000-0000-4000-8000-000000000010', '82230000-0000-4000-8000-000000000004')$$,
  '42501', null, 'category totals: refused without view_transactions');
select throws_ok(
  $$select * from private.get_transaction_categories_with_amount(
      '82230000-0000-4000-8000-000000000010', '82230000-0000-4000-8000-000000000005')$$,
  '42501', null, 'category totals: refused for an outsider');
select throws_ok(
  $$select * from private.get_transaction_categories_with_amount('82230000-0000-4000-8000-000000000010', null)$$,
  '42501', null, 'category totals: refused without a member');
select is(
  (select count(*) from private.visible_finance_transactions(
    '82230000-0000-4000-8000-000000000010', '82230000-0000-4000-8000-000000000005')),
  0::bigint, 'the rule gives an outsider no rows');
reset role;

select ok(
  not has_function_privilege(r, f, 'execute'),
  format('%s cannot call %s directly', r, f))
from unnest(array['anon', 'authenticated']) r,
  unnest(array[
    'private.finance_transaction_scope(uuid,uuid,boolean)',
    'private.visible_finance_transactions(uuid,uuid,boolean)',
    'private.get_transaction_categories_with_amount(uuid,uuid)',
    'private.get_category_breakdown_by_date(uuid,date,date,boolean,text,text,boolean)'
  ]) f;
select ok(
  p.proconfig is null and p.provolatile = 's' and not p.prosecdef,
  'the rule can be merged into the plan of its caller')
from pg_proc p where p.oid = 'private.visible_finance_transactions(uuid,uuid,boolean)'::regprocedure;
select is(
  (select array_agg(p.oid::regprocedure::text) from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and p.proname in ('get_transaction_stats', 'get_wallet_transactions_with_permissions',
        'get_transactions_by_period', 'get_spending_trends', 'get_category_breakdown',
        'get_category_breakdown_by_date', 'get_monthly_category_breakdown',
        'get_transaction_categories_with_amount')
      and p.prosrc ~* 'public\.wallet_transactions\M'),
  null::text[], 'these readers have no transaction query of their own');

select * from finish();
rollback;
