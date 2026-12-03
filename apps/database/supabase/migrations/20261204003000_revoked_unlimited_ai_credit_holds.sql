-- Revoked unlimited AI credit allowances stay closed: in-flight holds never
-- reopen the closed balance, and provisioning never tops up a workspace whose
-- allowance a concurrent revocation removed.
--
-- In-flight holds
-- ---------------
-- private.revoke_unlimited_ai_credit_allowance closes the workspace-scoped
-- balance of the current period at greatest(total_used - bonus_credits, 0).
-- total_used includes the included part of every hold still reserved at that
-- moment, so each of those holds later returns credit to the balance: a
-- release or an expiry returns its whole included part, a settlement returns
-- the included part it did not charge. Without a matching cut to
-- total_allocated, that return reopens spendable headroom.
--
-- The refund paths stay as they are; the closure follows the holds:
--
-- * Revocation records every hold reserved on the closed balance in
--   private.ai_credit_revoked_unlimited_holds with the included amount it
--   counts in total_used (amount - pack_amount for credit reservations,
--   included_amount for embedding reservations).
-- * When a recorded hold leaves 'reserved', an AFTER UPDATE trigger lowers
--   total_allocated by the included credit that hold returns, capped at the
--   recorded amount and floored at a zero allocation, and writes one
--   'adjustment' ledger row with the exact negative delta. The record is
--   removed whatever the outcome. A workspace that holds an active unlimited
--   allowance again is topped up by provisioning, so no cut applies to it.
--
-- The included credit a hold returns is its recorded included amount minus
-- the included part of its terminal row: zero for 'released' and 'expired';
-- for 'committed', the charged amount less the pack share still on the row
-- (greatest(amount - pack_amount, 0)), or included_amount for embedding
-- holds. A Live settlement refunds pack draws first and lowers pack_amount
-- before it commits, so the committed row's pack share is the pack credit it
-- consumed and the rest of its amount is included credit. Metered, studio and
-- fixed settlements hold no packs, so their included charge is the committed
-- amount; a fixed commit keeps the full amount and returns nothing. A charge
-- at or above the recorded included amount returns nothing.
--
-- The cut runs on the hold row, not on the balance row, because settlement
-- returns the full hold to total_used before it charges actual usage in the
-- same transaction; cutting total_allocated at that point would refuse the
-- charge. Every settlement writes the hold's terminal status after its
-- charge, and every expiry sweep writes it before the balance refund, so a
-- swept hold never funds a new reservation in the same call.
--
-- Bonus credits added after revocation stay spendable, holds taken after
-- revocation are never recorded, and revocations committed before this
-- migration have no hold records. When bonus credits covered all usage at
-- revocation the closed allocation is zero, so the returned credit is bonus
-- credit and stays spendable.
--
-- The remaining_credits value that release_fixed_ai_credit_reservation,
-- settle_metered_ai_credit_reservation, release_metered_embedding_credits and
-- the studio settlement return is computed before the cut, so on the call
-- that resolves a recorded hold it overstates the balance by that cut. It is
-- informational (packages/ai credit reservation helpers and the Teach object
-- route pass it through); admission always re-reads the balance.
--
-- Provisioning and revocation
-- ---------------------------
-- private.provision_unlimited_ai_credit_balance takes a FOR SHARE lock on the
-- active allowance row before it inserts or tops up the balance. Revocation
-- updates that row first, then locks the balance, so both take the allowance
-- row before the balance row. A provisioner that holds the share lock delays
-- revocation until it commits, and revocation then closes the topped-up
-- balance; a provisioner that waits on a revocation re-reads the row, finds it
-- revoked and returns the workspace balance through the normal track.

set lock_timeout = '5s';
set statement_timeout = '30s';

create table if not exists private.ai_credit_revoked_unlimited_holds (
  hold_table text not null
    check (hold_table in ('ai_credit_reservations', 'ai_embedding_credit_reservations')),
  reservation_id uuid not null,
  balance_id uuid not null
    references public.workspace_ai_credit_balances (id) on delete cascade,
  ws_id uuid not null,
  included_amount numeric(14, 4) not null check (included_amount > 0),
  revoked_at timestamptz not null default now(),
  primary key (hold_table, reservation_id)
);
-- Serves the cascade from workspace_ai_credit_balances.
create index if not exists ai_credit_revoked_unlimited_holds_balance_idx
  on private.ai_credit_revoked_unlimited_holds (balance_id);
comment on table private.ai_credit_revoked_unlimited_holds is
  'Holds in flight when an unlimited AI credit allowance was revoked; their returned included credit is removed from total_allocated.';
alter table private.ai_credit_revoked_unlimited_holds enable row level security;
revoke all on table private.ai_credit_revoked_unlimited_holds
  from public, anon, authenticated, service_role;

create or replace function private.close_revoked_unlimited_ai_credit_hold()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_hold private.ai_credit_revoked_unlimited_holds;
  -- A text variable has the column's collation, so both primary key columns
  -- are index conditions; tg_table_name itself is a "C"-collated name.
  v_hold_table text := tg_table_name;
  v_new jsonb;
  v_returned numeric;
  v_cut numeric;
  v_balance public.workspace_ai_credit_balances;
begin
  delete from private.ai_credit_revoked_unlimited_holds
   where hold_table = v_hold_table and reservation_id = new.id
  returning * into v_hold;
  if v_hold.reservation_id is null then
    return null;
  end if;

  if new.status = 'committed' then
    v_new := to_jsonb(new);
    if v_hold_table = 'ai_credit_reservations' then
      v_returned := v_hold.included_amount
        - greatest((v_new->>'amount')::numeric
          - coalesce((v_new->>'pack_amount')::numeric, 0), 0);
    else
      v_returned := v_hold.included_amount
        - coalesce((v_new->>'included_amount')::numeric, 0);
    end if;
  else
    v_returned := v_hold.included_amount;
  end if;
  v_returned := least(greatest(coalesce(v_returned, 0), 0), v_hold.included_amount);

  if v_returned = 0 or private.ai_credit_workspace_unlimited(v_hold.ws_id) then
    return null;
  end if;

  select * into v_balance
    from public.workspace_ai_credit_balances
   where id = v_hold.balance_id
   for update;
  v_cut := least(v_returned, greatest(v_balance.total_allocated, 0));
  if v_balance.id is null or v_cut <= 0 then
    return null;
  end if;

  update public.workspace_ai_credit_balances
     set total_allocated = total_allocated - v_cut, updated_at = now()
   where id = v_balance.id;
  insert into public.ai_credit_transactions
    (ws_id, user_id, balance_id, transaction_type, amount, feature, metadata)
  values
    (v_hold.ws_id, null, v_balance.id, 'adjustment', -v_cut, null,
     jsonb_build_object('scope', 'workspace', 'allowance', 'unlimited',
       'reason', 'unlimited_revoked_hold_returned',
       'reservation_id', v_hold.reservation_id,
       'hold_status', new.status,
       'period_start', v_balance.period_start::text));
  return null;
end;
$$;
comment on function private.close_revoked_unlimited_ai_credit_hold() is
  'Removes the included credit a hold recorded at unlimited revocation returns, so the closed balance stays closed.';
revoke all on function private.close_revoked_unlimited_ai_credit_hold()
  from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (trigger)

drop trigger if exists close_revoked_unlimited_ai_credit_hold
  on private.ai_credit_reservations;
create trigger close_revoked_unlimited_ai_credit_hold
  after update of status on private.ai_credit_reservations
  for each row
  when (old.status = 'reserved' and new.status <> 'reserved')
  execute function private.close_revoked_unlimited_ai_credit_hold();

drop trigger if exists close_revoked_unlimited_ai_credit_hold
  on private.ai_embedding_credit_reservations;
create trigger close_revoked_unlimited_ai_credit_hold
  after update of status on private.ai_embedding_credit_reservations
  for each row
  when (old.status = 'reserved' and new.status <> 'reserved')
  execute function private.close_revoked_unlimited_ai_credit_hold();

-- Revokes an allowance and closes the headroom it left in the current period:
-- the workspace-scoped balance keeps its metered usage and bonus credits, but
-- no remaining allocation, until the next period starts on the normal track.
-- Holds still reserved on that balance are recorded so the credit they return
-- is removed from total_allocated as they resolve. The allowance row is
-- locked by the update before the balance row is locked.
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

  -- The balance row lock orders this snapshot after every hold that already
  -- counted in total_used and before any hold taken afterwards.
  insert into private.ai_credit_revoked_unlimited_holds
    (hold_table, reservation_id, balance_id, ws_id, included_amount)
  select 'ai_credit_reservations', r.id, r.balance_id, p_ws_id,
         r.amount - r.pack_amount
    from private.ai_credit_reservations r
   where r.balance_id = v_balance.id
     and r.status = 'reserved'
     and r.amount - r.pack_amount > 0
  union all
  select 'ai_embedding_credit_reservations', e.id, e.balance_id, p_ws_id,
         e.included_amount
    from private.ai_embedding_credit_reservations e
   where e.balance_id = v_balance.id
     and e.status = 'reserved'
     and e.included_amount > 0
  on conflict (hold_table, reservation_id) do update
     set balance_id = excluded.balance_id,
         ws_id = excluded.ws_id,
         included_amount = excluded.included_amount,
         revoked_at = excluded.revoked_at;
end;
$$;
revoke all on function private.revoke_unlimited_ai_credit_allowance(uuid, uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (internal)

-- Returns the workspace-scoped balance of the current period, created or
-- topped up so that at least half the headroom remains. Top-ups move
-- total_allocated only; total_used keeps the metered usage. The ledger gets
-- one allocation row when the balance is created and one adjustment row per
-- top-up, carrying the exact delta. The active allowance row is share-locked
-- before the balance is touched; when a concurrent revocation removed it, the
-- workspace balance comes from the normal track with no headroom.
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

  perform 1
    from private.ai_credit_workspace_allowances allowance
   where allowance.ws_id = p_ws_id
     and allowance.unlimited
     and allowance.revoked_at is null
   for share;
  if not found then
    return query select * from public.get_or_create_credit_balance(p_ws_id, null::uuid);
    return;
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
revoke all on function private.provision_unlimited_ai_credit_balance(uuid)
  from public, anon, authenticated;
grant execute on function private.provision_unlimited_ai_credit_balance(uuid)
  to service_role;

reset lock_timeout;
reset statement_timeout;
