-- Direct reads of invoices and their lines need view_invoices, and only the
-- server writes them.
-- Migration: 20261223060020_invoice_read_permissions.sql
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);

create function pg_temp.fid(n integer) returns uuid
language sql immutable as $$
  select ('c2230001-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.act_as(n integer) returns text
language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.fid(n), 'role', 'authenticated', 'aal', 'aal2')::text, true)
$$;
-- Rows the current role reads, or -1 when the read itself is refused.
create function pg_temp.visible(p_table text) returns bigint
language plpgsql as $$
declare n bigint;
begin
  execute format('select count(*) from public.%I', p_table) into n;
  return n;
exception when insufficient_privilege then
  return -1;
end
$$;

-- 1 creator, 2 view_invoices, 3 manage_finance only, 4 plain member,
-- 5 guest whose role holds view_invoices, 6 creator of another workspace.
select set_config('request.jwt.claims', '{}', true);
insert into auth.users (id, raw_app_meta_data)
select pg_temp.fid(n), '{}' from generate_series(1, 6) as n;
insert into public.users (id)
select pg_temp.fid(n) from generate_series(1, 6) as n
on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal) values
  (pg_temp.fid(10), 'Invoice permissions', pg_temp.fid(1), false),
  (pg_temp.fid(19), 'Other workspace', pg_temp.fid(6), false);
insert into public.workspace_members (ws_id, user_id, type)
select pg_temp.fid(10), pg_temp.fid(n),
  (case when n = 5 then 'GUEST' else 'MEMBER' end)::public.workspace_member_type
from generate_series(1, 5) as n
on conflict (ws_id, user_id) do update set type = excluded.type;
update public.workspace_default_permissions set enabled = false
where ws_id = pg_temp.fid(10);
insert into public.workspace_roles (id, ws_id, name)
select pg_temp.fid(30 + n), pg_temp.fid(10), 'Role ' || n
from unnest(array[2, 3, 5]) as n;
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  (pg_temp.fid(32), pg_temp.fid(10), 'view_invoices', true),
  (pg_temp.fid(33), pg_temp.fid(10), 'manage_finance', true),
  (pg_temp.fid(35), pg_temp.fid(10), 'view_invoices', true);
-- Guests cannot be given a role. The row for 5 stands for one left behind.
alter table public.workspace_role_members disable trigger guard_role_member_requires_membership;
insert into public.workspace_role_members (role_id, user_id)
select pg_temp.fid(30 + n), pg_temp.fid(n) from unnest(array[2, 3, 5]) as n;
alter table public.workspace_role_members enable trigger guard_role_member_requires_membership;

insert into public.workspace_user_groups (id, ws_id, name)
values (pg_temp.fid(40), pg_temp.fid(10), 'Class');
insert into private.workspace_wallets (id, ws_id, name) values
  (pg_temp.fid(41), pg_temp.fid(10), 'Synthetic wallet'),
  (pg_temp.fid(43), pg_temp.fid(19), 'Other wallet');
insert into public.transaction_categories (id, ws_id, name, is_expense) values
  (pg_temp.fid(42), pg_temp.fid(10), 'Synthetic income', false),
  (pg_temp.fid(44), pg_temp.fid(19), 'Other income', false);
insert into public.finance_invoices (id, ws_id, wallet_id, category_id, price) values
  (pg_temp.fid(50), pg_temp.fid(10), pg_temp.fid(41), pg_temp.fid(42), 125),
  (pg_temp.fid(59), pg_temp.fid(19), pg_temp.fid(43), pg_temp.fid(44), 999);
insert into public.finance_invoice_user_groups (invoice_id, user_group_id)
values (pg_temp.fid(50), pg_temp.fid(40));
insert into public.finance_invoice_promotions (invoice_id, code, value, use_ratio)
values (pg_temp.fid(50), 'SYNTHETIC', 5, true);
-- One line without its stock records, which this test does not need.
set local session_replication_role = replica;
insert into public.finance_invoice_products
  (invoice_id, product_id, warehouse_id, unit_id, amount, price)
values (pg_temp.fid(50), pg_temp.fid(60), pg_temp.fid(61), pg_temp.fid(62), 1, 125);
set local session_replication_role = origin;

-- Privileges: 4 tables x 4 writes x 2 roles
select ok(not has_table_privilege(role, 'public.' || relation, privilege),
  format('%s cannot %s %s', role, privilege, relation))
from unnest(array['anon', 'authenticated']) as role,
  unnest(array['finance_invoices', 'finance_invoice_user_groups',
    'finance_invoice_products', 'finance_invoice_promotions']) as relation,
  unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege;
select ok(has_table_privilege('service_role', 'public.finance_invoices', 'INSERT')
  and has_table_privilege('service_role', 'public.finance_invoices', 'UPDATE')
  and has_table_privilege('service_role', 'public.finance_invoices', 'DELETE'),
  'the server still writes invoices');

set local role authenticated;

-- Refused without the permission
select pg_temp.act_as(4);
select is(pg_temp.visible('finance_invoices'), 0::bigint, 'a plain member reads no invoices');
select is(pg_temp.visible('finance_invoice_user_groups'), 0::bigint,
  'a plain member reads no invoice groups');
select is(pg_temp.visible('finance_invoice_promotions'), -1::bigint,
  'a plain member cannot read invoice promotions directly');
select is(pg_temp.visible('finance_invoice_products'), -1::bigint,
  'a plain member cannot read invoice lines directly');
select throws_ok($$update public.finance_invoices set price = 1$$, '42501', null,
  'a plain member cannot change an invoice directly');
select pg_temp.act_as(3);
select is(pg_temp.visible('finance_invoices'), 0::bigint,
  'manage_finance alone does not open invoices, as in the API');
select pg_temp.act_as(5);
select is(pg_temp.visible('finance_invoices'), 0::bigint, 'a guest reads no invoices');
select pg_temp.act_as(6);
select results_eq('select id from public.finance_invoices', $$select pg_temp.fid(59)$$,
  'the creator of another workspace reads only the invoices there');

-- Still working with it
select pg_temp.act_as(2);
select results_eq('select id from public.finance_invoices', $$select pg_temp.fid(50)$$,
  'view_invoices opens the invoices of that workspace only');
select is(pg_temp.visible('finance_invoice_user_groups'), 1::bigint,
  'view_invoices opens the invoice groups');
select is(pg_temp.visible('finance_invoice_products'), -1::bigint,
  'invoice lines are read on the server, also with view_invoices');
select is(pg_temp.visible('finance_invoice_promotions'), -1::bigint,
  'invoice promotions are read on the server, also with view_invoices');
select throws_ok($$delete from public.finance_invoices$$, '42501', null,
  'reading does not include deleting');
select pg_temp.act_as(1);
select is(pg_temp.visible('finance_invoices'), 1::bigint, 'the workspace creator reads invoices');

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select cmp_ok(pg_temp.visible('finance_invoices'), '<=', 0::bigint, 'anon reads no invoices');
reset role;

select * from finish();
rollback;
