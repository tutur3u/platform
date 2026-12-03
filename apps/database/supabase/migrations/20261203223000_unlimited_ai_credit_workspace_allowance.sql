-- Unlimited AI credit allowance for designated workspaces.
--
-- A row in private.ai_credit_workspace_allowances with unlimited = true and
-- no revoked_at removes the credit balance as a stop for that workspace. It
-- is the single source the credit RPCs consult through
-- private.ai_credit_workspace_unlimited; no caller bypasses a gate on its own.
--
-- Usage is still metered: every charge keeps its reservation, deduction,
-- ledger row and total_used update. The workspace spends one workspace-scoped
-- balance whatever the actor (never a member's own FREE balance), and that
-- balance is kept topped up to a large finite headroom, so every existing
-- arithmetic gate (allowance check, deduction, fixed/metered/live holds,
-- output caps) passes without its own exception. Request-count caps
-- (max_requests_per_day per plan and per feature), plan model/feature gates
-- and settlement validation are unchanged. The daily credit limit is a
-- credit allowance and does not apply.
--
-- The Tuturuuu root workspace is seeded as unlimited.

create table if not exists private.ai_credit_workspace_allowances (
  -- A plain id, like other audited credit receipts: deleting a workspace
  -- never silently reopens or removes an allowance decision.
  ws_id uuid primary key,
  unlimited boolean not null default false,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  granted_by uuid,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid,
  check (revoked_by is null or revoked_at is not null)
);
comment on table private.ai_credit_workspace_allowances is
  'Workspace AI credit allowances. unlimited = true without revoked_at removes the balance stop; usage is still metered.';
alter table private.ai_credit_workspace_allowances enable row level security;
revoke all on table private.ai_credit_workspace_allowances
  from public, anon, authenticated, service_role;
grant select on table private.ai_credit_workspace_allowances to service_role;

create or replace function private.ai_credit_workspace_unlimited(p_ws_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce((
    select allowance.unlimited
    from private.ai_credit_workspace_allowances allowance
    where allowance.ws_id = p_ws_id and allowance.revoked_at is null
  ), false);
$$;
comment on function private.ai_credit_workspace_unlimited(uuid) is
  'Whether the workspace has an active unlimited AI credit allowance.';

create or replace function private.ai_credit_unlimited_headroom()
returns numeric
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$ select 100000000::numeric $$;

-- Returns the workspace-scoped balance of the current period, created or
-- topped up so that at least half the headroom remains. Top-ups move
-- total_allocated only; total_used keeps the metered usage. The ledger gets
-- one allocation row when the balance is created and one adjustment row per
-- top-up, carrying the exact delta.
create or replace function private.provision_unlimited_ai_credit_balance(
  p_ws_id uuid
)
returns setof public.workspace_ai_credit_balances
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_period_start timestamptz := date_trunc('month', now());
  v_headroom numeric := private.ai_credit_unlimited_headroom();
  v_balance public.workspace_ai_credit_balances;
  v_created_id uuid;
  v_previous_allocated numeric;
begin
  if not private.ai_credit_workspace_unlimited(p_ws_id) then
    raise exception 'Workspace has no unlimited AI credit allowance'
      using errcode = '42501';
  end if;

  insert into public.workspace_ai_credit_balances
    (ws_id, user_id, period_start, period_end, total_allocated, total_used, bonus_credits)
  values
    (p_ws_id, null, v_period_start, v_period_start + interval '1 month', v_headroom, 0, 0)
  on conflict do nothing
  returning id into v_created_id;

  if v_created_id is not null then
    insert into public.ai_credit_transactions
      (ws_id, user_id, balance_id, transaction_type, amount, feature, metadata)
    values
      (p_ws_id, null, v_created_id, 'allocation', v_headroom, null,
       jsonb_build_object('scope', 'workspace', 'allowance', 'unlimited',
         'period_start', v_period_start::text));
  end if;

  select * into v_balance
    from public.workspace_ai_credit_balances
   where ws_id = p_ws_id and user_id is null and period_start = v_period_start;

  if v_balance.id is null then
    raise exception 'Unlimited AI credit balance missing';
  end if;

  if v_balance.total_allocated + v_balance.bonus_credits - v_balance.total_used
      < v_headroom / 2 then
    -- The row lock re-checks the condition, so concurrent callers top up once.
    select total_allocated into v_previous_allocated
      from public.workspace_ai_credit_balances
     where id = v_balance.id
       and total_allocated + bonus_credits - total_used < v_headroom / 2
     for update;
    if found then
      update public.workspace_ai_credit_balances
         set total_allocated = total_used - bonus_credits + v_headroom,
             updated_at = now()
       where id = v_balance.id
      returning * into v_balance;
      insert into public.ai_credit_transactions
        (ws_id, user_id, balance_id, transaction_type, amount, feature, metadata)
      values
        (p_ws_id, null, v_balance.id, 'adjustment',
         v_balance.total_allocated - v_previous_allocated, null,
         jsonb_build_object('scope', 'workspace', 'allowance', 'unlimited',
           'reason', 'unlimited_top_up', 'period_start', v_period_start::text));
    else
      select * into v_balance
        from public.workspace_ai_credit_balances
       where id = v_balance.id;
    end if;
  end if;

  return next v_balance;
end;
$$;

-- Revokes an allowance and closes the headroom it left in the current period:
-- the workspace-scoped balance keeps its metered usage and bonus credits, but
-- no remaining allocation, until the next period starts on the normal track.
create or replace function private.revoke_unlimited_ai_credit_allowance(
  p_ws_id uuid,
  p_actor_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_period_start timestamptz := date_trunc('month', now());
  v_balance public.workspace_ai_credit_balances;
  v_closed numeric;
begin
  update private.ai_credit_workspace_allowances
     set revoked_at = now(), revoked_by = p_actor_id
   where ws_id = p_ws_id and revoked_at is null;
  if not found then
    raise exception 'Workspace has no active AI credit allowance'
      using errcode = 'P0002';
  end if;

  select * into v_balance
    from public.workspace_ai_credit_balances
   where ws_id = p_ws_id and user_id is null and period_start = v_period_start
   for update;
  if v_balance.id is null then
    return;
  end if;

  v_closed := greatest(v_balance.total_used - v_balance.bonus_credits, 0);
  if v_closed < v_balance.total_allocated then
    update public.workspace_ai_credit_balances
       set total_allocated = v_closed, updated_at = now()
     where id = v_balance.id;
    insert into public.ai_credit_transactions
      (ws_id, user_id, balance_id, transaction_type, amount, feature, metadata)
    values
      (p_ws_id, null, v_balance.id, 'adjustment',
       v_closed - v_balance.total_allocated, null,
       jsonb_build_object('scope', 'workspace', 'allowance', 'unlimited',
         'reason', 'unlimited_revoked', 'period_start', v_period_start::text));
  end if;
end;
$$;
revoke all on function private.revoke_unlimited_ai_credit_allowance(uuid, uuid)
  from public, anon, authenticated, service_role;

revoke all on function private.ai_credit_workspace_unlimited(uuid),
  private.ai_credit_unlimited_headroom(),
  private.provision_unlimited_ai_credit_balance(uuid)
  from public, anon, authenticated;
grant execute on function private.ai_credit_workspace_unlimited(uuid),
  private.ai_credit_unlimited_headroom(),
  private.provision_unlimited_ai_credit_balance(uuid)
  to service_role;

insert into private.ai_credit_workspace_allowances (ws_id, unlimited, reason)
values ('00000000-0000-0000-0000-000000000000', true, 'Tuturuuu root workspace')
on conflict (ws_id) do nothing;

CREATE OR REPLACE FUNCTION public.get_or_create_credit_balance(
  p_ws_id UUID,
  p_user_id UUID DEFAULT NULL
)
RETURNS SETOF public.workspace_ai_credit_balances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_period_start TIMESTAMPTZ;
  v_period_end TIMESTAMPTZ;
  v_balance RECORD;
  v_tier workspace_product_tier;
  v_allocation RECORD;
  v_total_credits NUMERIC;
  v_seat_count INTEGER;
BEGIN
  -- An unlimited allowance always spends one workspace-scoped balance, so
  -- its headroom never reaches a member's own FREE balance.
  IF private.ai_credit_workspace_unlimited(p_ws_id) THEN
    RETURN QUERY SELECT * FROM private.provision_unlimited_ai_credit_balance(p_ws_id);
    RETURN;
  END IF;

  v_period_start := date_trunc('month', now());
  v_period_end := (date_trunc('month', now()) + INTERVAL '1 month');

  -- Resolve workspace tier
  v_tier := public._resolve_workspace_tier(p_ws_id);

  -- Route based on tier
  IF v_tier = 'FREE' AND p_user_id IS NOT NULL THEN
    -- FREE track: user-level balance
    SELECT * INTO v_balance
      FROM public.workspace_ai_credit_balances
     WHERE user_id = p_user_id AND ws_id IS NULL AND period_start = v_period_start;

    IF FOUND THEN
      RETURN NEXT v_balance;
      RETURN;
    END IF;

    -- Read allocation for FREE tier
    SELECT * INTO v_allocation
      FROM public.ai_credit_plan_allocations
     WHERE tier = 'FREE' AND is_active = TRUE;

    v_total_credits := COALESCE(v_allocation.monthly_credits, 0);

    INSERT INTO public.workspace_ai_credit_balances
      (user_id, ws_id, period_start, period_end, total_allocated, total_used, bonus_credits)
    VALUES
      (p_user_id, NULL, v_period_start, v_period_end, v_total_credits, 0, 0)
    ON CONFLICT DO NOTHING;

    -- Re-fetch
    SELECT * INTO v_balance
      FROM public.workspace_ai_credit_balances
     WHERE user_id = p_user_id AND ws_id IS NULL AND period_start = v_period_start;

    -- Insert allocation transaction
    IF v_balance IS NOT NULL THEN
      INSERT INTO public.ai_credit_transactions
        (ws_id, user_id, balance_id, transaction_type, amount, feature, metadata)
      VALUES
        (NULL, p_user_id, v_balance.id, 'allocation', v_balance.total_allocated, NULL,
         jsonb_build_object('tier', 'FREE', 'scope', 'user', 'period_start', v_period_start::TEXT))
      ON CONFLICT DO NOTHING;
    END IF;

    RETURN NEXT v_balance;
    RETURN;
  ELSE
    -- PAID track (or FREE without user_id): workspace-level balance
    SELECT * INTO v_balance
      FROM public.workspace_ai_credit_balances
     WHERE ws_id = p_ws_id AND user_id IS NULL AND period_start = v_period_start;

    IF FOUND THEN
      RETURN NEXT v_balance;
      RETURN;
    END IF;

    -- Read allocation for tier
    SELECT * INTO v_allocation
      FROM public.ai_credit_plan_allocations
     WHERE tier = v_tier AND is_active = TRUE;

    IF NOT FOUND THEN
      INSERT INTO public.workspace_ai_credit_balances
        (ws_id, user_id, period_start, period_end, total_allocated, total_used, bonus_credits)
      VALUES
        (p_ws_id, NULL, v_period_start, v_period_end, 0, 0, 0)
      ON CONFLICT DO NOTHING;
    ELSE
      -- For paid tiers, compute allocation from credits_per_seat * seat_count
      IF v_allocation.credits_per_seat IS NOT NULL THEN
        -- Get seat count from subscription, fallback to member count
        SELECT COALESCE(
          (SELECT ws2.seat_count
             FROM public.workspace_subscriptions ws2
            WHERE ws2.ws_id = p_ws_id AND ws2.status = 'active'
            ORDER BY ws2.created_at DESC
            LIMIT 1),
          (SELECT count(*)::INTEGER FROM public.workspace_members WHERE ws_id = p_ws_id)
        ) INTO v_seat_count;

        v_total_credits := v_allocation.credits_per_seat * GREATEST(v_seat_count, 1);
      ELSE
        v_total_credits := v_allocation.monthly_credits;
      END IF;

      INSERT INTO public.workspace_ai_credit_balances
        (ws_id, user_id, period_start, period_end, total_allocated, total_used, bonus_credits)
      VALUES
        (p_ws_id, NULL, v_period_start, v_period_end, v_total_credits, 0, 0)
      ON CONFLICT DO NOTHING;
    END IF;

    -- Re-fetch
    SELECT * INTO v_balance
      FROM public.workspace_ai_credit_balances
     WHERE ws_id = p_ws_id AND user_id IS NULL AND period_start = v_period_start;

    -- Insert allocation transaction
    IF v_balance IS NOT NULL THEN
      INSERT INTO public.ai_credit_transactions
        (ws_id, user_id, balance_id, transaction_type, amount, feature, metadata)
      VALUES
        (p_ws_id, NULL, v_balance.id, 'allocation', v_balance.total_allocated, NULL,
         jsonb_build_object('tier', v_tier::TEXT, 'scope', 'workspace', 'period_start', v_period_start::TEXT))
      ON CONFLICT DO NOTHING;
    END IF;

    RETURN NEXT v_balance;
    RETURN;
  END IF;
END;
$$;


create or replace function public.check_ai_credit_allowance(
  p_ws_id uuid,
  p_model_id text,
  p_feature text,
  p_estimated_input_tokens integer default null,
  p_user_id uuid default null
)
returns table (
  allowed boolean,
  remaining_credits numeric,
  tier text,
  max_output_tokens integer,
  error_code text,
  error_message text
)
language plpgsql
volatile
security definer
set search_path to pg_catalog, public, private, pg_temp
as $$
declare
  v_tier workspace_product_tier;
  v_allocation record;
  v_balance record;
  v_remaining numeric;
  v_model record;
  v_feature_access record;
  v_feature_exists boolean;
  v_daily_used numeric;
  v_daily_request_count integer;
  v_feature_daily_count integer;
  v_effective_max_output integer;
  v_estimated_cost numeric;
  v_included_remaining numeric;
  v_payg_remaining numeric;
begin
  v_tier := public._resolve_workspace_tier(p_ws_id);

  select * into v_allocation
    from public.ai_credit_plan_allocations
   where ai_credit_plan_allocations.tier = v_tier and is_active = true;

  if not found then
    return query select false, 0::numeric, v_tier::text, null::integer,
      'NO_ALLOCATION'::text, 'No credit allocation configured for this tier'::text;
    return;
  end if;

  if array_length(v_allocation.allowed_models, 1) > 0
    and not private.ai_internal_payer_allows_model(p_ws_id, p_model_id, p_feature) then
    if not (p_model_id = any(v_allocation.allowed_models)) then
      if not exists (
        select 1 from unnest(v_allocation.allowed_models) as m
        where m = p_model_id or split_part(m, '/', 2) = p_model_id
           or p_model_id = split_part(m, '/', 2)
      ) then
        return query select false, 0::numeric, v_tier::text, null::integer,
          'MODEL_NOT_ALLOWED'::text,
          format('Model %s is not available on the %s plan', p_model_id, v_tier::text)::text;
        return;
      end if;
    end if;
  end if;

  select gm.max_tokens, gm.input_price_per_token, gm.output_price_per_token
    into v_model
    from private.ai_gateway_models gm
   where (gm.id = p_model_id or gm.id = 'google/' || p_model_id)
     and gm.is_enabled = true;

  select * into v_feature_access
    from public.ai_credit_feature_access fa
   where fa.tier = v_tier and fa.feature = p_feature;

  v_feature_exists := found;

  if v_feature_exists and not v_feature_access.enabled
    and not private.ai_internal_payer_allows_model(p_ws_id, p_model_id, p_feature) then
    return query select false, 0::numeric, v_tier::text, null::integer,
      'FEATURE_NOT_ALLOWED'::text,
      format('Feature %s is not available on the %s plan', p_feature, v_tier::text)::text;
    return;
  end if;

  select * into v_balance
    from public.get_or_create_credit_balance(p_ws_id, p_user_id);

  v_included_remaining := v_balance.total_allocated + v_balance.bonus_credits - v_balance.total_used;
  v_payg_remaining := public._get_active_payg_credits(p_ws_id);
  v_remaining := v_included_remaining + coalesce(v_payg_remaining, 0);

  if v_remaining <= 0 then
    return query select false, v_remaining, v_tier::text, null::integer,
      'CREDITS_EXHAUSTED'::text,
      'AI credits have been used up'::text;
    return;
  end if;

  -- The daily credit limit is a credit allowance; request caps still apply.
  if v_allocation.daily_limit is not null
    and not private.ai_credit_workspace_unlimited(p_ws_id) then
    select coalesce(sum(abs(amount)), 0) into v_daily_used
      from public.ai_credit_transactions
     where balance_id = v_balance.id
       and transaction_type = 'deduction'
       and created_at >= date_trunc('day', now());

    if v_daily_used >= v_allocation.daily_limit then
      return query select false, v_remaining, v_tier::text, null::integer,
        'DAILY_LIMIT_REACHED'::text,
        'Daily AI credit limit has been reached'::text;
      return;
    end if;
  end if;

  if v_allocation.max_requests_per_day is not null then
    select count(*) into v_daily_request_count
      from public.ai_credit_transactions
     where balance_id = v_balance.id
       and transaction_type = 'deduction'
       and created_at >= date_trunc('day', now());

    if v_daily_request_count >= v_allocation.max_requests_per_day then
      return query select false, v_remaining, v_tier::text, null::integer,
        'DAILY_LIMIT_REACHED'::text,
        'Daily AI request limit has been reached'::text;
      return;
    end if;
  end if;

  if v_feature_exists and v_feature_access.max_requests_per_day is not null then
    select count(*) into v_feature_daily_count
      from public.ai_credit_transactions
     where balance_id = v_balance.id
       and transaction_type = 'deduction'
       and feature = p_feature
       and created_at >= date_trunc('day', now());

    if v_feature_daily_count >= v_feature_access.max_requests_per_day then
      return query select false, v_remaining, v_tier::text, null::integer,
        'DAILY_LIMIT_REACHED'::text,
        format('Daily limit for %s has been reached', p_feature)::text;
      return;
    end if;
  end if;

  v_effective_max_output := v_allocation.max_output_tokens_per_request;
  if v_model.max_tokens is not null then
    if v_effective_max_output is null then
      v_effective_max_output := v_model.max_tokens;
    else
      v_effective_max_output := least(v_effective_max_output, v_model.max_tokens);
    end if;
  end if;

  if p_estimated_input_tokens is not null and v_model.input_price_per_token is not null then
    v_estimated_cost := (
      p_estimated_input_tokens::numeric * v_model.input_price_per_token +
      coalesce(v_effective_max_output, 8192)::numeric * v_model.output_price_per_token
    ) / 0.0001 * v_allocation.markup_multiplier;

    if v_estimated_cost > v_remaining then
      return query select false, v_remaining, v_tier::text, v_effective_max_output,
        'CREDITS_EXHAUSTED'::text,
        'Insufficient credits for estimated request cost'::text;
      return;
    end if;
  end if;

  return query select true, v_remaining, v_tier::text, v_effective_max_output,
    null::text, null::text;
  return;
end;
$$;
