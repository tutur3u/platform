-- Private chat uses the same run-ID receipt and expiry decision as attendee chat.
create index ai_studio_runs_active_meet_private_reservation_idx
  on private.ai_studio_runs (reservation_id)
  where feature = 'chat'
    and api_key_id is null
    and request_id like 'meet-private:%'
    and status in ('reserved', 'running');

create or replace function private.settle_meet_attendee_receipt(
  p_run_id uuid,
  p_recover_dispatched boolean
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_run record;
  v_receipt jsonb;
  v_usage jsonb;
  v_input integer;
  v_output integer;
  v_search integer;
  v_cost numeric;
  v_credits numeric;
  v_settled boolean;
begin
  select run.ws_id, run.model_id, run.reserved_credits, run.metadata
    into v_run
  from private.ai_studio_runs as run
  where run.id = p_run_id
    and run.feature = 'chat'
    and run.api_key_id is null
    and (run.request_id like 'meet-attendee:%' or run.request_id like 'meet-private:%')
    and run.status in ('reserved', 'running');
  if not found then
    return false;
  end if;

  v_receipt := v_run.metadata -> 'meet_room_settlement';
  if (v_receipt ->> 'runId') is distinct from p_run_id::text
    or coalesce(v_receipt ->> 'status', '') not in ('succeeded', 'failed')
    or jsonb_typeof(v_receipt -> 'actualCredits') is distinct from 'number'
  then
    if not p_recover_dispatched
      or (v_run.metadata -> 'provider_dispatched') is distinct from 'true'::jsonb
    then
      return false;
    end if;

    -- A known completed prefix can be priced. An open or unpriced step
    -- conservatively consumes the hold, including any earlier steps.
    v_usage := v_run.metadata -> 'meet_room_observed_usage';
    if v_run.metadata -> 'meet_room_step_pending' = 'false'::jsonb
      and jsonb_typeof(v_usage -> 'inputTokens') = 'number'
      and jsonb_typeof(v_usage -> 'outputTokens') = 'number'
      and jsonb_typeof(v_usage -> 'searchCount') = 'number'
    then
      begin
        v_input := (v_usage ->> 'inputTokens')::integer;
        v_output := (v_usage ->> 'outputTokens')::integer;
        v_search := (v_usage ->> 'searchCount')::integer;
        select cost.provider_cost_usd, cost.billed_credits
          into v_cost, v_credits
        from private.calculate_ai_studio_usage_cost(
          p_ws_id => v_run.ws_id,
          p_model_id => v_run.model_id,
          p_input_tokens => v_input,
          p_output_tokens => v_output,
          p_search_count => v_search
        ) as cost;
      exception
        when invalid_parameter_value or invalid_text_representation
          or numeric_value_out_of_range then
          v_credits := null;
      end;
    end if;

    v_receipt := jsonb_strip_nulls(jsonb_build_object(
      'runId', p_run_id,
      'status', 'failed',
      'actualCredits', least(coalesce(v_credits, v_run.reserved_credits), v_run.reserved_credits),
      'providerCostUsd', case when v_credits is not null then v_cost end,
      'inputTokens', case when v_credits is not null then v_input end,
      'outputTokens', case when v_credits is not null then v_output end,
      'usageSource', case when v_credits is not null
        then 'observed_partial' else 'unpriced_partial' end
    ));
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
    p_metadata => jsonb_strip_nulls(jsonb_build_object(
      'meet_room_settlement', v_receipt,
      'usage_source', v_receipt -> 'usageSource'
    ))
  ) as settlement;
  return coalesce(v_settled, false);
exception
  when invalid_text_representation or numeric_value_out_of_range
    or check_violation then
    return false;
end;
$$;

revoke all on function private.settle_meet_attendee_receipt(uuid, boolean)
  from public, anon, authenticated;
grant execute on function private.settle_meet_attendee_receipt(uuid, boolean)
  to service_role;

-- Stage and settle in one transaction when possible. The expiry sweep also
-- handles receipts staged before this trigger and retries the same run ID.
-- tuturuuu: no-grant (trigger)
create or replace function private.settle_staged_meet_attendee_receipt()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform private.settle_meet_attendee_receipt(new.id, false);
  return null;
end;
$$;

revoke all on function private.settle_staged_meet_attendee_receipt()
  from public, anon, authenticated, service_role;

drop trigger settle_staged_meet_attendee_receipt on private.ai_studio_runs;

create trigger settle_staged_meet_attendee_receipt
after update of metadata on private.ai_studio_runs
for each row
when (
  new.feature = 'chat'
  and new.api_key_id is null
  and (new.request_id like 'meet-attendee:%' or new.request_id like 'meet-private:%')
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
  v_provider_dispatched boolean;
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
      and (run.request_id like 'meet-attendee:%' or run.request_id like 'meet-private:%')
      and run.status in ('reserved', 'running');

    if found then
      -- Staging locks the run before settlement. Defer the refund if
      -- staging or reconciliation already holds that run.
      select (run.metadata -> 'provider_dispatched') = 'true'::jsonb
        into v_provider_dispatched
      from private.ai_studio_runs as run
      where run.id = v_attendee_run_id
      for update skip locked;
      continue when not found;
      continue when private.settle_meet_attendee_receipt(v_attendee_run_id, true);

      if v_provider_dispatched is true then
        -- Receipt conversion and settlement rejection cannot make a
        -- dispatched hold refundable. Leave it for the next sweep if
        -- even the full-hold settlement cannot complete.
        perform private.settle_ai_studio_run(
          p_run_id => v_attendee_run_id,
          p_status => 'failed',
          p_actual_credits => v_reservation.amount,
          p_error_class => 'provider_failed',
          p_metadata => jsonb_build_object(
            'usage_source', 'unpriced_partial',
            'meet_room_settlement', jsonb_build_object(
              'runId', v_attendee_run_id,
              'status', 'failed',
              'actualCredits', v_reservation.amount,
              'usageSource', 'unpriced_partial'
            )
          )
        );
        continue;
      end if;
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

-- Publish the private version with the sweep that can reconcile private holds.
create function private.meet_private_settlement_capability()
returns text
language sql
immutable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select 'private-settlement-v1'::text;
$$;

revoke all on function private.meet_private_settlement_capability()
  from public, anon, authenticated;
grant execute on function private.meet_private_settlement_capability()
  to service_role;
