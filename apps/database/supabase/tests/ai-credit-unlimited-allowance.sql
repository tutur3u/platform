-- Unlimited AI credit allowance: privileges, root seed, workspace-scoped
-- spend, metering kept, credit gates lifted, request caps kept, revocation,
-- and the Meet "automatic" credit source constraint.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(30);

insert into public.users (id, display_name) values
  ('53000000-0000-4000-8000-000000000001', 'Unlimited staff'),
  ('53000000-0000-4000-8000-000000000002', 'Limited owner')
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id, personal) values
  ('00000000-0000-0000-0000-000000000000', 'Tuturuuu', '53000000-0000-4000-8000-000000000001', false),
  ('53000000-0000-4000-8000-0000000000a0', 'Limited', '53000000-0000-4000-8000-000000000002', false)
on conflict (id) do nothing;
-- Keep the fixture on the FREE track whatever the seed holds.
delete from public.workspace_subscriptions
where ws_id in ('00000000-0000-0000-0000-000000000000', '53000000-0000-4000-8000-0000000000a0');
delete from private.workspace_review_plan_grants
where ws_id in ('00000000-0000-0000-0000-000000000000', '53000000-0000-4000-8000-0000000000a0');
delete from public.workspace_ai_credit_balances
where ws_id = '00000000-0000-0000-0000-000000000000'
   or user_id in ('53000000-0000-4000-8000-000000000001', '53000000-0000-4000-8000-000000000002');
-- Pin the FREE plan gates this file exercises, whatever the seed holds.
update public.ai_credit_plan_allocations
   set allowed_models = '{}', daily_limit = null, max_requests_per_day = null
 where tier = 'FREE' and is_active;
update public.ai_credit_feature_access set enabled = true
 where tier = 'FREE' and feature = 'chat';
update private.ai_gateway_models set is_enabled = true
 where id = 'google/gemini-3.1-flash-lite';

create function pg_temp.root_balance() returns public.workspace_ai_credit_balances
language sql as $$
  select * from public.workspace_ai_credit_balances
  where ws_id = '00000000-0000-0000-0000-000000000000' and user_id is null
    and period_start = date_trunc('month', now())
$$;
create function pg_temp.allowance(p_ws uuid, p_user uuid)
returns table (allowed boolean, remaining numeric, error_code text)
language sql as $$
  select c.allowed, c.remaining_credits, c.error_code
  from public.check_ai_credit_allowance(p_ws, 'google/gemini-3.1-flash-lite', 'chat', 1000, p_user) c
$$;
create function pg_temp.charge(p_ws uuid, p_user uuid)
returns table (success boolean, credits_deducted numeric, error_code text)
language sql as $$
  select d.success, d.credits_deducted, d.error_code
  from public.deduct_ai_credits(
    p_ws_id => p_ws,
    p_model_id => 'google/gemini-3.1-flash-lite',
    p_input_tokens => 1000,
    p_output_tokens => 500,
    p_feature => 'chat',
    p_user_id => p_user
  ) d
$$;

-- Privileges.
select ok(
  bool_and(not has_function_privilege(r.role, f.sig, 'execute')),
  'client roles cannot call the allowance functions'
)
from (values ('anon'), ('authenticated')) r(role)
cross join (values
  ('private.ai_credit_workspace_unlimited(uuid)'),
  ('private.ai_credit_unlimited_headroom()'),
  ('private.provision_unlimited_ai_credit_balance(uuid)'),
  ('private.revoke_unlimited_ai_credit_allowance(uuid,uuid)')
) f(sig);
select ok(not has_function_privilege('service_role',
  'private.revoke_unlimited_ai_credit_allowance(uuid,uuid)', 'execute'),
  'service_role cannot revoke allowances');
select ok(
  bool_and(not has_table_privilege(r.role, 'private.ai_credit_workspace_allowances', p.privilege)),
  'client roles have no privilege on the allowance table'
)
from (values ('anon'), ('authenticated')) r(role)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(privilege);
select ok(
  not has_table_privilege('service_role', 'private.ai_credit_workspace_allowances', 'INSERT')
    and not has_table_privilege('service_role', 'private.ai_credit_workspace_allowances', 'UPDATE')
    and has_table_privilege('service_role', 'private.ai_credit_workspace_allowances', 'SELECT'),
  'service_role can read allowances but not grant them'
);

-- Seed.
select ok(private.ai_credit_workspace_unlimited('00000000-0000-0000-0000-000000000000'),
  'the root workspace is unlimited');
select ok(not private.ai_credit_workspace_unlimited('53000000-0000-4000-8000-0000000000a0'),
  'other workspaces are not unlimited');
select is(public._resolve_workspace_tier('00000000-0000-0000-0000-000000000000')::text, 'FREE',
  'the fixture keeps root on the FREE tier');

-- Spend goes to one workspace-scoped balance, never the member's FREE wallet.
create temporary table root_first as
select * from public.get_or_create_credit_balance(
  '00000000-0000-0000-0000-000000000000', '53000000-0000-4000-8000-000000000001');
select ok((select ws_id = '00000000-0000-0000-0000-000000000000' and user_id is null from root_first),
  'root spend uses the workspace-scoped balance even with an actor');
select is((select count(*)::integer from public.workspace_ai_credit_balances
  where user_id = '53000000-0000-4000-8000-000000000001'), 0,
  'no member FREE balance is created for root spend');
select ok((select total_allocated >= private.ai_credit_unlimited_headroom() from root_first),
  'the root balance starts with the headroom');

-- Exhausted on paper, the allowance check still admits and reports headroom.
update public.workspace_ai_credit_balances
   set total_used = total_allocated + 5
 where id = (select id from root_first);
create temporary table root_check as
select * from pg_temp.allowance('00000000-0000-0000-0000-000000000000', '53000000-0000-4000-8000-000000000001');
select is((select allowed from root_check), true, 'an exhausted root balance is admitted');
select ok((select remaining from root_check) >= private.ai_credit_unlimited_headroom() / 2,
  'the reported remaining credits are the topped-up headroom');
select is((select total_used from pg_temp.root_balance()),
  (select total_allocated + 5 from root_first),
  'a top-up never rewrites metered usage');
select is((select count(*)::integer from public.ai_credit_transactions
  where balance_id = (select id from root_first) and transaction_type = 'allocation'), 1,
  'repeated balance reads write one allocation row');
select is((select array_agg(amount) from public.ai_credit_transactions
  where balance_id = (select id from root_first) and transaction_type = 'adjustment'),
  array[(select total_allocated from pg_temp.root_balance()) - (select total_allocated from root_first)],
  'the top-up writes one adjustment row with its exact delta');

-- Metering is kept.
create temporary table used_before as select total_used as used from pg_temp.root_balance();
create temporary table root_charge as
select * from pg_temp.charge('00000000-0000-0000-0000-000000000000', '53000000-0000-4000-8000-000000000001');
select is((select success from root_charge), true, 'a root charge succeeds');
select ok((select credits_deducted from root_charge) > 0, 'a root charge deducts credits');
select is((select total_used - (select used from used_before) from pg_temp.root_balance()),
  (select credits_deducted from root_charge), 'the charge is added to total_used');
select is((select count(*)::integer from public.ai_credit_transactions
  where balance_id = (select id from pg_temp.root_balance()) and transaction_type = 'deduction'), 1,
  'the charge writes one ledger deduction');

-- Daily credit limit is lifted for root only; request caps still apply.
update public.ai_credit_plan_allocations set daily_limit = 0.0001, max_requests_per_day = null
 where tier = 'FREE' and is_active;
select is((select allowed from pg_temp.allowance('00000000-0000-0000-0000-000000000000', null)), true,
  'the daily credit limit does not stop root');
create temporary table limited_wallet as
select id from public.get_or_create_credit_balance(
  '53000000-0000-4000-8000-0000000000a0', '53000000-0000-4000-8000-000000000002');
update public.workspace_ai_credit_balances set total_allocated = 100000, total_used = 0, bonus_credits = 0
 where id = (select id from limited_wallet);
select is((select success from pg_temp.charge('53000000-0000-4000-8000-0000000000a0', '53000000-0000-4000-8000-000000000002')),
  true, 'a limited workspace charge succeeds');
select is((select error_code from pg_temp.allowance('53000000-0000-4000-8000-0000000000a0', '53000000-0000-4000-8000-000000000002')),
  'DAILY_LIMIT_REACHED', 'the daily credit limit still stops other workspaces');
update public.ai_credit_plan_allocations set daily_limit = null, max_requests_per_day = 1
 where tier = 'FREE' and is_active;
select is((select error_code from pg_temp.allowance('00000000-0000-0000-0000-000000000000', null)),
  'DAILY_LIMIT_REACHED', 'the daily request cap still applies to root');

-- Revocation restores the normal track.
select private.revoke_unlimited_ai_credit_allowance(
  '00000000-0000-0000-0000-000000000000', '53000000-0000-4000-8000-000000000001');
select ok(not private.ai_credit_workspace_unlimited('00000000-0000-0000-0000-000000000000'),
  'a revoked allowance is not unlimited');
select ok((select total_allocated + bonus_credits - total_used <= 0 from pg_temp.root_balance()),
  'revocation closes the remaining headroom');
select is((select error_code from pg_temp.allowance('00000000-0000-0000-0000-000000000000', null)),
  'CREDITS_EXHAUSTED', 'a revoked workspace cannot spend the old headroom');
select throws_ok($$select private.revoke_unlimited_ai_credit_allowance(
  '00000000-0000-0000-0000-000000000000', '53000000-0000-4000-8000-000000000001')$$,
  'P0002', null, 'revoking twice is refused');
select throws_ok($$select private.provision_unlimited_ai_credit_balance('00000000-0000-0000-0000-000000000000')$$,
  '42501', null, 'provisioning refuses a workspace without an allowance');

-- Meet automatic credit source.
insert into public.workspace_meetings (id, ws_id, creator_id, name, time)
values ('53000000-0000-4000-8000-0000000000c0', '53000000-0000-4000-8000-0000000000a0',
  '53000000-0000-4000-8000-000000000002', 'Automatic payer', now());
select lives_ok($$insert into private.meet_ai_room_settings (meeting_id, credit_source, payer_ws_id, authorized_by)
  values ('53000000-0000-4000-8000-0000000000c0', 'automatic', null, '53000000-0000-4000-8000-000000000002')$$,
  'automatic is a stored credit source without a payer workspace');
select throws_ok($$update private.meet_ai_room_settings set payer_ws_id = '53000000-0000-4000-8000-0000000000a0'
  where meeting_id = '53000000-0000-4000-8000-0000000000c0'$$,
  '23514', null, 'automatic never stores a payer workspace');

select * from finish();
rollback;
