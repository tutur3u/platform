begin;

create extension if not exists pgtap with schema extensions;

set local search_path = public, extensions;
set local timezone = 'UTC';

select plan(5);

-- Preserve member access to existing category fields. Verify both the
-- installed trigger and its behavior under each client role.
do $acl$
begin
  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.transaction_categories'::regclass
      and tgname = 'guard_finance_category_report_default'
      and tgfoid = 'private.guard_finance_category_report_default()'::regprocedure
      and tgenabled in ('O','A') and not tgisinternal
  ) or has_function_privilege('authenticated','private.guard_finance_category_report_default()', 'EXECUTE')
    or has_function_privilege('anon','private.guard_finance_category_report_default()', 'EXECUTE')
  then raise exception 'category flag trigger unavailable or executable by clients'; end if;
end;
$acl$;

-- Give both roles identical access only to this temporary relation so
-- anonymous RLS denials cannot conceal a missing trigger branch.
create temporary table category_trigger_fixture (
  name text primary key, exclude_from_everyday boolean not null default false
) on commit drop;
create trigger guard_finance_category_report_default
  before insert or update on pg_temp.category_trigger_fixture
  for each row execute function private.guard_finance_category_report_default();
grant select, insert, update on pg_temp.category_trigger_fixture to anon, authenticated;
do $roles$
declare
  client_name text;
begin
  foreach client_name in array array['anon','authenticated'] loop
    if client_name = 'anon' then
      set local role anon;
    else
      set local role authenticated;
    end if;
    if current_user <> client_name then raise exception 'client role mismatch'; end if;
    insert into pg_temp.category_trigger_fixture (name) values (client_name);
    update pg_temp.category_trigger_fixture set name = name where name = client_name;
    if not found then raise exception 'legacy column update unavailable'; end if;
    begin
      insert into pg_temp.category_trigger_fixture (name,exclude_from_everyday) values ('denied',true);
      raise exception 'client flag insert succeeded';
    exception when insufficient_privilege then
      if sqlerrm <> 'Category reporting changes require the Finance API' then raise; end if;
    end;
    begin
      update pg_temp.category_trigger_fixture set exclude_from_everyday = true where name = client_name;
      raise exception 'client flag update succeeded';
    exception when insufficient_privilege then
      if sqlerrm <> 'Category reporting changes require the Finance API' then raise; end if;
    end;
    reset role;
  end loop;
end;
$roles$;

set local role authenticated;
do $acl$
declare
  target record;
begin
  for target in
    select * from (values
      ('public.transaction_categories'::regclass,'exclude_from_everyday'),
      ('public.wallet_transactions'::regclass,'exclude_from_everyday_override')
    ) as v(rel, col)
  loop
    raise notice 'authenticated % table S/I/U %/%/% column S/I/U %/%/% RLS %',
      target.rel, has_table_privilege(target.rel, 'SELECT'), has_table_privilege(target.rel, 'INSERT'), has_table_privilege(target.rel, 'UPDATE'),
      has_column_privilege(target.rel, target.col, 'SELECT'),
      has_column_privilege(target.rel, target.col, 'INSERT'),
      has_column_privilege(target.rel, target.col, 'UPDATE'), row_security_active(target.rel);
    if not row_security_active(target.rel) then raise exception 'RLS absent on %', target.rel; end if;
    if target.rel = 'public.wallet_transactions'::regclass and (
      has_column_privilege(target.rel, target.col, 'UPDATE')
      or has_column_privilege(target.rel, target.col, 'INSERT')
      or has_column_privilege('anon', target.rel, target.col, 'UPDATE')
      or has_column_privilege('anon', target.rel, target.col, 'INSERT'))
    then raise exception 'direct classification grants left on %', target.rel; end if;
  end loop;
  begin
    update public.wallet_transactions set exclude_from_everyday_override = true where false;
    raise exception 'direct transaction classification accepted';
  exception when insufficient_privilege then null;
  end;
end;
$acl$;
reset role;
select pass('category trigger protects both client roles and wallet overrides remain server-only');

-- Workspace, one finance viewer (with confidential access) and one viewer
-- without confidential access.
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
select id, id::text || '@example.invalid', now(), '{}'::jsonb, '{}'::jsonb
from unnest(array[
  '10000000-0000-0000-0000-000000001681'::uuid,
  '10000000-0000-0000-0000-000000001682'::uuid,
  '10000000-0000-0000-0000-000000001683'::uuid
]) as users(id)
on conflict (id) do nothing;

insert into public.users (id)
values
  ('10000000-0000-0000-0000-000000001681'),
  ('10000000-0000-0000-0000-000000001682'),
  ('10000000-0000-0000-0000-000000001683')
on conflict (id) do nothing;

insert into public.workspaces (id, name, personal, creator_id)
values (
  '10000000-0000-0000-0000-000000001684',
  'Everyday report tests',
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

insert into public.workspaces (id, name, personal, creator_id, timezone)
values ('10000000-0000-0000-0000-000000001702', 'Second fixture', false,
 '10000000-0000-0000-0000-000000001681', 'UTC');

set local request.jwt.claims = '{"role":"authenticated","sub":"10000000-0000-0000-0000-000000001683"}';
set local role authenticated;
do $legacy$
declare
  ws uuid := '10000000-0000-0000-0000-000000001684';
  category uuid;
begin
  -- Same payload as the Money Lover import.
  insert into public.transaction_categories(ws_id,name,is_expense)
    values (ws,'Synthetic import',true) returning id into strict category;
  update public.transaction_categories set name='Renamed import' where id=category;
  if not found then raise exception 'member could not edit original columns'; end if;
  begin
    insert into public.transaction_categories(ws_id,name,is_expense,exclude_from_everyday)
      values (ws,'Forbidden default',false,true);
    raise exception 'member could insert non-default flag';
  exception when insufficient_privilege then
    if sqlerrm <> 'Category reporting changes require the Finance API' then raise; end if;
  end;
  begin
    update public.transaction_categories set exclude_from_everyday=true where id=category;
    raise exception 'member could change reporting flag';
  exception when insufficient_privilege then
    if sqlerrm <> 'Category reporting changes require the Finance API' then raise; end if;
  end;
end;
$legacy$;
reset role;
set local request.jwt.claims = '{"role":"service_role"}';

set local role service_role;

do $editor$
begin
  update public.transaction_categories set exclude_from_everyday=true
    where ws_id='10000000-0000-0000-0000-000000001684' and name='Renamed import'
      and exclude_from_everyday=false;
  if not found then raise exception 'service role category update failed'; end if;
end;
$editor$;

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
-- 4 into C (USD). Count only the origin, even when currencies differ.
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

insert into public.transaction_categories (id, ws_id, name, is_expense, exclude_from_everyday)
values ('10000000-0000-0000-0000-000000001699', '10000000-0000-0000-0000-000000001684',
  'Asset proceeds', false, true);
update public.wallet_transactions set category_id = '10000000-0000-0000-0000-000000001699'
where id = '10000000-0000-0000-0000-000000001690';
update public.wallet_transactions set exclude_from_everyday_override = true
where id = '10000000-0000-0000-0000-000000001691';
update public.workspaces set timezone = 'Asia/Ho_Chi_Minh'
where id = '10000000-0000-0000-0000-000000001684';
insert into public.wallet_transactions(id, wallet_id, amount, taken_at, description)
values
 ('10000000-0000-0000-0000-000000001700', '10000000-0000-0000-0000-000000001687',
  8, '2026-11-09 17:00:00+00', 'local midnight'),
 ('10000000-0000-0000-0000-000000001701', '10000000-0000-0000-0000-000000001687',
  12, '2026-11-09 16:59:59+00', 'previous period');

insert into private.workspace_wallets (id, ws_id, name, type, currency)
values ('10000000-0000-0000-0000-000000001703','10000000-0000-0000-0000-000000001702',
  'Other wallet','STANDARD','VND');
insert into public.wallet_transactions(id, wallet_id, amount, taken_at, description)
values ('10000000-0000-0000-0000-000000001704','10000000-0000-0000-0000-000000001703',
  8888, '2026-11-10 12:00:00+00','Foreign income');

do $scope$
declare
  ws uuid := '10000000-0000-0000-0000-000000001684';
  viewer uuid := '10000000-0000-0000-0000-000000001683';
  zone text;
  result jsonb;
begin
  begin
    perform private.get_finance_overview_report_v2(
      '10000000-0000-0000-0000-000000001702',viewer,'2026-11-10','2026-11-12','VND',true,false);
    raise exception 'foreign workspace accepted';
  exception when insufficient_privilege then null;
  end;
  foreach zone in array array['auto',null,'Invalid/Zone','UTC'] loop
    update public.workspaces set timezone = zone where id = ws;
    result := private.get_finance_overview_report_v2(ws,viewer,'2026-11-10','2026-11-12','VND',false,false);
    if not result @> '{"current":{"net_total":0},"prior":{"net_total":20},"oneOff":{"net_total":700}}'
    then raise exception 'UTC fallback or workspace isolation failed for %', zone; end if;
  end loop;
  update public.workspaces set timezone = 'Asia/Ho_Chi_Minh' where id = ws;
end;
$scope$;
reset role;
select pass('UTC fallback for automatic, missing and invalid zones and isolation from a second workspace');
set local role service_role;

do $test$
declare
  ws uuid := '10000000-0000-0000-0000-000000001684';
  viewer uuid := '10000000-0000-0000-0000-000000001683';
  privileged uuid := '10000000-0000-0000-0000-000000001682';
  report jsonb;
begin
  if has_function_privilege('authenticated',
    'private.get_finance_overview_report_v2(uuid,uuid,date,date,text,boolean,boolean,timestamptz,uuid)', 'execute')
  then raise exception 'report is service-only'; end if;

  begin
    perform private.get_finance_overview_report_v2(ws,null,'2026-11-10','2026-11-12','VND',true,false);
    raise exception 'missing actor accepted';
  exception when insufficient_privilege then null;
  end;
  report := private.get_finance_overview_report_v2(ws,viewer,'2026-11-10','2026-11-12','VND',true,false);
  if not report @> '{"current":{"total_income":8,"total_expense":0,"net_total":8},
      "prior":{"net_total":12},"count":1,"oneOff":{"total_income":1000,"total_expense":300,"net_total":700,"count":2},
      "transfers":{"amount":800,"count":3}}'
    or report->'capital' <> '[]'::jsonb or report->'recent' <> '[]'::jsonb
    or jsonb_array_length(report#>'{current,data}') <> 3
  then raise exception 'everyday partition, visibility or local-day boundary failed: %', report; end if;

  report := private.get_finance_overview_report_v2(ws,privileged,'2026-11-10','2026-11-12','VND',true,true);
  if not report @> '{"current":{"total_income":1058,"total_expense":300,"net_total":758},
      "categories":[{"expense":300}],"transfers":{"amount":800,"count":3}}'
  then raise exception 'combined totals failed: %', report; end if;

  update public.wallet_transactions set exclude_from_everyday_override = false
  where id = '10000000-0000-0000-0000-000000001690';
  update public.wallet_transactions set is_amount_confidential = true
  where id = '10000000-0000-0000-0000-000000001694';
  report := private.get_finance_overview_report_v2(ws,privileged,'2026-11-10','2026-11-12','VND',false,false);
  if not report @> '{"current":{"net_total":1008},"oneOff":{"net_total":-300},"transfers":{"amount":300,"count":2}}'
  then raise exception 'explicit everyday override or confidential counterpart failed: %', report; end if;

  update public.wallet_transactions set exclude_from_everyday_override = null,
    is_category_confidential = true, is_description_confidential = true
    where id = '10000000-0000-0000-0000-000000001690';
  reset role;
  insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
  values (ws,'10000000-0000-0000-0000-000000001685','view_transactions',true)
  on conflict (ws_id, permission, role_id) do update set enabled = true;
  set local role service_role;
  report := private.get_finance_overview_report_v2(ws,privileged,'2026-11-10','2026-11-12','VND',false,false);
  if report->'capital' <> '[]'::jsonb or report->'recent' <> '[]'::jsonb
  then raise exception 'non-manager saw unlisted wallet details'; end if;
  reset role;
  insert into public.workspace_role_wallet_whitelist (role_id, wallet_id, viewing_window, custom_days)
  values ('10000000-0000-0000-0000-000000001685','10000000-0000-0000-0000-000000001687',
    'custom', greatest(1, current_date - date '2026-11-09' + 2));
  insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
  values (ws,'10000000-0000-0000-0000-000000001685','view_expenses',true)
  on conflict (ws_id, permission, role_id) do update set enabled = true;
  set local role service_role;
  report := private.get_finance_overview_report_v2(ws,privileged,'2026-11-10','2026-11-12','VND',false,false);
  if jsonb_array_length(report->'capital') <> 1 or (report#>>'{capital,0,amount}')::numeric <> -300
    or report->'recent' <> '[]'::jsonb
  then raise exception 'directional permission failed'; end if;
  reset role;
  insert into public.workspace_roles (id, ws_id, name)
    values ('10000000-0000-0000-0000-000000001705',ws,'Short competing window');
  insert into public.workspace_role_members (role_id,user_id)
    values ('10000000-0000-0000-0000-000000001705',privileged);
  insert into public.workspace_role_wallet_whitelist (role_id, wallet_id, viewing_window)
    values ('10000000-0000-0000-0000-000000001705','10000000-0000-0000-0000-000000001687','1_day');
  update public.workspace_role_permissions set enabled = false
  where role_id = '10000000-0000-0000-0000-000000001685' and permission = 'view_expenses';
  set local role service_role;
  report := private.get_finance_overview_report_v2(ws,privileged,'2026-11-10','2026-11-12','VND',false,false);
  -- Match 20261219015500_finance_transaction_order_tiebreaker.sql lines
  -- 119-123 and 188-192. Neither directional permission means both signs
  -- are visible with view_transactions in the widest allowed wallet window.
  if public.has_workspace_permission(ws,privileged,'view_incomes')
     or public.has_workspace_permission(ws,privileged,'view_expenses')
     or not public.has_workspace_permission(ws,privileged,'view_transactions')
     or jsonb_array_length(report->'capital') <> 2
     or not report @> '{"capital":[{"amount":-300,"override_flag":true},
       {"id":"10000000-0000-0000-0000-000000001690","amount":1000,
        "description":null,"category_name":null}],"oneOff":{"net_total":700,"visible_count":2}}'
     or (report#>'{capital,1}') ? 'override_flag'
     or (report#>'{capital,1}') ? 'provenance'
  then raise exception 'direction parity, competing windows or redaction failed: %', report; end if;
  report := private.get_finance_overview_report_v2(ws,privileged,'2026-11-10','2026-11-12','VND',false,false,
    '2026-11-10 12:00:00+00','10000000-0000-0000-0000-000000001691');
  if jsonb_array_length(report->'capital') <> 1
     or report#>>'{capital,0,id}' <> '10000000-0000-0000-0000-000000001690'
     or report#>>'{oneOff,count}' <> '2'
  then raise exception 'same-timestamp seek must not skip a tie or alter totals'; end if;
end;
$test$;

reset role;
select pass('everyday report permissions, overrides, transfer legs and local dates');
select pass('both directions without granular permissions, widest wallet window and hidden provenance');
select pass('a cursor on a timestamp tie pages by id without changing totals');
select * from finish();
rollback;
