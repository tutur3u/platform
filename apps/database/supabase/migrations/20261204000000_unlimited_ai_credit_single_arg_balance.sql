-- The single-argument get_or_create_credit_balance(uuid) overload honours an
-- unlimited AI credit allowance the same way as the (uuid, uuid) overload: an
-- unlimited workspace always gets its workspace-scoped balance from
-- private.provision_unlimited_ai_credit_balance, kept topped up to the
-- headroom. Without the branch this overload would create the plan's finite
-- allocation for the period, and the unlimited provisioner would then find
-- that row and top it up instead of creating the unlimited allocation.
--
-- The plain workspace path reads and inserts the workspace-scoped row
-- (user_id is null) and names the partial unique index
-- idx_credit_balance_ws_period as its conflict arbiter. The (ws_id,
-- period_start) constraint it named before was replaced by that index, so the
-- insert raised "no unique or exclusion constraint matching the ON CONFLICT
-- specification" for every workspace without a balance in the period.
--
-- The return type and the service-role-only EXECUTE grant are unchanged.
-- search_path matches the (uuid, uuid) overload.
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create or replace function public.get_or_create_credit_balance(p_ws_id uuid)
returns setof public.workspace_ai_credit_balances
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_balance record;
  v_tier workspace_product_tier;
  v_allocation record;
begin
  if private.ai_credit_workspace_unlimited(p_ws_id) then
    return query select * from private.provision_unlimited_ai_credit_balance(p_ws_id);
    return;
  end if;

  v_period_start := date_trunc('month', now());
  v_period_end := date_trunc('month', now()) + interval '1 month';

  select *
  into v_balance
  from public.workspace_ai_credit_balances
  where ws_id = p_ws_id
    and user_id is null
    and period_start = v_period_start;

  if found then
    return next v_balance;
    return;
  end if;

  v_tier := public._resolve_workspace_tier(p_ws_id);

  select *
  into v_allocation
  from public.ai_credit_plan_allocations
  where tier = v_tier
    and is_active = true;

  if not found then
    insert into public.workspace_ai_credit_balances (
      ws_id,
      period_start,
      period_end,
      total_allocated,
      total_used,
      bonus_credits
    )
    values (p_ws_id, v_period_start, v_period_end, 0, 0, 0)
    on conflict (ws_id, period_start)
      where ws_id is not null and user_id is null
      do nothing;
  else
    insert into public.workspace_ai_credit_balances (
      ws_id,
      period_start,
      period_end,
      total_allocated,
      total_used,
      bonus_credits
    )
    values (
      p_ws_id,
      v_period_start,
      v_period_end,
      v_allocation.monthly_credits,
      0,
      0
    )
    on conflict (ws_id, period_start)
      where ws_id is not null and user_id is null
      do nothing;
  end if;

  select *
  into v_balance
  from public.workspace_ai_credit_balances
  where ws_id = p_ws_id
    and user_id is null
    and period_start = v_period_start;

  insert into public.ai_credit_transactions (
    ws_id,
    balance_id,
    transaction_type,
    amount,
    feature,
    metadata
  )
  values (
    p_ws_id,
    v_balance.id,
    'allocation',
    v_balance.total_allocated,
    null,
    jsonb_build_object(
      'tier',
      v_tier::text,
      'period_start',
      v_period_start::text
    )
  )
  on conflict do nothing;

  return next v_balance;
  return;
end;
$function$;

revoke all on function public.get_or_create_credit_balance(uuid)
  from public, anon, authenticated;
grant execute on function public.get_or_create_credit_balance(uuid) to service_role;
