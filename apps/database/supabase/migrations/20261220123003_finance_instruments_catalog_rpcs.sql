-- GH-1681: Finance instruments access helpers and product, series, rate-table, and lot creation RPCs.
-- All functions are SECURITY INVOKER (called by service_role) with pinned search_path.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Verify workspace membership (personal workspace is owner-only forever)
create function private.finance_instrument_is_member(p_ws_id uuid, p_actor_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select exists (
    select 1
    from public.workspaces w
    where w.id = p_ws_id
      and (
        (w.personal and w.creator_id = p_actor_id)
        or (
          not w.personal
          and exists (
            select 1
            from public.workspace_members wm
            where wm.ws_id = p_ws_id
              and wm.user_id = p_actor_id
              and wm.type = 'MEMBER'
          )
        )
      )
  );
$$;

revoke all on function private.finance_instrument_is_member(uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_is_member(uuid, uuid)
  to service_role;

-- Per-wallet access window (§11.4): returns -infinity for manage_finance,
-- the earliest viewing_window start for whitelisted roles with view_transactions,
-- or NULL if the wallet is invisible to p_actor_id.
create function private.finance_instrument_actor_wallet_window(
  p_ws_id uuid,
  p_actor_id uuid,
  p_wallet_id uuid
) returns timestamptz
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_window_start timestamptz;
begin
  if p_ws_id is null or p_actor_id is null or p_wallet_id is null then
    return null;
  end if;

  if not private.finance_instrument_is_member(p_ws_id, p_actor_id) then
    return null;
  end if;

  if not exists (
    select 1
    from private.workspace_wallets
    where ws_id = p_ws_id
      and id = p_wallet_id
  ) then
    return null;
  end if;

  if public.has_workspace_permission(p_ws_id, p_actor_id, 'manage_finance') then
    return '-infinity'::timestamptz;
  end if;

  if not public.has_workspace_permission(p_ws_id, p_actor_id, 'view_transactions') then
    return null;
  end if;

  select min(
    now() - (
      public.get_wallet_viewing_window_days(wrww.viewing_window, wrww.custom_days)::text
      || ' days'
    )::interval
  )
    into v_window_start
  from public.workspace_roles wr
  join public.workspace_role_members wrm on wrm.role_id = wr.id
  join public.workspace_role_wallet_whitelist wrww on wrww.role_id = wr.id
  where wr.ws_id = p_ws_id
    and wrm.user_id = p_actor_id
    and wrww.wallet_id = p_wallet_id;

  return v_window_start;
end;
$$;

revoke all on function private.finance_instrument_actor_wallet_window(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_actor_wallet_window(uuid, uuid, uuid)
  to service_role;

create function private.finance_instrument_assert_manage(p_ws_id uuid, p_actor_id uuid)
returns void
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if not private.finance_instrument_is_member(p_ws_id, p_actor_id)
     or not public.has_workspace_permission(p_ws_id, p_actor_id, 'manage_finance') then
    raise exception using
      errcode = '42501',
      message = 'Insufficient permissions';
  end if;
end;
$$;

revoke all on function private.finance_instrument_assert_manage(uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_assert_manage(uuid, uuid)
  to service_role;

-- Ensures the per-workspace "Certificate interest" income category exists (DESIGN §3.2)
create function private.finance_instrument_ensure_interest_category(p_ws_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_cat_id uuid;
begin
  select id into v_cat_id
  from public.transaction_categories
  where ws_id = p_ws_id
    and lower(name) = 'certificate interest'
    and coalesce(is_expense, false) = false
  order by created_at asc nulls last, id asc
  limit 1;

  if v_cat_id is null then
    insert into public.transaction_categories (name, is_expense, ws_id)
    values ('Certificate interest', false, p_ws_id)
    returning id into v_cat_id;
  end if;

  return v_cat_id;
end;
$$;

revoke all on function private.finance_instrument_ensure_interest_category(uuid)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_ensure_interest_category(uuid)
  to service_role;

-- Create product (enforces STANDARD holding wallet per §11.13)
create function private.create_finance_instrument_product(
  p_ws_id uuid,
  p_actor_id uuid,
  p_issuer_name text,
  p_product_name text,
  p_holding_wallet_id uuid,
  p_currency text default 'VND',
  p_face_value bigint default 100000000,
  p_underlying_term_months smallint default 36,
  p_coupon_interval_months smallint default null,
  p_coupon_record_rule text default 'strictly_after_purchase',
  p_rounding_mode text default 'half_up'
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_wallet record;
  v_row private.finance_instrument_products%rowtype;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  select id, type, currency, archived_at
    into v_wallet
  from private.workspace_wallets
  where ws_id = p_ws_id
    and id = p_holding_wallet_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if v_wallet.type <> 'STANDARD' then
    raise exception using
      errcode = '22023',
      message = 'Holding wallet must be a STANDARD wallet';
  end if;

  if v_wallet.archived_at is not null then
    raise exception using
      errcode = '22023',
      message = 'Holding wallet is archived';
  end if;

  if p_coupon_record_rule <> 'strictly_after_purchase' then
    raise exception using
      errcode = '22023',
      message = 'Only strictly_after_purchase coupon rule is supported';
  end if;

  if p_rounding_mode <> 'half_up' then
    raise exception using
      errcode = '22023',
      message = 'Only half_up rounding mode is supported';
  end if;

  insert into private.finance_instrument_products (
    ws_id, issuer_name, product_name, currency, face_value,
    underlying_term_months, coupon_interval_months,
    coupon_record_rule, rounding_mode, holding_wallet_id, created_by
  ) values (
    p_ws_id, btrim(p_issuer_name), btrim(p_product_name), upper(btrim(p_currency)), p_face_value,
    p_underlying_term_months, p_coupon_interval_months,
    p_coupon_record_rule, p_rounding_mode, p_holding_wallet_id, p_actor_id
  ) returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function private.create_finance_instrument_product(
  uuid, uuid, text, text, uuid, text, bigint, smallint, smallint, text, text
) from public, anon, authenticated;
grant execute on function private.create_finance_instrument_product(
  uuid, uuid, text, text, uuid, text, bigint, smallint, smallint, text, text
) to service_role;

-- Upsert series and editable per-series coupon schedule dates (no hard-coded 6-month grid)
create function private.upsert_finance_instrument_series(
  p_ws_id uuid,
  p_actor_id uuid,
  p_product_id uuid,
  p_series_code text,
  p_coupon_rate numeric default null,
  p_issue_date date default null,
  p_maturity_date date default null,
  p_note text default null,
  p_coupon_dates jsonb default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_series private.finance_instrument_series%rowtype;
  v_dates jsonb;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if not exists (
    select 1 from private.finance_instrument_products
    where ws_id = p_ws_id and id = p_product_id
  ) then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if p_coupon_dates is not null then
    if jsonb_typeof(p_coupon_dates) <> 'array'
       or pg_column_size(p_coupon_dates) > 65536
       or jsonb_array_length(p_coupon_dates) > 200 then
      raise exception using errcode = '22023', message = 'Invalid coupon dates payload';
    end if;
  end if;

  insert into private.finance_instrument_series (
    ws_id, product_id, series_code, coupon_rate, issue_date, maturity_date, note, created_by
  ) values (
    p_ws_id, p_product_id, btrim(p_series_code), p_coupon_rate, p_issue_date, p_maturity_date, p_note, p_actor_id
  )
  on conflict (ws_id, product_id, series_code) do update set
    coupon_rate = coalesce(excluded.coupon_rate, private.finance_instrument_series.coupon_rate),
    issue_date = coalesce(excluded.issue_date, private.finance_instrument_series.issue_date),
    maturity_date = coalesce(excluded.maturity_date, private.finance_instrument_series.maturity_date),
    note = coalesce(excluded.note, private.finance_instrument_series.note),
    updated_at = now()
  returning * into v_series;

  if p_coupon_dates is not null then
    delete from private.finance_instrument_series_coupon_dates
    where ws_id = p_ws_id and series_id = v_series.id;

    insert into private.finance_instrument_series_coupon_dates (
      ws_id, series_id, pay_date, amount_per_certificate, source, note, created_by
    )
    select
      p_ws_id,
      v_series.id,
      (elem->>'pay_date')::date,
      case when elem ? 'amount_per_certificate' and elem->>'amount_per_certificate' is not null
        then (elem->>'amount_per_certificate')::bigint else null end,
      coalesce(nullif(elem->>'source', ''), 'manual'),
      elem->>'note',
      p_actor_id
    from jsonb_array_elements(p_coupon_dates) as elem;
  end if;

  select coalesce(jsonb_agg(to_jsonb(d) order by d.pay_date asc), '[]'::jsonb)
    into v_dates
  from private.finance_instrument_series_coupon_dates d
  where d.ws_id = p_ws_id and d.series_id = v_series.id;

  return to_jsonb(v_series) || jsonb_build_object('coupon_dates', v_dates);
end;
$$;

revoke all on function private.upsert_finance_instrument_series(
  uuid, uuid, uuid, text, numeric, date, date, text, jsonb
) from public, anon, authenticated;
grant execute on function private.upsert_finance_instrument_series(
  uuid, uuid, uuid, text, numeric, date, date, text, jsonb
) to service_role;

-- Internal validator & grid writer for rate tables (max 40 bands, max 10 tiers, contiguous, complete)
create function private.finance_instrument_write_rate_grid(
  p_ws_id uuid,
  p_table_id uuid,
  p_bands jsonb,
  p_tiers jsonb,
  p_cells jsonb
) returns void
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_nb integer;
  v_nt integer;
  v_nc integer;
  v_prev_max bigint;
  v_idx integer;
  v_item jsonb;
  v_min bigint;
  v_max bigint;
begin
  if jsonb_typeof(p_bands) <> 'array' or jsonb_typeof(p_tiers) <> 'array' or jsonb_typeof(p_cells) <> 'array' then
    raise exception using errcode = '22023', message = 'Rate table bands, tiers, and cells must be JSON arrays';
  end if;
  if pg_column_size(p_bands) > 65536 or pg_column_size(p_tiers) > 65536 or pg_column_size(p_cells) > 65536 then
    raise exception using errcode = '22023', message = 'Rate table payload exceeds 64 KB cap';
  end if;

  v_nb := jsonb_array_length(p_bands);
  v_nt := jsonb_array_length(p_tiers);
  v_nc := jsonb_array_length(p_cells);

  if v_nb < 1 or v_nb > 40 then
    raise exception using errcode = '22023', message = 'Rate table must have between 1 and 40 bands';
  end if;
  if v_nt < 1 or v_nt > 10 then
    raise exception using errcode = '22023', message = 'Rate table must have between 1 and 10 tiers';
  end if;
  if v_nc <> v_nb * v_nt then
    raise exception using errcode = '22023', message = 'Rate table cells must cover every (band, tier) pair';
  end if;

  v_prev_max := 0;
  for v_idx in 0 .. v_nb - 1 loop
    v_item := p_bands->v_idx;
    v_min := (v_item->>'min_days')::bigint;
    v_max := (v_item->>'max_days')::bigint;
    if v_min is null or v_max is null or v_min > v_max or v_min <> v_prev_max + 1 then
      raise exception using errcode = '22023', message = 'Rate table bands must start at day 1 and be contiguous without gaps or overlaps';
    end if;
    insert into private.finance_rate_table_bands (ws_id, table_id, band_index, min_days, max_days)
    values (p_ws_id, p_table_id, v_idx::smallint, v_min::integer, v_max::integer);
    v_prev_max := v_max;
  end loop;

  v_prev_max := -1;
  for v_idx in 0 .. v_nt - 1 loop
    v_item := p_tiers->v_idx;
    v_min := (v_item->>'min_amount')::bigint;
    v_max := case when v_item ? 'max_amount' and v_item->>'max_amount' is not null
      then (v_item->>'max_amount')::bigint else null end;
    if v_min is null or v_min <> v_prev_max + 1 then
      raise exception using errcode = '22023', message = 'Rate table tiers must start at 0 and be contiguous inclusive ranges';
    end if;
    if v_idx < v_nt - 1 and (v_max is null or v_max < v_min) then
      raise exception using errcode = '22023', message = 'Non-final tiers must have an inclusive max_amount >= min_amount';
    end if;
    if v_idx = v_nt - 1 and v_max is not null then
      raise exception using errcode = '22023', message = 'Last tier must be open-ended (max_amount = null)';
    end if;
    insert into private.finance_rate_table_tiers (ws_id, table_id, tier_index, min_amount, max_amount)
    values (p_ws_id, p_table_id, v_idx::smallint, v_min, v_max);
    v_prev_max := coalesce(v_max, 0);
  end loop;

  insert into private.finance_rate_table_cells (ws_id, table_id, band_index, tier_index, annual_rate)
  select
    p_ws_id,
    p_table_id,
    (elem->>'band_index')::smallint,
    (elem->>'tier_index')::smallint,
    (elem->>'annual_rate')::numeric(7,4)
  from jsonb_array_elements(p_cells) as elem;

  if (select count(*) from private.finance_rate_table_cells where ws_id = p_ws_id and table_id = p_table_id) <> v_nb * v_nt then
    raise exception using errcode = '22023', message = 'Incomplete rate table cell grid';
  end if;
end;
$$;

revoke all on function private.finance_instrument_write_rate_grid(uuid, uuid, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_write_rate_grid(uuid, uuid, jsonb, jsonb, jsonb)
  to service_role;

-- Create a new versioned rate table (draft or active)
create function private.create_finance_rate_table(
  p_ws_id uuid,
  p_actor_id uuid,
  p_product_id uuid,
  p_effective_from date,
  p_effective_to date,
  p_bands jsonb,
  p_tiers jsonb,
  p_cells jsonb,
  p_status text default 'draft',
  p_source text default 'manual',
  p_note text default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_next_version integer;
  v_table private.finance_rate_tables%rowtype;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  perform 1 from private.finance_instrument_products
  where ws_id = p_ws_id and id = p_product_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if p_status not in ('draft', 'active') then
    raise exception using errcode = '22023', message = 'New rate tables must be draft or active';
  end if;

  if p_status = 'active' then
    update private.finance_rate_tables
       set effective_to = p_effective_from - 1,
           status = 'superseded'
     where ws_id = p_ws_id
       and product_id = p_product_id
       and status = 'active'
       and effective_to is null
       and effective_from < p_effective_from;
  end if;

  select coalesce(max(version), 0) + 1
    into v_next_version
  from private.finance_rate_tables
  where ws_id = p_ws_id and product_id = p_product_id;

  insert into private.finance_rate_tables (
    ws_id, product_id, version, effective_from, effective_to,
    status, source, note, created_by
  ) values (
    p_ws_id, p_product_id, v_next_version, p_effective_from, p_effective_to,
    p_status, p_source, p_note, p_actor_id
  ) returning * into v_table;

  perform private.finance_instrument_write_rate_grid(p_ws_id, v_table.id, p_bands, p_tiers, p_cells);

  return to_jsonb(v_table);
end;
$$;

revoke all on function private.create_finance_rate_table(
  uuid, uuid, uuid, date, date, jsonb, jsonb, jsonb, text, text, text
) from public, anon, authenticated;
grant execute on function private.create_finance_rate_table(
  uuid, uuid, uuid, date, date, jsonb, jsonb, jsonb, text, text, text
) to service_role;

-- Update an unused draft/table under FOR UPDATE lock (§11.6, §11.7)
create function private.update_finance_draft_rate_table(
  p_ws_id uuid,
  p_actor_id uuid,
  p_table_id uuid,
  p_effective_from date,
  p_effective_to date,
  p_bands jsonb,
  p_tiers jsonb,
  p_cells jsonb,
  p_note text default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_table private.finance_rate_tables%rowtype;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  select * into v_table
  from private.finance_rate_tables
  where ws_id = p_ws_id and id = p_table_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if exists (
    select 1 from private.finance_instrument_lots
    where ws_id = p_ws_id and rate_table_id = p_table_id
  ) then
    raise exception using
      errcode = '55000',
      message = 'Rate table is in use by one or more lots and cannot be edited; create a new version instead';
  end if;

  delete from private.finance_rate_table_cells where ws_id = p_ws_id and table_id = p_table_id;
  delete from private.finance_rate_table_bands where ws_id = p_ws_id and table_id = p_table_id;
  delete from private.finance_rate_table_tiers where ws_id = p_ws_id and table_id = p_table_id;

  update private.finance_rate_tables
     set effective_from = p_effective_from,
         effective_to = p_effective_to,
         note = p_note
   where ws_id = p_ws_id and id = p_table_id
   returning * into v_table;

  perform private.finance_instrument_write_rate_grid(p_ws_id, p_table_id, p_bands, p_tiers, p_cells);

  return to_jsonb(v_table);
end;
$$;

revoke all on function private.update_finance_draft_rate_table(
  uuid, uuid, uuid, date, date, jsonb, jsonb, jsonb, text
) from public, anon, authenticated;
grant execute on function private.update_finance_draft_rate_table(
  uuid, uuid, uuid, date, date, jsonb, jsonb, jsonb, text
) to service_role;

-- Activate a draft rate table, closing any open-ended active version (§11.6 exception a)
create function private.activate_finance_rate_table(
  p_ws_id uuid,
  p_actor_id uuid,
  p_table_id uuid,
  p_effective_to date default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_table private.finance_rate_tables%rowtype;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  select * into v_table
  from private.finance_rate_tables
  where ws_id = p_ws_id and id = p_table_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  perform 1 from private.finance_instrument_products
  where ws_id = p_ws_id and id = v_table.product_id
  for update;

  update private.finance_rate_tables
     set effective_to = v_table.effective_from - 1,
         status = 'superseded'
   where ws_id = p_ws_id
     and product_id = v_table.product_id
     and id <> v_table.id
     and status = 'active'
     and effective_to is null
     and effective_from < v_table.effective_from;

  update private.finance_rate_tables
     set status = 'active',
         effective_to = coalesce(p_effective_to, effective_to)
   where ws_id = p_ws_id and id = v_table.id
   returning * into v_table;

  return to_jsonb(v_table);
end;
$$;

revoke all on function private.activate_finance_rate_table(uuid, uuid, uuid, date)
  from public, anon, authenticated;
grant execute on function private.activate_finance_rate_table(uuid, uuid, uuid, date)
  to service_role;

commit;
