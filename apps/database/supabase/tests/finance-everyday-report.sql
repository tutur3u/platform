begin;

create extension if not exists pgtap with schema extensions;

set local search_path = public, extensions;
set local timezone = 'UTC';

select plan(1);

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
  update public.workspace_role_permissions set enabled = false
  where role_id = '10000000-0000-0000-0000-000000001685' and permission = 'view_expenses';
  set local role service_role;
  report := private.get_finance_overview_report_v2(ws,privileged,'2026-11-10','2026-11-12','VND',false,false);
  if not report @> '{"capital":[{"id":"10000000-0000-0000-0000-000000001690",
      "description":null,"category_name":null,"override_flag":null}],"oneOff":{"net_total":700}}'
  then raise exception 'inheritance or detail redaction failed: %', report; end if;
end;
$test$;

reset role;
select pass('everyday report permissions, overrides, transfer legs and local dates');
select * from finish();
rollback;
