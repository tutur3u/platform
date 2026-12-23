-- Finance instruments, 3 of 5: a purchase of several lines and a coupon payment
-- for several lots are each saved in one call, all of it or nothing, through the
-- functions that save one lot and one coupon. The overview adds to the portfolio
-- which purchase a lot belongs to and which transactions pay for it.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Stop before changing anything when parts 1 and 2 are missing, or when a
-- function used here is not the version this was written for.
-- tuturuuu: reviewed(dynamic-sql-review): read-only catalog check that raises or does nothing; static SQL, no EXECUTE, no GRANT or REVOKE.
do $base$
declare
  v_changed text;
begin
  select string_agg(e.name, ', ' order by e.name) into v_changed
  from (values
    ('create_finance_instrument_lot', '41c132135ea598d41b2072f3d658c0d8'),
    ('record_finance_instrument_coupon', 'e2e5ef9aa2c523ef512af8a05828e8c8'),
    ('finance_instrument_settle_link', 'ae1b0ffb854fe92f19e769d220cda21e'),
    ('read_finance_instruments_portfolio', '7095657c6404293ea29d43d5d58606a4')
  ) as e (name, body_md5)
  where (
    select count(*) = 1 and bool_and(md5(p.prosrc) = e.body_md5)
    from pg_proc p
    where p.pronamespace = to_regnamespace('private') and p.proname = e.name
  ) is not true;

  if v_changed is not null then
    raise exception using
      errcode = '55000',
      message = 'Finance instrument functions differ from the expected version, so nothing was changed: ' || v_changed;
  end if;
end;
$base$;

-- Saves the lines bought together. One tier is given for all of them: the bank
-- decides it for the purchase, so it is asked once. Each line is a lot of its own
-- because its certificates have their own price.
-- p_lines: [{"id", "quantity", "price_paid"?, "line_label"?, "series_id"?, "underlying_series"?}]
create function private.create_finance_instrument_purchase(
  p_ws_id uuid,
  p_actor_id uuid,
  p_id uuid,
  p_product_id uuid,
  p_purchase_date date,
  p_lines jsonb,
  p_tier_index integer default null,
  p_rate_table_id uuid default null,
  p_series_id uuid default null,
  p_underlying_series text default null,
  p_coupon_anchor_date date default null,
  p_seller_name text default null,
  p_bank_reference text default null,
  p_is_confidential boolean default false,
  p_funding_wallet_id uuid default null,
  p_link_from_transaction_id uuid default null,
  p_link_to_transaction_id uuid default null,
  p_confirmed_rest bigint default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_line record;
  v_row jsonb;
  v_lots jsonb := '[]'::jsonb;
  v_count integer;
  v_replays integer := 0;
  v_known integer;
  v_known_label text;
  v_rate_table_id uuid;
  v_constraint text;
  v_rest jsonb;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if p_id is null then
    raise exception using errcode = '22023', message = 'Client-generated id is required';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'Purchase must have 1 to 200 lines';
  end if;
  v_count := jsonb_array_length(p_lines);

  if p_funding_wallet_id is not null
     and (p_link_from_transaction_id is not null or p_link_to_transaction_id is not null) then
    raise exception using
      errcode = '22023',
      message = 'Linked transaction and funding wallet cannot be combined; the wallet would record a second payment';
  end if;

  if p_confirmed_rest is not null
     and p_link_from_transaction_id is null and p_link_to_transaction_id is null then
    raise exception using errcode = '22023', message = 'Linked transaction is needed to confirm its rest';
  end if;

  -- Two requests for the same purchase take turns, so the second one sees the
  -- lines of the first.
  perform pg_advisory_xact_lock(hashtext('finance_instrument_purchase_create'), hashtext(p_id::text));

  select count(*) into v_known
  from private.finance_instrument_lots
  where ws_id = p_ws_id and purchase_id = p_id and parent_lot_id is null;

  -- The rest is settled once, after the last line.
  perform set_config('tuturuuu.instrument_settles_rest', '1', true);

  for v_line in
    select l.ordinality as position, x.id, x.quantity, x.price_paid,
           nullif(btrim(x.line_label), '') as line_label,
           coalesce(x.series_id, p_series_id) as series_id,
           coalesce(nullif(btrim(x.underlying_series), ''), p_underlying_series) as underlying_series
    from jsonb_array_elements(p_lines) with ordinality as l (line, ordinality)
    cross join lateral jsonb_to_record(l.line) as x (
      id uuid, quantity integer, price_paid bigint, line_label text, series_id uuid, underlying_series text
    )
    order by l.ordinality
  loop
    v_row := private.create_finance_instrument_lot(
      p_ws_id => p_ws_id,
      p_actor_id => p_actor_id,
      p_id => v_line.id,
      p_product_id => p_product_id,
      p_quantity => v_line.quantity,
      p_purchase_date => p_purchase_date,
      p_rate_table_id => p_rate_table_id,
      p_series_id => v_line.series_id,
      p_underlying_series => v_line.underlying_series,
      p_coupon_anchor_date => p_coupon_anchor_date,
      p_seller_name => p_seller_name,
      p_bank_reference => p_bank_reference,
      p_is_confidential => coalesce(p_is_confidential, false),
      p_funding_wallet_id => p_funding_wallet_id,
      p_link_from_transaction_id => p_link_from_transaction_id,
      p_link_to_transaction_id => p_link_to_transaction_id,
      p_price_paid => v_line.price_paid,
      p_tier_index => p_tier_index
    );

    if (v_row->>'idempotent_replay')::boolean then
      select line_label into v_known_label
      from private.finance_instrument_lots
      where ws_id = p_ws_id and id = v_line.id and purchase_id = p_id;
      if not found or v_known_label is distinct from v_line.line_label then
        raise exception using errcode = 'P0409', message = 'Idempotency key conflict';
      end if;
      v_replays := v_replays + 1;
    else
      begin
        update private.finance_instrument_lots
           set purchase_id = p_id, line_label = v_line.line_label
         where ws_id = p_ws_id and id = v_line.id
         returning rate_table_id into v_rate_table_id;
      exception when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint <> 'finance_instrument_lots_line_key' then
          raise;
        end if;
        raise exception using
          errcode = '23505',
          message = format('Purchase line %s is already entered with this bank reference', v_line.line_label);
      end;
    end if;

    v_lots := v_lots || jsonb_build_array(
      v_row - 'idempotent_replay' || jsonb_build_object(
        'purchase_id', p_id,
        'line_label', case when (v_row->>'is_redacted')::boolean then null else v_line.line_label end
      )
    );
  end loop;

  perform set_config('tuturuuu.instrument_settles_rest', '', true);

  -- A purchase is entered whole. A request that names other lines than the first
  -- one is not a retry.
  if v_replays > 0 or v_known > 0 then
    if v_replays <> v_count or v_known <> v_count then
      raise exception using errcode = 'P0409', message = 'Idempotency key conflict';
    end if;
    return jsonb_build_object('id', p_id, 'lots', v_lots, 'idempotent_replay', true);
  end if;

  if p_tier_index is null and (
    select count(*) from private.finance_rate_table_tiers
    where ws_id = p_ws_id and table_id = v_rate_table_id
  ) > 1 then
    raise exception using errcode = '22023', message = 'Rate table has several tiers; choose the one the bank applies';
  end if;

  if p_link_from_transaction_id is not null then
    v_rest := private.finance_instrument_settle_link(
      p_ws_id, p_actor_id, p_link_from_transaction_id, p_confirmed_rest
    )->'rest';
  end if;
  if p_link_to_transaction_id is not null then
    v_rest := private.finance_instrument_settle_link(
      p_ws_id, p_actor_id, p_link_to_transaction_id, p_confirmed_rest
    )->'rest';
  end if;

  return jsonb_build_object('id', p_id, 'lots', v_lots, 'rest', v_rest, 'idempotent_replay', false);
end;
$$;

revoke all on function private.create_finance_instrument_purchase(
  uuid, uuid, uuid, uuid, date, jsonb, integer, uuid, uuid, text, date, text, text, boolean,
  uuid, uuid, uuid, bigint
) from public, anon, authenticated;
grant execute on function private.create_finance_instrument_purchase(
  uuid, uuid, uuid, uuid, date, jsonb, integer, uuid, uuid, text, date, text, text, boolean,
  uuid, uuid, uuid, bigint
) to service_role;

-- Saves what the bank paid on one day for several lots, each with its own total.
-- p_lines: [{"id", "lot_id", "amount_total"}]
create function private.record_finance_instrument_coupon_payment(
  p_ws_id uuid,
  p_actor_id uuid,
  p_pay_date date,
  p_lines jsonb,
  p_receiving_wallet_id uuid default null,
  p_link_transaction_id uuid default null,
  p_confirmed_rest bigint default null,
  p_source text default 'manual',
  p_receipt_description text default null,
  p_receipt_sequence smallint default 1
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_line record;
  v_row jsonb;
  v_coupons jsonb := '[]'::jsonb;
  v_count integer;
  v_replays integer := 0;
  v_rest jsonb;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'Coupon payment must have 1 to 200 lots';
  end if;
  v_count := jsonb_array_length(p_lines);

  if p_receiving_wallet_id is not null and p_link_transaction_id is not null then
    raise exception using
      errcode = '22023',
      message = 'Linked transaction and receiving wallet cannot be combined; the transaction names the wallet';
  end if;
  if p_confirmed_rest is not null and p_link_transaction_id is null then
    raise exception using errcode = '22023', message = 'Linked transaction is needed to confirm its rest';
  end if;

  perform set_config('tuturuuu.instrument_settles_rest', '1', true);

  -- In the order of the lots, so two payments never wait for each other.
  for v_line in
    select x.id, x.lot_id, x.amount_total
    from jsonb_to_recordset(p_lines) as x (id uuid, lot_id uuid, amount_total bigint)
    order by x.lot_id, x.id
  loop
    v_row := private.record_finance_instrument_coupon(
      p_ws_id => p_ws_id,
      p_actor_id => p_actor_id,
      p_id => v_line.id,
      p_lot_id => v_line.lot_id,
      p_pay_date => p_pay_date,
      p_amount_per_certificate => null,
      p_receiving_wallet_id => p_receiving_wallet_id,
      p_source => p_source,
      p_receipt_description => p_receipt_description,
      p_link_transaction_id => p_link_transaction_id,
      p_receipt_sequence => p_receipt_sequence,
      p_amount_total => v_line.amount_total
    );
    if (v_row->>'idempotent_replay')::boolean then
      v_replays := v_replays + 1;
    end if;
    v_coupons := v_coupons || jsonb_build_array(v_row - 'idempotent_replay');
  end loop;

  perform set_config('tuturuuu.instrument_settles_rest', '', true);

  if v_replays > 0 then
    if v_replays <> v_count then
      raise exception using errcode = 'P0409', message = 'Idempotency key conflict';
    end if;
    return jsonb_build_object('coupons', v_coupons, 'idempotent_replay', true);
  end if;

  if p_link_transaction_id is not null then
    v_rest := private.finance_instrument_settle_link(
      p_ws_id, p_actor_id, p_link_transaction_id, p_confirmed_rest
    )->'rest';
  end if;

  return jsonb_build_object('coupons', v_coupons, 'rest', v_rest, 'idempotent_replay', false);
end;
$$;

revoke all on function private.record_finance_instrument_coupon_payment(
  uuid, uuid, date, jsonb, uuid, uuid, bigint, text, text, smallint
) from public, anon, authenticated;
grant execute on function private.record_finance_instrument_coupon_payment(
  uuid, uuid, date, jsonb, uuid, uuid, bigint, text, text, smallint
) to service_role;

-- One link as a reader may see it. A transaction in a wallet, or from a time, the
-- reader has no access to is only said to exist.
create function private.finance_instrument_link_view(
  p_ws_id uuid,
  p_actor_id uuid,
  p_link_id uuid,
  p_redacted boolean
) returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object('role', fit.role, 'ownership', fit.ownership, 'is_hidden', not v.visible)
    || case when not v.visible then '{}'::jsonb else jsonb_build_object(
      'transaction_id', wt.id,
      'wallet_id', wt.wallet_id,
      'taken_at', wt.taken_at,
      'amount', abs(wt.amount),
      'explained_amount', fit.explained_amount,
      'shared_with', o.links - 1,
      'rest', abs(wt.amount) - o.explained,
      -- Only a confirmation of exactly this rest counts.
      'rest_confirmed_at', r.confirmed_at,
      'rest_confirmed_by', r.confirmed_by,
      'rest_confirmed_by_name', u.display_name
    ) end
  from private.finance_instrument_transactions fit
  join public.wallet_transactions wt on wt.id = fit.transaction_id
  cross join lateral (
    select sum(other.explained_amount) as explained, count(*) as links
    from private.finance_instrument_transactions other
    where other.transaction_id = fit.transaction_id
  ) o
  cross join lateral (
    select not p_redacted and coalesce(
      wt.taken_at >= private.finance_instrument_actor_wallet_window(p_ws_id, p_actor_id, wt.wallet_id),
      false
    ) as visible
  ) v
  left join private.finance_instrument_link_rests r
    on r.transaction_id = fit.transaction_id and r.amount = abs(wt.amount) - o.explained
  left join public.users u on u.id = r.confirmed_by
  where fit.ws_id = p_ws_id and fit.id = p_link_id;
$$;

revoke all on function private.finance_instrument_link_view(uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_link_view(uuid, uuid, uuid, boolean)
  to service_role;

-- The portfolio, with the same rights and the same hidden amounts, plus the
-- purchase, the line and the links of each lot, and the link of each coupon.
create function private.read_finance_instruments_overview(
  p_ws_id uuid,
  p_actor_id uuid,
  p_status text default null
) returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_data jsonb := private.read_finance_instruments_portfolio(p_ws_id, p_actor_id, p_status);
  v_lots jsonb;
begin
  select coalesce(jsonb_agg(
    e.lot || jsonb_build_object(
      'purchase_id', l.purchase_id,
      'line_label', case when s.redacted then null else l.line_label end,
      -- Lines left out of this answer, so nobody adds up a part as the whole.
      'purchase_has_hidden_lines', l.purchase_id is not null and exists (
        select 1 from private.finance_instrument_lots o
        where o.ws_id = p_ws_id
          and o.purchase_id = l.purchase_id
          and o.status <> 'void'
          and (p_status is null or o.status = p_status)
          and not private.finance_instrument_lot_chain_accessible(p_ws_id, p_actor_id, o.id)
      ),
      -- A purchase is linked to the lot it was entered with, not to what a sale left.
      'links', coalesce((
        with recursive up as (
          select l.id, l.parent_lot_id
          union all
          select parent.id, parent.parent_lot_id
          from private.finance_instrument_lots parent
          join up on up.parent_lot_id = parent.id
          where parent.ws_id = p_ws_id
        )
        select jsonb_agg(
          private.finance_instrument_link_view(p_ws_id, p_actor_id, fit.id, s.redacted) order by fit.role desc
        )
        from up
        join private.finance_instrument_transactions fit on fit.ws_id = p_ws_id and fit.lot_id = up.id
        where up.parent_lot_id is null
      ), '[]'::jsonb),
      'coupons', coalesce((
        select jsonb_agg(c.coupon || jsonb_build_object(
          'link', (
            select private.finance_instrument_link_view(p_ws_id, p_actor_id, fit.id, s.redacted)
            from private.finance_instrument_transactions fit
            where fit.ws_id = p_ws_id and fit.coupon_id = (c.coupon->>'id')::uuid
          )
        ) order by c.position)
        from jsonb_array_elements(e.lot->'coupons') with ordinality as c (coupon, position)
      ), '[]'::jsonb)
    )
    order by e.position
  ), '[]'::jsonb)
    into v_lots
  from jsonb_array_elements(v_data->'lots') with ordinality as e (lot, position)
  join private.finance_instrument_lots l on l.ws_id = p_ws_id and l.id = (e.lot->>'id')::uuid
  cross join lateral (select coalesce((e.lot->>'is_redacted')::boolean, true) as redacted) s;

  return v_data || jsonb_build_object('lots', v_lots);
end;
$$;

revoke all on function private.read_finance_instruments_overview(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function private.read_finance_instruments_overview(uuid, uuid, text)
  to service_role;

commit;
