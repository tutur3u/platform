-- Platform-admin AI credit grants.
--
-- A grant is an audited, idempotent request keyed by its request id. It adds
-- to a balance's bonus_credits and appends one 'bonus' row to the
-- public.ai_credit_transactions ledger in the same transaction, the mechanism
-- private.grant_account_benefit uses for personal workspaces. Bonus credits
-- belong to the billing period, so a grant expires with it.
--
-- Targets, exactly one per grant:
-- * workspace (p_ws_id only): the workspace-scoped balance of the current
--   period. Members of FREE-tier workspaces spend from their own user-scoped
--   balances, so a workspace grant there is refused rather than recorded as
--   credits nobody can spend.
-- * member (p_ws_id + p_user_id): the MEMBER-type member's user-scoped FREE
--   balance of the current period. Only FREE-tier workspaces accept it,
--   because paid members spend from the workspace balance.
-- * balance (p_balance_id, optional p_ws_id): that exact current-period
--   balance row, workspace- or user-scoped.
--
-- Receipts are durable: rows hold plain ids without foreign keys, so a later
-- deletion elsewhere never removes a receipt or reopens its request id. No
-- API role can read or write the table; only the SECURITY DEFINER grant and
-- history functions below touch it, so every receipt was written in the same
-- transaction as its ledger row and balance update. The rollback keeps the
-- table. The requested target is stored normalized so a replay matches only
-- the exact original request. The operator's reason and identity stay in this
-- private table; the ledger row a recipient can read carries a neutral
-- description and the grant id only.
create table if not exists private.workspace_ai_credit_grants (
  id uuid primary key,
  target_kind text not null check (target_kind in ('workspace', 'member', 'balance')),
  requested_ws_id uuid,
  requested_user_id uuid,
  requested_balance_id uuid,
  ws_id uuid,
  user_id uuid,
  balance_id uuid not null,
  transaction_id uuid not null,
  amount numeric(14,4) not null check (amount > 0 and amount <= 1000000),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  granted_by uuid not null,
  period_end timestamptz not null,
  created_at timestamptz not null default now(),
  check (ws_id is not null or user_id is not null),
  check (
    (target_kind = 'workspace' and requested_ws_id is not null
      and requested_user_id is null and requested_balance_id is null)
    or (target_kind = 'member' and requested_ws_id is not null
      and requested_user_id is not null and requested_balance_id is null)
    or (target_kind = 'balance' and requested_balance_id is not null
      and requested_user_id is null)
  )
);
create index if not exists workspace_ai_credit_grants_ws_created
  on private.workspace_ai_credit_grants(ws_id, created_at desc);
create index if not exists workspace_ai_credit_grants_created
  on private.workspace_ai_credit_grants(created_at desc);
alter table private.workspace_ai_credit_grants enable row level security;
revoke all on private.workspace_ai_credit_grants from public, anon, authenticated, service_role;

create or replace function private.grant_workspace_ai_credits(
  p_actor_id uuid,
  p_request_id uuid,
  p_ws_id uuid,
  p_amount numeric,
  p_reason text,
  p_max_amount numeric,
  p_balance_id uuid default null,
  p_user_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_existing private.workspace_ai_credit_grants;
  v_grant private.workspace_ai_credit_grants;
  v_balance public.workspace_ai_credit_balances;
  v_tx_id uuid;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_kind text;
  v_amount numeric(14,4);
begin
  -- Defense in depth: the caller already requires a root-workspace MEMBER row.
  if p_actor_id is null or not exists (
    select 1 from public.workspace_members
    where ws_id = '00000000-0000-0000-0000-000000000000'
      and user_id = p_actor_id and type = 'MEMBER'
  ) then
    raise insufficient_privilege;
  end if;

  v_kind := case
    when p_user_id is not null then 'member'
    when p_balance_id is not null then 'balance'
    else 'workspace' end;
  if p_request_id is null
    or (v_kind = 'workspace' and p_ws_id is null)
    or (v_kind = 'member' and (p_ws_id is null or p_balance_id is not null)) then
    raise exception 'Invalid grant' using errcode = '22023';
  end if;
  -- Fail closed on a missing or non-finite cap and on non-finite amounts.
  if p_max_amount is null or p_max_amount = 'NaN'::numeric
    or p_max_amount = 'Infinity'::numeric or p_max_amount <= 0 then
    raise exception 'Grant cap missing' using errcode = '22023';
  end if;
  if p_amount is null or p_amount = 'NaN'::numeric or p_amount <= 0
    or p_amount > least(p_max_amount, 1000000) then
    raise exception 'Grant amount outside the allowed range' using errcode = '22003';
  end if;
  -- The ledger stores 4 decimal places; finer input is refused, not rounded.
  if p_amount <> round(p_amount, 4) then
    raise exception 'Grant amount has more than 4 decimal places' using errcode = '22023';
  end if;
  v_amount := p_amount;
  if length(v_reason) not between 3 and 500 then
    raise exception 'Grant reason required' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 31));
  select * into v_existing from private.workspace_ai_credit_grants where id = p_request_id;
  if found then
    if v_existing.target_kind is distinct from v_kind
      or v_existing.requested_ws_id is distinct from p_ws_id
      or v_existing.requested_user_id is distinct from p_user_id
      or v_existing.requested_balance_id is distinct from p_balance_id
      or v_existing.amount is distinct from v_amount
      or v_existing.reason is distinct from v_reason
      or v_existing.granted_by is distinct from p_actor_id then
      raise exception 'Conflicting grant replay' using errcode = '40001';
    end if;
    return to_jsonb(v_existing) || jsonb_build_object('replayed', true);
  end if;

  if p_ws_id is not null and not exists (
    select 1 from public.workspaces where id = p_ws_id and coalesce(deleted, false) = false
  ) then
    raise exception 'Workspace not found' using errcode = 'P0002';
  end if;

  if v_kind = 'member' then
    if public._resolve_workspace_tier(p_ws_id) <> 'FREE'::public.workspace_product_tier then
      raise exception 'Paid-tier members spend from the workspace balance' using errcode = '55006';
    end if;
    if not exists (
      select 1 from public.workspace_members
      where ws_id = p_ws_id and user_id = p_user_id and type = 'MEMBER'
    ) then
      raise exception 'Target is not a workspace member' using errcode = '23503';
    end if;
    select * into v_balance from public.get_or_create_credit_balance(p_ws_id, p_user_id) limit 1;
    if v_balance.user_id is distinct from p_user_id then
      raise exception 'Member balance missing' using errcode = 'P0002';
    end if;
  elsif v_kind = 'workspace' then
    if public._resolve_workspace_tier(p_ws_id) = 'FREE'::public.workspace_product_tier then
      raise exception 'Free-tier workspaces spend from member balances' using errcode = '55000';
    end if;
    select * into v_balance from public.get_or_create_credit_balance(p_ws_id, null) limit 1;
  else
    select * into v_balance from public.workspace_ai_credit_balances
      where id = p_balance_id and (p_ws_id is null or ws_id = p_ws_id);
  end if;
  if v_balance.id is null then
    raise exception 'Credit balance missing' using errcode = 'P0002';
  end if;
  -- Bonus credits belong to their period; only the current one can be spent.
  if v_balance.period_start > now() or v_balance.period_end <= now() then
    raise exception 'Credit balance is not in its current period' using errcode = 'P0002';
  end if;

  -- One UPDATE statement: concurrent grants serialize on the row lock.
  update public.workspace_ai_credit_balances
    set bonus_credits = bonus_credits + v_amount, updated_at = now()
    where id = v_balance.id;
  insert into public.ai_credit_transactions(balance_id, ws_id, user_id, transaction_type, amount, metadata)
    values (v_balance.id, v_balance.ws_id, v_balance.user_id, 'bonus', v_amount,
      jsonb_build_object('workspace_ai_credit_grant_id', p_request_id,
        'description', 'Admin credit grant'))
    returning id into v_tx_id;
  insert into private.workspace_ai_credit_grants(
      id, target_kind, requested_ws_id, requested_user_id, requested_balance_id,
      ws_id, user_id, balance_id, transaction_id, amount, reason, granted_by, period_end)
    values (p_request_id, v_kind, p_ws_id, p_user_id, p_balance_id,
      coalesce(p_ws_id, v_balance.ws_id), v_balance.user_id, v_balance.id, v_tx_id, v_amount,
      v_reason, p_actor_id, v_balance.period_end)
    returning * into v_grant;
  return to_jsonb(v_grant) || jsonb_build_object('replayed', false);
end $$;

create or replace function private.list_workspace_ai_credit_grants(p_ws_id uuid, p_limit integer default 50)
returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(g) order by g.created_at desc), '[]'::jsonb)
  from (
    select * from private.workspace_ai_credit_grants
    where p_ws_id is null or ws_id = p_ws_id
    order by created_at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
  ) g
$$;

revoke all on function private.grant_workspace_ai_credits(uuid, uuid, uuid, numeric, text, numeric, uuid, uuid),
  private.list_workspace_ai_credit_grants(uuid, integer) from public, anon, authenticated;
grant execute on function private.grant_workspace_ai_credits(uuid, uuid, uuid, numeric, text, numeric, uuid, uuid),
  private.list_workspace_ai_credit_grants(uuid, integer) to service_role;
