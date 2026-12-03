-- Platform-admin AI credit grants: permission, targets, precision, cap,
-- replay identity, durable receipts, ledger privacy and rollback re-apply.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(42);

insert into public.users (id, display_name) values
  ('51000000-0000-4000-8000-000000000001', 'Grant admin'),
  ('51000000-0000-4000-8000-000000000002', 'Grant outsider'),
  ('51000000-0000-4000-8000-000000000003', 'Grant owner'),
  ('51000000-0000-4000-8000-000000000004', 'Grant member'),
  ('51000000-0000-4000-8000-000000000005', 'Grant guest');
insert into public.workspaces (id, name, creator_id, personal) values
  ('00000000-0000-0000-0000-000000000000', 'Root', '51000000-0000-4000-8000-000000000001', false)
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id, personal) values
  ('51000000-0000-4000-8000-0000000000f0', 'Free grants', '51000000-0000-4000-8000-000000000003', false),
  ('51000000-0000-4000-8000-0000000000e0', 'Paid grants', '51000000-0000-4000-8000-000000000003', false);
insert into public.workspace_members (ws_id, user_id, type) values
  ('00000000-0000-0000-0000-000000000000', '51000000-0000-4000-8000-000000000001', 'MEMBER'),
  ('51000000-0000-4000-8000-0000000000f0', '51000000-0000-4000-8000-000000000003', 'MEMBER'),
  ('51000000-0000-4000-8000-0000000000f0', '51000000-0000-4000-8000-000000000004', 'MEMBER'),
  ('51000000-0000-4000-8000-0000000000f0', '51000000-0000-4000-8000-000000000005', 'GUEST'),
  ('51000000-0000-4000-8000-0000000000e0', '51000000-0000-4000-8000-000000000004', 'MEMBER')
on conflict do nothing;
insert into private.workspace_review_plan_grants (id, ws_id, tier, created_by, reason, expires_at)
values (gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 'PRO',
  '51000000-0000-4000-8000-000000000001', 'paid grant fixture', now() + interval '30 days');

create function pg_temp.grant(p_request uuid, p_ws uuid, p_amount numeric, p_reason text,
  p_max numeric default 1000, p_balance uuid default null, p_user uuid default null,
  p_actor uuid default '51000000-0000-4000-8000-000000000001')
returns jsonb language sql as $$
  select private.grant_workspace_ai_credits(p_actor, p_request, p_ws, p_amount, p_reason, p_max, p_balance, p_user)
$$;
create function pg_temp.paid_balance() returns public.workspace_ai_credit_balances language sql as $$
  select * from public.workspace_ai_credit_balances
  where ws_id = '51000000-0000-4000-8000-0000000000e0' and user_id is null
    and period_start <= now() and period_end > now()
$$;

select ok(
  not has_function_privilege('authenticated', 'private.grant_workspace_ai_credits(uuid, uuid, uuid, numeric, text, numeric, uuid, uuid)', 'execute')
    and not has_function_privilege('anon', 'private.grant_workspace_ai_credits(uuid, uuid, uuid, numeric, text, numeric, uuid, uuid)', 'execute'),
  'client roles cannot call the grant function'
);
select ok(
  bool_and(not has_table_privilege(r.role, 'private.workspace_ai_credit_grants', p.privilege)),
  'no API role has any privilege on the receipt table'
)
from (values ('service_role'), ('anon'), ('authenticated'), ('authenticator')) r(role)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(privilege);
select ok(
  has_function_privilege('service_role', 'private.grant_workspace_ai_credits(uuid, uuid, uuid, numeric, text, numeric, uuid, uuid)', 'execute')
    and has_function_privilege('service_role', 'private.list_workspace_ai_credit_grants(uuid, integer)', 'execute'),
  'service_role reaches receipts only through the grant and history functions'
);
select is((select count(*)::integer from pg_constraint
  where conrelid = 'private.workspace_ai_credit_grants'::regclass and contype = 'f'), 0,
  'receipts have no cascading foreign keys');

select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 10,
  'outsider grant', p_actor => '51000000-0000-4000-8000-000000000002')$$,
  '42501', null, 'a non-admin is refused');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 1001, 'over the cap')$$,
  '22003', null, 'the caller cap is enforced');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 1000001,
  'over the ceiling', 5000000)$$, '22003', null, 'the database ceiling is enforced');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 10,
  'missing cap', null)$$, '22023', null, 'a missing cap fails closed');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 10,
  'nan cap', 'NaN'::numeric)$$, '22023', null, 'a NaN cap fails closed');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 10,
  'infinite cap', 'Infinity'::numeric)$$, '22023', null, 'an infinite cap fails closed');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 'NaN'::numeric,
  'nan amount')$$, '22003', null, 'a NaN amount is refused');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 1.00001,
  'too precise')$$, '22023', null, 'more than 4 decimal places is refused, not rounded');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 10, 'no')$$,
  '22023', null, 'a reason is required');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000f0', 10,
  'free workspace grant')$$, '55000', null, 'a FREE workspace-scoped grant is refused');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000e0', 10,
  'paid member grant', p_user => '51000000-0000-4000-8000-000000000004')$$,
  '55006', null, 'a paid-tier member grant is refused');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000f0', 10,
  'stranger grant', p_user => '51000000-0000-4000-8000-000000000002')$$,
  '23503', null, 'a non-member target is refused');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), '51000000-0000-4000-8000-0000000000f0', 10,
  'guest grant', p_user => '51000000-0000-4000-8000-000000000005')$$,
  '23503', null, 'a GUEST target is refused');

-- Grants run as the API role, the way the admin app calls them.
set local role service_role;
select is(pg_temp.grant('51000000-0000-4000-8000-0000000000a1', '51000000-0000-4000-8000-0000000000e0',
  250.5, 'paid support grant') ->> 'replayed', 'false', 'a paid workspace grant succeeds as service_role');
select throws_ok($$insert into private.workspace_ai_credit_grants (id, target_kind, requested_ws_id, ws_id,
    balance_id, transaction_id, amount, reason, granted_by, period_end)
  values (gen_random_uuid(), 'workspace', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), 1, 'forged receipt', gen_random_uuid(), now())$$,
  '42501', null, 'service_role cannot insert a receipt directly');
select throws_ok($$select count(*) from private.workspace_ai_credit_grants$$,
  '42501', null, 'service_role cannot read receipts directly');
reset role;
set local role authenticated;
select throws_ok($$insert into private.workspace_ai_credit_grants (id, target_kind, requested_ws_id, ws_id,
    balance_id, transaction_id, amount, reason, granted_by, period_end)
  values (gen_random_uuid(), 'workspace', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), 1, 'forged receipt', gen_random_uuid(), now())$$,
  '42501', null, 'authenticated cannot insert a receipt');
reset role;
set local role anon;
select throws_ok($$insert into private.workspace_ai_credit_grants (id, target_kind, requested_ws_id, ws_id,
    balance_id, transaction_id, amount, reason, granted_by, period_end)
  values (gen_random_uuid(), 'workspace', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), 1, 'forged receipt', gen_random_uuid(), now())$$,
  '42501', null, 'anon cannot insert a receipt');
reset role;
select is((select total_allocated + bonus_credits - total_used from pg_temp.paid_balance()),
  (select total_allocated + 250.5 - total_used from pg_temp.paid_balance()),
  'remaining credits rise by exactly the grant');
select is(pg_temp.grant('51000000-0000-4000-8000-0000000000a1', '51000000-0000-4000-8000-0000000000e0',
  250.5000, 'paid support grant') ->> 'replayed', 'true', 'a same-payload retry replays');
select is((select bonus_credits from pg_temp.paid_balance()), 250.5::numeric, 'a replay adds nothing');
select throws_ok($$select pg_temp.grant('51000000-0000-4000-8000-0000000000a1', '51000000-0000-4000-8000-0000000000e0',
  300, 'paid support grant')$$, '40001', null, 'a changed amount conflicts');
select throws_ok($$select pg_temp.grant('51000000-0000-4000-8000-0000000000a1', null, 250.5,
  'paid support grant', p_balance => (select id from pg_temp.paid_balance()))$$,
  '40001', null, 'the same balance through another target shape conflicts');
select is((select count(*)::integer from private.workspace_ai_credit_grants), 1,
  'only the RPC grant left a receipt');
select results_eq($$select metadata from public.ai_credit_transactions
  where metadata ->> 'workspace_ai_credit_grant_id' = '51000000-0000-4000-8000-0000000000a1'$$,
  $$values (jsonb_build_object('workspace_ai_credit_grant_id', '51000000-0000-4000-8000-0000000000a1',
    'description', 'Admin credit grant'))$$,
  'the ledger row has one neutral entry without reason or operator');

select is(pg_temp.grant('51000000-0000-4000-8000-0000000000a2', '51000000-0000-4000-8000-0000000000f0', 75,
  'free member grant', p_user => '51000000-0000-4000-8000-000000000004') ->> 'user_id',
  '51000000-0000-4000-8000-000000000004', 'a FREE member grant succeeds');
select is((select bonus_credits from public.workspace_ai_credit_balances
  where user_id = '51000000-0000-4000-8000-000000000004' and ws_id is null and period_end > now()),
  75::numeric, 'the member''s own balance receives it');
select throws_ok($$select pg_temp.grant('51000000-0000-4000-8000-0000000000a2', '51000000-0000-4000-8000-0000000000f0',
  75, 'free member grant', p_user => '51000000-0000-4000-8000-000000000003')$$,
  '40001', null, 'a replay to another member conflicts');
select results_eq($$select target_kind, requested_ws_id, requested_user_id, requested_balance_id,
    ws_id, user_id, amount, reason, granted_by from private.workspace_ai_credit_grants
  where id = '51000000-0000-4000-8000-0000000000a2'$$,
  $$values ('member'::text, '51000000-0000-4000-8000-0000000000f0'::uuid,
    '51000000-0000-4000-8000-000000000004'::uuid, null::uuid,
    '51000000-0000-4000-8000-0000000000f0'::uuid, '51000000-0000-4000-8000-000000000004'::uuid,
    75::numeric(14,4), 'free member grant'::text, '51000000-0000-4000-8000-000000000001'::uuid)$$,
  'the receipt keeps the normalized target, recipient, amount, reason and operator');

-- Root holds the unlimited allowance: on FREE its spend never draws on
-- member wallets, so a member grant there is refused instead of stranded; a
-- paid root still takes a workspace grant.
select * from (
  select throws_ok($$select pg_temp.grant('51000000-0000-4000-8000-0000000000a3', '00000000-0000-0000-0000-000000000000', 5,
    'root grant', p_user => '51000000-0000-4000-8000-000000000001'::uuid)$$,
    'P0002', 'Member balance missing', 'a root grant lands only where root spends')
  where public._resolve_workspace_tier('00000000-0000-0000-0000-000000000000') = 'FREE'
  union all
  select is(pg_temp.grant('51000000-0000-4000-8000-0000000000a3', '00000000-0000-0000-0000-000000000000', 5,
    'root grant') ->> 'ws_id', '00000000-0000-0000-0000-000000000000',
    'a root grant lands only where root spends')
  where public._resolve_workspace_tier('00000000-0000-0000-0000-000000000000') <> 'FREE'
) root_grant;
select is(jsonb_array_length(private.list_workspace_ai_credit_grants('51000000-0000-4000-8000-0000000000f0', 50)),
  1, 'history lists the workspace''s grants');

insert into public.workspace_ai_credit_balances (ws_id, user_id, period_start, period_end, total_allocated, total_used, bonus_credits)
values
  ('51000000-0000-4000-8000-0000000000e0', null, date_trunc('month', now()) - interval '1 month',
    date_trunc('month', now()), 0, 0, 0),
  ('51000000-0000-4000-8000-0000000000e0', null, date_trunc('month', now()) + interval '1 month',
    date_trunc('month', now()) + interval '2 months', 0, 0, 0);
select throws_ok($$select pg_temp.grant(gen_random_uuid(), null, 10, 'ended period', p_balance =>
  (select id from public.workspace_ai_credit_balances
    where ws_id = '51000000-0000-4000-8000-0000000000e0' and period_end <= now()))$$,
  'P0002', null, 'an ended period is refused');
select throws_ok($$select pg_temp.grant(gen_random_uuid(), null, 10, 'future period', p_balance =>
  (select id from public.workspace_ai_credit_balances
    where ws_id = '51000000-0000-4000-8000-0000000000e0' and period_start > now()))$$,
  'P0002', null, 'a future period is refused');

-- A later deletion of the referenced ledger row leaves the receipt, and the
-- used request id still replays instead of crediting again.
delete from public.ai_credit_transactions
  where metadata ->> 'workspace_ai_credit_grant_id' = '51000000-0000-4000-8000-0000000000a2';
select is(pg_temp.grant('51000000-0000-4000-8000-0000000000a2', '51000000-0000-4000-8000-0000000000f0', 75,
  'free member grant', p_user => '51000000-0000-4000-8000-000000000004') ->> 'replayed', 'true',
  'an orphaned receipt still replays');
select is((select bonus_credits from public.workspace_ai_credit_balances
  where user_id = '51000000-0000-4000-8000-000000000004' and ws_id is null and period_end > now()),
  75::numeric, 'an orphaned receipt never credits twice');

-- Rollback (without its own transaction control) then re-apply.
drop function private.grant_workspace_ai_credits(uuid, uuid, uuid, numeric, text, numeric, uuid, uuid);
drop function private.list_workspace_ai_credit_grants(uuid, integer);
select is((select count(*)::integer from private.workspace_ai_credit_grants
  where id = '51000000-0000-4000-8000-0000000000a1'), 1, 'rolling back keeps the receipts');
\ir ../migrations/20261130133000_workspace_ai_credit_grants.sql
select is(pg_temp.grant('51000000-0000-4000-8000-0000000000a1', '51000000-0000-4000-8000-0000000000e0',
  250.5, 'paid support grant') ->> 'replayed', 'true', 'a retry after re-apply still replays');
select is((select bonus_credits from pg_temp.paid_balance()), 250.5::numeric,
  'a retry after re-apply adds nothing');

select * from finish();
rollback;
