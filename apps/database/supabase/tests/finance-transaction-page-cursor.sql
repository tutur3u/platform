begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

create function pg_temp.cur(n integer) returns uuid language sql immutable
as $$ select ('00223020-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

insert into public.users(id) values (pg_temp.cur(1)), (pg_temp.cur(2));
insert into public.workspaces(id, name, creator_id) values (pg_temp.cur(10), 'Imports', pg_temp.cur(1));
delete from public.workspace_default_permissions where ws_id = pg_temp.cur(10);
insert into private.workspace_wallets(id, ws_id, name, currency) values
  (pg_temp.cur(20), pg_temp.cur(10), 'Main', 'VND'),
  (pg_temp.cur(21), pg_temp.cur(10), 'Other', 'VND');
-- An import: 25 rows with one taken_at and one created_at, then an older row.
insert into public.wallet_transactions(id, wallet_id, amount, taken_at, created_at)
select pg_temp.cur(100 + n), pg_temp.cur(20), case when n % 5 = 0 then 1 else -1 end,
  '2026-03-01 05:00:00.123456+00', '2026-03-02 05:00:00.654321+00'
from generate_series(1, 25) n;
insert into public.wallet_transactions(id, wallet_id, amount, taken_at, created_at) values
  (pg_temp.cur(200), pg_temp.cur(21), -1, '2026-02-01 05:00:00+00', '2026-03-03 05:00:00+00');

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

create function pg_temp.page_after(last uuid, size integer, wallets uuid[] default null, kind text default null, member integer default 1)
returns uuid[] language sql as $$
  select coalesce(array_agg(page.id order by page.position), '{}')
  from public.wallet_transactions t
  cross join lateral private.get_wallet_transactions_after(
    pg_temp.cur(10), pg_temp.cur(member), t.taken_at, t.created_at, t.id, size,
    p_wallet_ids => wallets, p_transaction_type => kind
  ) with ordinality as page(id, amount, category_id, category_name, category_icon, category_color, created_at, creator_id, platform_creator_id, description, invoice_id, report_opt_in, taken_at, wallet_id, wallet_name, creator_full_name, creator_email, creator_avatar_url, is_amount_confidential, is_description_confidential, is_category_confidential, total_count, position)
  where t.id = last
$$;

select is(
  (select array_agg(id) from (
    select id from public.get_wallet_transactions_with_permissions(
      pg_temp.cur(10), pg_temp.cur(1), p_limit => 20)
  ) first_page) || pg_temp.page_after(pg_temp.cur(106), 20),
  array(select pg_temp.cur(n) from generate_series(125, 101, -1) n) || pg_temp.cur(200),
  'two pages return every imported row once, in the list order');
select is(cardinality(pg_temp.page_after(pg_temp.cur(125), 3)), 3, 'the page size applies');
select is(pg_temp.page_after(pg_temp.cur(110), 20, kind => 'income'), array[pg_temp.cur(105)],
  'filters still apply inside one timestamp');
select is(pg_temp.page_after(pg_temp.cur(101), 20, wallets => array[pg_temp.cur(20)]), '{}'::uuid[],
  'after the last row the page is empty, not unfiltered');
select is(pg_temp.page_after(pg_temp.cur(125), 20, member => 2), '{}'::uuid[],
  'someone outside the workspace gets nothing');
reset role;
select ok(
  not has_function_privilege('authenticated', 'private.get_wallet_transactions_after(uuid,uuid,timestamptz,timestamptz,uuid,integer,uuid[],uuid[],uuid[],uuid[],text,text,timestamptz,timestamptz)', 'execute')
  and not has_function_privilege('anon', 'private.get_wallet_transactions_after(uuid,uuid,timestamptz,timestamptz,uuid,integer,uuid[],uuid[],uuid[],uuid[],text,text,timestamptz,timestamptz)', 'execute'),
  'only the Finance API can call it');
select * from finish();
rollback;
