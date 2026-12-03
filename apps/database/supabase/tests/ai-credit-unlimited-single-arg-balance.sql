-- The single-argument get_or_create_credit_balance(uuid) overload gives an
-- unlimited workspace the same workspace-scoped headroom balance as the
-- (uuid, uuid) overload, and keeps the plan allocation for other workspaces.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(15);

insert into public.users (id, display_name) values
  ('54000000-0000-4000-8000-000000000001', 'Unlimited staff'),
  ('54000000-0000-4000-8000-000000000002', 'Limited owner')
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id, personal) values
  ('00000000-0000-0000-0000-000000000000', 'Tuturuuu', '54000000-0000-4000-8000-000000000001', false),
  ('54000000-0000-4000-8000-0000000000a0', 'Limited', '54000000-0000-4000-8000-000000000002', false)
on conflict (id) do nothing;
-- Keep the fixture on the FREE track whatever the seed holds.
delete from public.workspace_subscriptions
where ws_id in ('00000000-0000-0000-0000-000000000000', '54000000-0000-4000-8000-0000000000a0');
delete from private.workspace_review_plan_grants
where ws_id in ('00000000-0000-0000-0000-000000000000', '54000000-0000-4000-8000-0000000000a0');
delete from public.workspace_ai_credit_balances
where ws_id in ('00000000-0000-0000-0000-000000000000', '54000000-0000-4000-8000-0000000000a0');
update public.ai_credit_plan_allocations set monthly_credits = 250
 where tier = 'FREE' and is_active;

-- Privileges and configuration, checked before the test-only rename below.
select ok(
  bool_and(not has_function_privilege(r.role, 'public.get_or_create_credit_balance(uuid)', 'execute')),
  'client roles cannot call the single-argument overload'
)
from (values ('anon'), ('authenticated')) r(role);
select ok(has_function_privilege('service_role', 'public.get_or_create_credit_balance(uuid)', 'execute'),
  'service_role can call the single-argument overload');
select is(
  (select prosecdef from pg_proc where oid = 'public.get_or_create_credit_balance(uuid)'::regprocedure),
  true, 'the overload stays security definer');
select is(
  (select proconfig from pg_proc where oid = 'public.get_or_create_credit_balance(uuid)'::regprocedure),
  array['search_path=pg_catalog, public, pg_temp'],
  'the overload pins the same search_path as the (uuid, uuid) overload');

-- A one-argument call is ambiguous with the defaulted (uuid, uuid) overload,
-- so the test reaches it under a temporary name (rolled back below).
alter function public.get_or_create_credit_balance(uuid) rename to ttr_single_arg_credit_balance;

create function pg_temp.root_balance() returns public.workspace_ai_credit_balances
language sql as $$
  select * from public.workspace_ai_credit_balances
  where ws_id = '00000000-0000-0000-0000-000000000000' and user_id is null
    and period_start = date_trunc('month', now())
$$;

-- Unlimited: the first call provisions the headroom balance.
create temporary table root_first as
select * from public.ttr_single_arg_credit_balance('00000000-0000-0000-0000-000000000000');
select ok((select ws_id = '00000000-0000-0000-0000-000000000000' and user_id is null from root_first),
  'an unlimited workspace gets its workspace-scoped balance');
select ok((select total_allocated >= private.ai_credit_unlimited_headroom() from root_first),
  'the balance starts with the unlimited headroom, not the plan allocation');
select is((select count(*)::integer from public.ai_credit_transactions
  where balance_id = (select id from root_first) and transaction_type = 'allocation'
    and metadata ->> 'allowance' = 'unlimited'), 1,
  'creation writes one unlimited allocation row');
select is((select id from public.get_or_create_credit_balance(
    '00000000-0000-0000-0000-000000000000', '54000000-0000-4000-8000-000000000001')),
  (select id from root_first),
  'both overloads return the same workspace-scoped balance');

-- Unlimited: an exhausted balance is topped up without rewriting usage.
update public.workspace_ai_credit_balances
   set total_used = total_allocated + 5
 where id = (select id from root_first);
create temporary table root_topped as
select * from public.ttr_single_arg_credit_balance('00000000-0000-0000-0000-000000000000');
select ok((select total_allocated + bonus_credits - total_used >= private.ai_credit_unlimited_headroom() / 2
  from root_topped), 'an exhausted unlimited balance is topped up');
select is((select total_used from root_topped), (select total_allocated + 5 from root_first),
  'the top-up keeps metered usage');
select is((select count(*)::integer from public.ai_credit_transactions
  where balance_id = (select id from root_first) and transaction_type = 'adjustment'), 1,
  'the top-up writes one adjustment row');

-- Other workspaces keep the plan allocation.
create temporary table limited_first as
select * from public.ttr_single_arg_credit_balance('54000000-0000-4000-8000-0000000000a0');
select is((select total_allocated from limited_first), 250::numeric,
  'a workspace without an allowance gets the plan allocation');
select is((select id from public.ttr_single_arg_credit_balance('54000000-0000-4000-8000-0000000000a0')),
  (select id from limited_first), 'a repeated call returns the existing workspace balance');

-- Revocation returns the overload to the normal track with no headroom left.
select private.revoke_unlimited_ai_credit_allowance(
  '00000000-0000-0000-0000-000000000000', '54000000-0000-4000-8000-000000000001');
create temporary table root_revoked as
select * from public.ttr_single_arg_credit_balance('00000000-0000-0000-0000-000000000000');
select is((select id from root_revoked), (select id from root_first),
  'a revoked workspace reads its existing balance');
select ok((select total_allocated + bonus_credits - total_used <= 0 from root_revoked),
  'a revoked workspace is not topped up');

select * from finish();
rollback;
