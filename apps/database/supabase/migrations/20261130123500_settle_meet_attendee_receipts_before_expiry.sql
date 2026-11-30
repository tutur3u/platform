-- Meter a staged room answer even when its request ends before settlement.
-- The receipt contains usage only, keyed to the run that owns the hold.
create index ai_studio_runs_active_meet_attendee_reservation_idx
  on private.ai_studio_runs (reservation_id)
  where feature = 'chat'
    and api_key_id is null
    and request_id like 'meet-attendee:%'
    and status in ('reserved', 'running');

create function private.settle_meet_attendee_receipt(p_run_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_receipt jsonb;
  v_settled boolean;
begin
  select run.metadata -> 'meet_room_settlement' into v_receipt
  from private.ai_studio_runs as run
  where run.id = p_run_id
    and run.feature = 'chat'
    and run.api_key_id is null
    and run.request_id like 'meet-attendee:%'
    and run.status in ('reserved', 'running');

  if v_receipt is null
    or (v_receipt ->> 'runId') is distinct from p_run_id::text
    or coalesce(v_receipt ->> 'status', '') not in ('succeeded', 'failed')
    or jsonb_typeof(v_receipt -> 'actualCredits') is distinct from 'number'
  then
    return false;
  end if;

  select settlement.success into v_settled
  from private.settle_ai_studio_run(
    p_run_id => p_run_id,
    p_status => v_receipt ->> 'status',
    p_actual_credits => (v_receipt ->> 'actualCredits')::numeric,
    p_provider_cost_usd => (v_receipt ->> 'providerCostUsd')::numeric,
    p_input_tokens => (v_receipt ->> 'inputTokens')::integer,
    p_output_tokens => (v_receipt ->> 'outputTokens')::integer,
    p_latency_ms => (v_receipt ->> 'latencyMs')::integer,
    p_error_class => case
      when v_receipt ->> 'status' = 'failed' then 'provider_failed'
    end,
    p_metadata => jsonb_strip_nulls(
      jsonb_build_object('usage_source', v_receipt -> 'usageSource')
    )
  ) as settlement;
  return coalesce(v_settled, false);
exception
  when invalid_text_representation or numeric_value_out_of_range then
    return false;
end;
$$;

revoke all on function private.settle_meet_attendee_receipt(uuid)
  from public, anon, authenticated;
grant execute on function private.settle_meet_attendee_receipt(uuid)
  to service_role;

-- Stage and settle in one transaction when possible. The expiry sweep also
-- handles receipts staged before this trigger and retries the same run ID.
-- tuturuuu: no-grant (trigger)
create function private.settle_staged_meet_attendee_receipt()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  perform private.settle_meet_attendee_receipt(new.id);
  return null;
end;
$$;

revoke all on function private.settle_staged_meet_attendee_receipt()
  from public, anon, authenticated, service_role;

create trigger settle_staged_meet_attendee_receipt
after update of metadata on private.ai_studio_runs
for each row
when (
  new.feature = 'chat'
  and new.api_key_id is null
  and new.request_id like 'meet-attendee:%'
  and new.status in ('reserved', 'running')
  and new.metadata ? 'meet_room_settlement'
  and (old.metadata -> 'meet_room_settlement')
    is distinct from (new.metadata -> 'meet_room_settlement')
)
execute function private.settle_staged_meet_attendee_receipt();

-- Expired reservations return their pack draws before the included balance.
-- tuturuuu: no-grant (internal)
create or replace function public._release_expired_ai_credit_reservations(
  p_balance_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_reservation record;
  v_run record;
  v_attendee_run_id uuid;
  v_released_amount numeric := 0;
begin
  perform 1
  from public.workspace_ai_credit_balances as balance
  where balance.id = p_balance_id
  for update;

  -- Packs drawn by any reservation this sweep may expire, in one sorted batch.
  perform 1
  from public.workspace_credit_pack_purchases as purchase
  where purchase.id in (
    select draw.pack_purchase_id
    from private.ai_credit_reservation_pack_draws as draw
    join private.ai_credit_reservations as reservation
      on reservation.id = draw.reservation_id
    where reservation.balance_id = p_balance_id
      and reservation.status = 'reserved'
      and reservation.expires_at <= now()
  )
  order by purchase.id
  for update;

  perform private.expire_ai_live_sessions(p_balance_id);

  -- A reservation another transaction holds is left for the next sweep
  -- instead of waited on.
  for v_reservation in
    select reservation.id, reservation.amount
    from private.ai_credit_reservations as reservation
    where reservation.balance_id = p_balance_id
      and reservation.status = 'reserved'
      and reservation.expires_at <= now()
    order by reservation.id
    for update skip locked
  loop
    select run.id into v_attendee_run_id
    from private.ai_studio_runs as run
    where run.reservation_id = v_reservation.id
      and run.feature = 'chat'
      and run.api_key_id is null
      and run.request_id like 'meet-attendee:%'
      and run.status in ('reserved', 'running');

    if found then
      -- Staging locks the run before settlement. Defer the refund if
      -- staging or reconciliation already holds that run.
      perform 1 from private.ai_studio_runs as run
      where run.id = v_attendee_run_id
      for update skip locked;
      continue when not found;
      continue when private.settle_meet_attendee_receipt(v_attendee_run_id);
    end if;

    v_released_amount := v_released_amount + v_reservation.amount
      - private.refund_ai_credit_reservation_packs(
          v_reservation.id, v_reservation.amount
        );

    update private.ai_credit_reservations
    set status = 'expired', released_at = now(), updated_at = now(),
        metadata = coalesce(metadata, '{}'::jsonb)
          || jsonb_build_object('expired_at', now())
    where id = v_reservation.id;
  end loop;

  if v_released_amount > 0 then
    update public.workspace_ai_credit_balances
    set total_used = greatest(total_used - v_released_amount, 0),
        updated_at = now()
    where id = p_balance_id;
  end if;

  -- Studio settlement locks run, reservation, balance, then API key; this
  -- sweep already holds the balance, so it never waits on a run or key and
  -- leaves held ones for a later sweep.
  for v_run in
    select run.id, run.api_key_id, run.reserved_credits
    from private.ai_studio_runs as run
    join private.ai_credit_reservations as reservation
      on reservation.id = run.reservation_id
    where reservation.balance_id = p_balance_id
      and reservation.status = 'expired'
      and run.status in ('reserved', 'running')
    order by run.id
    for update of run skip locked
  loop
    if v_run.api_key_id is not null then
      perform 1 from private.ai_studio_api_keys as api_key
      where api_key.id = v_run.api_key_id
      for update skip locked;
      continue when not found;
    end if;

    update private.ai_studio_runs
    set status = 'aborted', error_class = 'reservation_expired',
        error_message = 'The credit reservation expired before settlement.',
        completed_at = now()
    where id = v_run.id;

    if v_run.api_key_id is not null then
      update private.ai_studio_api_keys
      set credits_reserved = greatest(credits_reserved - v_run.reserved_credits, 0),
          updated_at = now()
      where id = v_run.api_key_id;
    end if;
  end loop;
end;
$$;

revoke all on function public._release_expired_ai_credit_reservations(uuid)
  from public, anon, authenticated;
grant execute on function public._release_expired_ai_credit_reservations(uuid)
  to service_role;
