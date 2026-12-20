-- GH-1689: the finance chart RPCs must leave both legs of a wallet transfer
-- out of income and expense, while the summary balances still include them.
-- All amounts are synthetic.

begin;

create extension if not exists pgtap with schema extensions;

set local search_path = public, extensions;
set local timezone = 'UTC';

select plan(22);

-- Workspace, one finance viewer (with confidential access) and one viewer
-- without confidential access.
insert into public.users (id)
values
  ('10000000-0000-0000-0000-000000001681'),
  ('10000000-0000-0000-0000-000000001682'),
  ('10000000-0000-0000-0000-000000001683')
on conflict (id) do nothing;

insert into public.workspaces (id, name, personal, creator_id)
values (
  '10000000-0000-0000-0000-000000001684',
  'Finance chart transfer legs test',
  false,
  '10000000-0000-0000-0000-000000001681'
)
on conflict (id) do nothing;

update public.workspace_default_permissions
set enabled = false
where ws_id = '10000000-0000-0000-0000-000000001684';

insert into public.workspace_members (ws_id, user_id, type)
values
  (
    '10000000-0000-0000-0000-000000001684',
    '10000000-0000-0000-0000-000000001682',
    'MEMBER'
  ),
  (
    '10000000-0000-0000-0000-000000001684',
    '10000000-0000-0000-0000-000000001683',
    'MEMBER'
  )
on conflict (ws_id, user_id) do update
set type = excluded.type;

insert into public.workspace_roles (id, ws_id, name)
values
  (
    '10000000-0000-0000-0000-000000001685',
    '10000000-0000-0000-0000-000000001684',
    'Chart viewer with confidential amounts'
  ),
  (
    '10000000-0000-0000-0000-000000001686',
    '10000000-0000-0000-0000-000000001684',
    'Chart viewer'
  )
on conflict (id) do nothing;

insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
values
  (
    '10000000-0000-0000-0000-000000001684',
    '10000000-0000-0000-0000-000000001685',
    'view_finance_stats',
    true
  ),
  (
    '10000000-0000-0000-0000-000000001684',
    '10000000-0000-0000-0000-000000001685',
    'view_confidential_amount',
    true
  ),
  (
    '10000000-0000-0000-0000-000000001684',
    '10000000-0000-0000-0000-000000001686',
    'view_finance_stats',
    true
  )
on conflict (ws_id, permission, role_id) do update
set enabled = excluded.enabled;

insert into public.workspace_role_members (role_id, user_id)
values
  (
    '10000000-0000-0000-0000-000000001685',
    '10000000-0000-0000-0000-000000001682'
  ),
  (
    '10000000-0000-0000-0000-000000001686',
    '10000000-0000-0000-0000-000000001683'
  )
on conflict (role_id, user_id) do nothing;

set local role service_role;

insert into private.workspace_wallets (id, ws_id, name, type, currency)
values
  (
    '10000000-0000-0000-0000-000000001687',
    '10000000-0000-0000-0000-000000001684',
    'Synthetic wallet A',
    'STANDARD',
    'VND'
  ),
  (
    '10000000-0000-0000-0000-000000001688',
    '10000000-0000-0000-0000-000000001684',
    'Synthetic wallet B',
    'STANDARD',
    'VND'
  ),
  (
    '10000000-0000-0000-0000-000000001689',
    '10000000-0000-0000-0000-000000001684',
    'Synthetic wallet C',
    'STANDARD',
    'USD'
  );

-- Day 1 (2026-11-10): income 1000, expense 300, confidential income 50,
-- and a 500 transfer A -> B. Day 2 (2026-11-11): only a 200 transfer A -> B.
-- Day 3 (2026-11-12): only a cross-currency transfer, 100 out of A (VND) and
-- 4 into C (USD). Its legs do not net to zero, so the balance assertions can
-- tell a filtered balance (750) from the unfiltered one (654).
insert into public.wallet_transactions (
  id,
  wallet_id,
  amount,
  description,
  taken_at,
  is_amount_confidential
) values
  (
    '10000000-0000-0000-0000-000000001690',
    '10000000-0000-0000-0000-000000001687',
    1000,
    'synthetic income',
    '2026-11-10 12:00:00+00',
    false
  ),
  (
    '10000000-0000-0000-0000-000000001691',
    '10000000-0000-0000-0000-000000001687',
    -300,
    'synthetic expense',
    '2026-11-10 12:00:00+00',
    false
  ),
  (
    '10000000-0000-0000-0000-000000001692',
    '10000000-0000-0000-0000-000000001687',
    50,
    'synthetic confidential income',
    '2026-11-10 12:00:00+00',
    true
  ),
  (
    '10000000-0000-0000-0000-000000001693',
    '10000000-0000-0000-0000-000000001687',
    -500,
    'synthetic transfer out',
    '2026-11-10 12:00:00+00',
    false
  ),
  (
    '10000000-0000-0000-0000-000000001694',
    '10000000-0000-0000-0000-000000001688',
    500,
    'synthetic transfer in',
    '2026-11-10 12:00:00+00',
    false
  ),
  (
    '10000000-0000-0000-0000-000000001695',
    '10000000-0000-0000-0000-000000001687',
    -200,
    'synthetic transfer out',
    '2026-11-11 12:00:00+00',
    false
  ),
  (
    '10000000-0000-0000-0000-000000001696',
    '10000000-0000-0000-0000-000000001688',
    200,
    'synthetic transfer in',
    '2026-11-11 12:00:00+00',
    false
  ),
  (
    '10000000-0000-0000-0000-000000001697',
    '10000000-0000-0000-0000-000000001687',
    -100,
    'synthetic cross-currency transfer out',
    '2026-11-12 12:00:00+00',
    false
  ),
  (
    '10000000-0000-0000-0000-000000001698',
    '10000000-0000-0000-0000-000000001689',
    4,
    'synthetic cross-currency transfer in',
    '2026-11-12 12:00:00+00',
    false
  );

insert into public.workspace_wallet_transfers (from_transaction_id, to_transaction_id)
values
  (
    '10000000-0000-0000-0000-000000001693',
    '10000000-0000-0000-0000-000000001694'
  ),
  (
    '10000000-0000-0000-0000-000000001695',
    '10000000-0000-0000-0000-000000001696'
  ),
  (
    '10000000-0000-0000-0000-000000001697',
    '10000000-0000-0000-0000-000000001698'
  );

reset role;

-- Fixture sanity: the unfiltered sums are what the old bodies returned, so
-- the assertions below fail against them.
select is(
  (
    select sum(amount) filter (where amount > 0)::numeric
    from public.wallet_transactions
    where wallet_id in (
      '10000000-0000-0000-0000-000000001687',
      '10000000-0000-0000-0000-000000001688'
    )
      and taken_at::date = '2026-11-10'
  ),
  1550::numeric,
  'fixture: day 1 positive amounts including the transfer leg total 1550'
);

select is(
  (
    select count(*)::integer
    from public.workspace_wallet_transfers
    where from_transaction_id in (
      '10000000-0000-0000-0000-000000001693',
      '10000000-0000-0000-0000-000000001695',
      '10000000-0000-0000-0000-000000001697'
    )
  ),
  3,
  'fixture: all three transfers are linked'
);

-- Static checks on the new bodies.
select ok(
  pg_get_functiondef(
    'public.get_daily_income_expense_range(uuid,timestamp with time zone,timestamp with time zone,boolean)'::regprocedure
  ) like '%public.workspace_wallet_transfers%',
  'daily chart RPC filters transfer legs'
);

select ok(
  pg_get_functiondef(
    'public.get_monthly_income_expense_range(uuid,timestamp with time zone,timestamp with time zone,boolean)'::regprocedure
  ) like '%public.workspace_wallet_transfers%',
  'monthly chart RPC filters transfer legs'
);

select ok(
  pg_get_functiondef(
    'private.get_income_expense_chart_summary(uuid,uuid,timestamp with time zone,timestamp with time zone,boolean,text)'::regprocedure
  ) like '%public.workspace_wallet_transfers%',
  'private chart summary filters transfer legs'
);

select is(
  (
    select p.proconfig
    from pg_proc p
    where p.oid = 'private.get_income_expense_chart_summary(uuid,uuid,timestamp with time zone,timestamp with time zone,boolean,text)'::regprocedure
  ),
  array['search_path=pg_catalog, pg_temp']::text[],
  'private chart summary has a pinned search_path'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'private.get_income_expense_chart_summary(uuid,uuid,timestamp with time zone,timestamp with time zone,boolean,text)',
    'execute'
  ),
  'authenticated still cannot call the private chart summary directly'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.get_daily_income_expense_range(uuid,timestamp with time zone,timestamp with time zone,boolean)',
    'execute'
  ) and not has_function_privilege(
    'anon',
    'public.get_daily_income_expense_range(uuid,timestamp with time zone,timestamp with time zone,boolean)',
    'execute'
  ),
  'daily chart RPC grants are unchanged'
);

-- Viewer with confidential access.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"role":"authenticated","sub":"10000000-0000-0000-0000-000000001682"}',
  true
);

create temporary table gh1689_daily as
select *
from public.get_daily_income_expense_range(
  '10000000-0000-0000-0000-000000001684',
  '2026-11-09 00:00:00+00',
  '2026-11-12 00:00:00+00',
  true
);

create temporary table gh1689_monthly as
select *
from public.get_monthly_income_expense_range(
  '10000000-0000-0000-0000-000000001684',
  '2026-11-01 00:00:00+00',
  '2026-11-30 00:00:00+00',
  true
);

create temporary table gh1689_summary_daily as
select public.get_income_expense_chart_summary(
  '10000000-0000-0000-0000-000000001684',
  '2026-11-09 00:00:00+00',
  '2026-11-12 00:00:00+00',
  true,
  'daily'
) as summary;

create temporary table gh1689_summary_monthly as
select public.get_income_expense_chart_summary(
  '10000000-0000-0000-0000-000000001684',
  '2026-11-01 00:00:00+00',
  '2026-11-30 00:00:00+00',
  true,
  'monthly'
) as summary;

-- Viewer without confidential access.
select set_config(
  'request.jwt.claims',
  '{"role":"authenticated","sub":"10000000-0000-0000-0000-000000001683"}',
  true
);

create temporary table gh1689_daily_low as
select *
from public.get_daily_income_expense_range(
  '10000000-0000-0000-0000-000000001684',
  '2026-11-09 00:00:00+00',
  '2026-11-12 00:00:00+00',
  true
);

reset role;

select is(
  (select total_income from gh1689_daily where day = '2026-11-10'),
  1050::numeric,
  'daily income on day 1 leaves out the transfer-in leg'
);

select is(
  (select total_expense from gh1689_daily where day = '2026-11-10'),
  300::numeric,
  'daily expense on day 1 leaves out the transfer-out leg'
);

select is(
  (
    select array[sum(total_income), sum(total_expense)]
    from gh1689_daily
    where day in ('2026-11-11', '2026-11-12')
  ),
  array[0, 0]::numeric[],
  'days with only transfers (same or cross currency) show no income or expense'
);

select is(
  (select count(*)::integer from gh1689_daily),
  4,
  'daily series still covers every day in the range'
);

select is(
  (select total_income from gh1689_daily_low where day = '2026-11-10'),
  1000::numeric,
  'confidential income stays hidden without view_confidential_amount'
);

select is(
  (
    select array[total_income, total_expense]
    from gh1689_monthly
    where month = '2026-11-01'
  ),
  array[1050, 300]::numeric[],
  'monthly totals leave out both transfers'
);

select is(
  (select (summary ->> 'total_income')::numeric from gh1689_summary_daily),
  1050::numeric,
  'daily summary income leaves out transfer legs'
);

select is(
  (select (summary ->> 'total_expense')::numeric from gh1689_summary_daily),
  300::numeric,
  'daily summary expense leaves out transfer legs'
);

select is(
  (select (summary ->> 'net_total')::numeric from gh1689_summary_daily),
  750::numeric,
  'daily summary net total leaves out transfer legs'
);

select is(
  (
    select (summary -> 'data' -> 2 ->> 'total_income')::numeric
    from gh1689_summary_daily
  ),
  0::numeric,
  'daily summary series shows no income on the transfer-only day'
);

select is(
  (select (summary ->> 'opening_balance')::numeric from gh1689_summary_daily),
  0::numeric,
  'daily summary opening balance is unchanged'
);

select is(
  (select (summary ->> 'closing_balance')::numeric from gh1689_summary_daily),
  654::numeric,
  'daily summary closing balance still includes transfer legs (cross-currency included)'
);

select is(
  (
    select array[
      (summary ->> 'total_income')::numeric,
      (summary ->> 'total_expense')::numeric
    ]
    from gh1689_summary_monthly
  ),
  array[1050, 300]::numeric[],
  'monthly summary totals leave out transfer legs'
);

select is(
  (select (summary ->> 'closing_balance')::numeric from gh1689_summary_monthly),
  654::numeric,
  'monthly summary closing balance still includes transfer legs'
);

select * from finish();

rollback;
