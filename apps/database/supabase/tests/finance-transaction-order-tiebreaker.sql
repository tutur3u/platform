begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

insert into public.users(id) values
 ('36500000-0000-4000-8000-000000000001'),
 ('36500000-0000-4000-8000-000000000002');
insert into public.workspaces(id,name,personal,creator_id) values
 ('36500000-0000-4000-8000-000000000010','Finance order',false,'36500000-0000-4000-8000-000000000002');
insert into public.workspace_members(ws_id,user_id,type) values
 ('36500000-0000-4000-8000-000000000010','36500000-0000-4000-8000-000000000001','MEMBER')
 on conflict(ws_id,user_id) do nothing;
delete from public.workspace_default_permissions
 where ws_id = '36500000-0000-4000-8000-000000000010';
insert into public.workspace_roles(id,ws_id,name) values
 ('36500000-0000-4000-8000-000000000030','36500000-0000-4000-8000-000000000010','Finance manager');
insert into public.workspace_role_members(role_id,user_id) values
 ('36500000-0000-4000-8000-000000000030','36500000-0000-4000-8000-000000000001');
insert into public.workspace_role_permissions(ws_id,role_id,permission,enabled) values
 ('36500000-0000-4000-8000-000000000010','36500000-0000-4000-8000-000000000030','manage_finance',true),
 ('36500000-0000-4000-8000-000000000010','36500000-0000-4000-8000-000000000030','view_transactions',true);

set local role service_role;
insert into private.workspace_wallets(id,ws_id,name,type,currency) values
 ('36500000-0000-4000-8000-000000000011','36500000-0000-4000-8000-000000000010','Order wallet','STANDARD','USD');
-- Seven synthetic rows share taken_at, created_at and amount, inserted out of id order.
insert into public.wallet_transactions(id,wallet_id,amount,taken_at,created_at)
select ('36500000-0000-4000-8000-00000000010' || n)::uuid,
 '36500000-0000-4000-8000-000000000011', -5,
 '2026-01-01 00:00:00+00', '2026-01-01 00:00:00+00'
from unnest(array[4,1,7,3,6,2,5]) as n;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','36500000-0000-4000-8000-000000000001',true);

create temporary table paged_rows(order_by text, direction text, page int, pos int, id uuid) on commit drop;
do $$
declare
  v_order text;
  v_direction text;
  v_page int;
begin
  foreach v_order in array array['taken_at','created_at','amount'] loop
    foreach v_direction in array array['ASC','DESC'] loop
      for v_page in 0..3 loop
        insert into paged_rows
        select v_order, v_direction, v_page, t.ordinality, t.id
        from public.get_wallet_transactions_with_permissions(
          p_ws_id => '36500000-0000-4000-8000-000000000010',
          p_order_by => v_order,
          p_order_direction => v_direction,
          p_limit => 2,
          p_offset => v_page * 2
        ) with ordinality t;
      end loop;
    end loop;
  end loop;
end
$$;

select is(
 (select count(*) from paged_rows where order_by = 'taken_at' and direction = 'DESC'),
 7::bigint,
 'paging the default order returns every tied row');
select is(
 (select count(distinct id) from paged_rows where order_by = 'taken_at' and direction = 'DESC'),
 7::bigint,
 'paging the default order never repeats a tied row');
select is(
 (select array_agg(id order by page, pos) from paged_rows where order_by = 'taken_at' and direction = 'DESC'),
 (select array_agg(id order by id desc) from paged_rows where order_by = 'taken_at' and direction = 'DESC'),
 'taken_at DESC pages break ties by id DESC');
select is(
 (select array_agg(id order by page, pos) from paged_rows where order_by = 'taken_at' and direction = 'ASC'),
 (select array_agg(id order by id) from paged_rows where order_by = 'taken_at' and direction = 'ASC'),
 'taken_at ASC pages break ties by id ASC');
select is(
 (select array_agg(id order by page, pos) from paged_rows where order_by = 'amount' and direction = 'DESC'),
 (select array_agg(id order by id desc) from paged_rows where order_by = 'amount' and direction = 'DESC'),
 'amount DESC pages break ties by id DESC');
select is(
 (select array_agg(id order by page, pos) from paged_rows where order_by = 'amount' and direction = 'ASC'),
 (select array_agg(id order by id) from paged_rows where order_by = 'amount' and direction = 'ASC'),
 'amount ASC pages break ties by id ASC');

select * from finish();
rollback;
