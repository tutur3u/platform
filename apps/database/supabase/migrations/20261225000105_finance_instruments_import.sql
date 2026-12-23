-- Finance instruments, 5 of 5: products, rate tables, lots and coupons from one
-- file. Looking and saving are the same function: looking makes every entry with
-- the functions that save one, and takes all of it back. Saving is all or nothing
-- and only happens when the result is still the one that was shown.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Stop before changing anything when an earlier part is missing, or when a
-- function used here is not the version this was written for.
-- tuturuuu: reviewed(dynamic-sql-review): read-only catalog check that raises or does nothing; static SQL, no EXECUTE, no GRANT or REVOKE.
do $base$
declare
  v_changed text;
begin
  select string_agg(e.name, ', ' order by e.name) into v_changed
  from (values
    ('create_finance_instrument_product', '1e92f548bb826b21abcec4786184baf8'),
    ('create_finance_rate_table', '5a1969d653ac81924ae911b2ee817177'),
    ('create_finance_instrument_lot', '41c132135ea598d41b2072f3d658c0d8'),
    ('record_finance_instrument_coupon', 'e2e5ef9aa2c523ef512af8a05828e8c8'),
    ('trg_finance_instrument_lot_retired_guard', 'eaad6db3a1f1dcc5d6b68b0b609b4e67')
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

-- The same grid gives the same value, however its rows are ordered or its rates
-- are written (7.7 and 7.7000).
create function private.finance_rate_grid_key(p_bands jsonb, p_tiers jsonb, p_cells jsonb) returns jsonb
language sql
immutable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'bands', (select jsonb_agg(jsonb_build_array((b->>'min_days')::bigint, (b->>'max_days')::bigint)
      order by (b->>'min_days')::bigint) from jsonb_array_elements(p_bands) b),
    'tiers', (select jsonb_agg(jsonb_build_array((t->>'min_amount')::bigint, (t->>'max_amount')::bigint)
      order by (t->>'min_amount')::bigint) from jsonb_array_elements(p_tiers) t),
    'cells', (select jsonb_agg(jsonb_build_array(
        (c->>'band_index')::integer, (c->>'tier_index')::integer, trim_scale((c->>'annual_rate')::numeric)
      ) order by (c->>'band_index')::integer, (c->>'tier_index')::integer) from jsonb_array_elements(p_cells) c)
  );
$$;

revoke all on function private.finance_rate_grid_key(jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function private.finance_rate_grid_key(jsonb, jsonb, jsonb) to service_role;

-- p_file:
--   products:    [{key, issuer_name, product_name, currency, holding_wallet_id, face_value,
--                  underlying_term_months?, coupon_interval_months?}]
--   rate_tables: [{product, effective_from, effective_to?, bands, tiers, cells, note?}]
--   lots:        [{product, purchase?, bank_reference?, line, quantity, price_paid?, purchase_date,
--                  tier_index?, seller_name?, underlying_series?, coupon_anchor_date?, is_confidential?}]
--   coupons:     [{product, bank_reference?, line, pay_date, sequence?, amount_total? or
--                  amount_per_certificate?, description?}]
-- "product" is the key of a product in the file. A lot is known by product, bank
-- reference and line: the line number on the confirmation, or a number of the
-- person's own when references repeat without one.
--
-- Every entry is answered with a status: "new", "existing" (nothing to do),
-- "incomplete" (with what it needs), "conflict" (already there with other values)
-- or "error". Lots and coupons are entered without wallet postings; transactions
-- are linked afterwards.
create function private.import_finance_instruments(
  p_ws_id uuid,
  p_actor_id uuid,
  p_file jsonb,
  p_apply boolean default false,
  p_digest text default null
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  c_overlap constant text := 'Import rate table overlaps a version that is already there';
  v_apply boolean := coalesce(p_apply, false);
  v_can_view_conf boolean;
  v_product_ids jsonb := '{}'::jsonb;
  v_purchase_ids jsonb := '{}'::jsonb;
  v_seen text[] := '{}';
  v_products jsonb := '[]'::jsonb;
  v_tables jsonb := '[]'::jsonb;
  v_lots jsonb := '[]'::jsonb;
  v_coupons jsonb := '[]'::jsonb;
  v_item record;
  v_product private.finance_instrument_products%rowtype;
  v_lot private.finance_instrument_lots%rowtype;
  v_coupon private.finance_instrument_coupons%rowtype;
  v_table_id uuid;
  v_ids uuid[];
  v_id uuid;
  v_until date;
  v_tiers integer;
  v_key text;
  v_fields text[];
  v_row jsonb;
  v_plan jsonb;
  v_digest text;
  v_new integer;
  v_problems integer;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if p_file is null or jsonb_typeof(p_file) <> 'object' or pg_column_size(p_file) > 1048576
     or exists (
       select 1 from (values ('products', 10), ('rate_tables', 20), ('lots', 200), ('coupons', 500)) s (name, most)
       where jsonb_typeof(coalesce(p_file->s.name, '[]'::jsonb)) <> 'array'
          or jsonb_array_length(coalesce(p_file->s.name, '[]'::jsonb)) > s.most
     ) then
    raise exception using
      errcode = '22023',
      message = 'Import takes at most 10 products, 20 rate tables, 200 lots and 500 coupons';
  end if;

  v_can_view_conf := public.has_workspace_permission(p_ws_id, p_actor_id, 'view_confidential_amount');

  -- One import at a time, so two saves of the same file cannot both find it new.
  perform pg_advisory_xact_lock(hashtext('finance_instrument_import'), hashtext(p_ws_id::text));

  begin
    -- Products
    for v_item in
      select o.ordinality::integer as position, x.*
      from jsonb_array_elements(coalesce(p_file->'products', '[]'::jsonb)) with ordinality as o (entry, ordinality)
      cross join lateral jsonb_to_record(o.entry) as x (
        key text, issuer_name text, product_name text, currency text, holding_wallet_id uuid, face_value bigint,
        underlying_term_months smallint, coupon_interval_months smallint
      )
      order by o.ordinality
    loop
      v_row := jsonb_build_object('position', v_item.position);
      select array_agg(p.id order by p.created_at, p.id) into v_ids
      from private.finance_instrument_products p
      where p.ws_id = p_ws_id
        and p.archived_at is null
        and lower(btrim(p.issuer_name)) = lower(btrim(v_item.issuer_name))
        and lower(btrim(p.product_name)) = lower(btrim(v_item.product_name))
        and p.currency = upper(btrim(v_item.currency))
        and p.holding_wallet_id = v_item.holding_wallet_id;

      if v_item.key is null or v_product_ids ? v_item.key then
        v_row := v_row || jsonb_build_object('status', 'error', 'problem', 'Import product needs a key of its own');
      elsif cardinality(v_ids) > 1 then
        v_row := v_row || jsonb_build_object('status', 'conflict', 'problem', 'Import product matches more than one that is already there');
      elsif cardinality(v_ids) = 1 then
        select * into v_product from private.finance_instrument_products where ws_id = p_ws_id and id = v_ids[1];
        if v_product.face_value <> v_item.face_value then
          v_row := v_row || jsonb_build_object('status', 'conflict', 'id', v_ids[1], 'fields', '["face_value"]'::jsonb);
        else
          v_row := v_row || jsonb_build_object('status', 'existing', 'id', v_ids[1]);
          v_product_ids := v_product_ids || jsonb_build_object(v_item.key, v_ids[1]);
        end if;
      else
        begin
          v_id := (private.create_finance_instrument_product(
            p_ws_id => p_ws_id, p_actor_id => p_actor_id,
            p_issuer_name => v_item.issuer_name, p_product_name => v_item.product_name,
            p_holding_wallet_id => v_item.holding_wallet_id, p_currency => v_item.currency,
            p_face_value => v_item.face_value,
            p_underlying_term_months => coalesce(v_item.underlying_term_months, 36::smallint),
            p_coupon_interval_months => v_item.coupon_interval_months
          )->>'id')::uuid;
          v_row := v_row || jsonb_build_object('status', 'new', 'new_id', v_id);
          v_product_ids := v_product_ids || jsonb_build_object(v_item.key, v_id);
        exception when sqlstate '22023' or sqlstate 'P0002' or check_violation or not_null_violation then
          v_row := v_row || jsonb_build_object('status', 'error', 'problem', sqlerrm);
        end;
      end if;
      v_products := v_products || jsonb_build_array(v_row);
    end loop;

    -- Rate tables, oldest first: each one ends the version before it.
    for v_item in
      select o.ordinality::integer as position, x.*
      from jsonb_array_elements(coalesce(p_file->'rate_tables', '[]'::jsonb)) with ordinality as o (entry, ordinality)
      cross join lateral jsonb_to_record(o.entry) as x (
        product text, effective_from date, effective_to date, bands jsonb, tiers jsonb, cells jsonb, note text
      )
      order by x.effective_from, o.ordinality
    loop
      v_row := jsonb_build_object('position', v_item.position);
      v_id := (v_product_ids->>v_item.product)::uuid;
      v_key := concat_ws('|', 'table', v_id, v_item.effective_from);
      v_table_id := null;
      select id into v_table_id
      from private.finance_rate_tables
      where ws_id = p_ws_id and product_id = v_id
        and effective_from = v_item.effective_from
        and status in ('active', 'superseded');

      if v_id is null then
        v_row := v_row || '{"status": "incomplete", "needs": ["product"]}'::jsonb;
      elsif v_key = any(v_seen) then
        v_row := v_row || jsonb_build_object('status', 'error', 'problem', 'Import file has this entry twice');
      elsif v_table_id is not null then
        v_row := v_row || jsonb_build_object('id', v_table_id, 'status', case
          when private.finance_rate_grid_key(v_item.bands, v_item.tiers, v_item.cells) = (
            select private.finance_rate_grid_key(
              (select jsonb_agg(to_jsonb(b)) from private.finance_rate_table_bands b where b.ws_id = p_ws_id and b.table_id = v_table_id),
              (select jsonb_agg(to_jsonb(t)) from private.finance_rate_table_tiers t where t.ws_id = p_ws_id and t.table_id = v_table_id),
              (select jsonb_agg(to_jsonb(c)) from private.finance_rate_table_cells c where c.ws_id = p_ws_id and c.table_id = v_table_id)
            )
          ) then 'existing' else 'conflict' end);
        if v_row->>'status' = 'conflict' then
          v_row := v_row || '{"fields": ["rates"]}'::jsonb;
        end if;
      else
        select min(effective_from) - 1 into v_until
        from private.finance_rate_tables
        where ws_id = p_ws_id and product_id = v_id
          and status in ('active', 'superseded')
          and effective_from > v_item.effective_from;
        begin
          v_row := v_row || jsonb_build_object('status', 'new', 'new_id', private.create_finance_rate_table(
            p_ws_id => p_ws_id, p_actor_id => p_actor_id, p_product_id => v_id,
            p_effective_from => v_item.effective_from,
            p_effective_to => coalesce(v_item.effective_to, v_until),
            p_bands => v_item.bands, p_tiers => v_item.tiers, p_cells => v_item.cells,
            p_status => 'active', p_note => v_item.note
          )->'id');
        exception
          when exclusion_violation then
            v_row := v_row || jsonb_build_object('status', 'error', 'problem', c_overlap);
          when sqlstate '22023' or check_violation or not_null_violation then
            v_row := v_row || jsonb_build_object('status', 'error', 'problem', sqlerrm);
        end;
      end if;
      v_seen := v_seen || v_key;
      v_tables := v_tables || jsonb_build_array(v_row);
    end loop;

    -- Lots
    for v_item in
      select o.ordinality::integer as position, x.*, nullif(btrim(x.line), '') as label,
             nullif(btrim(x.bank_reference), '') as reference
      from jsonb_array_elements(coalesce(p_file->'lots', '[]'::jsonb)) with ordinality as o (entry, ordinality)
      cross join lateral jsonb_to_record(o.entry) as x (
        product text, purchase text, bank_reference text, line text, quantity integer, price_paid bigint,
        purchase_date date, tier_index integer, seller_name text, underlying_series text,
        coupon_anchor_date date, is_confidential boolean
      )
      order by o.ordinality
    loop
      v_row := jsonb_build_object('position', v_item.position);
      v_id := (v_product_ids->>v_item.product)::uuid;
      v_key := concat_ws('|', 'lot', v_id, coalesce(v_item.reference, ''), v_item.label);

      v_lot := null;
      select * into v_lot
      from private.finance_instrument_lots
      where ws_id = p_ws_id and product_id = v_id and coalesce(bank_reference, '') = coalesce(v_item.reference, '')
        and line_label = v_item.label and parent_lot_id is null and status <> 'void';
      select * into v_product from private.finance_instrument_products where ws_id = p_ws_id and id = v_id;

      -- The version create_finance_instrument_lot picks for this day.
      v_table_id := null;
      select id into v_table_id
      from private.finance_rate_tables
      where ws_id = p_ws_id and product_id = v_id and status in ('active', 'superseded')
        and effective_from <= v_item.purchase_date
        and (effective_to is null or effective_to >= v_item.purchase_date)
      order by version desc limit 1;
      select count(*) into v_tiers
      from private.finance_rate_table_tiers where ws_id = p_ws_id and table_id = v_table_id;

      if v_id is null then
        v_row := v_row || '{"status": "incomplete", "needs": ["product"]}'::jsonb;
      elsif v_item.label is not null and v_key = any(v_seen) then
        v_row := v_row || jsonb_build_object('status', 'error', 'problem', 'Import file has this entry twice');
      elsif v_lot.id is not null then
        if private.finance_instrument_lot_chain_confidential(p_ws_id, v_lot.id) and not v_can_view_conf then
          v_row := v_row || jsonb_build_object('status', 'error', 'problem', 'Import line is already entered and hidden from you');
        else
          v_fields := array_remove(array[
            case when v_lot.quantity <> v_item.quantity then 'quantity' end,
            case when v_lot.quantity::numeric * coalesce(v_lot.price_per_certificate, v_lot.face_value)
              <> coalesce(v_item.price_paid, v_item.quantity::numeric * v_product.face_value) then 'price_paid' end,
            case when v_lot.purchase_date <> v_item.purchase_date then 'purchase_date' end,
            case when v_lot.tier_index <> v_item.tier_index then 'tier_index' end,
            case when v_lot.is_confidential <> v_item.is_confidential then 'is_confidential' end
          ], null);
          v_row := v_row || jsonb_build_object('id', v_lot.id, 'status',
            case when v_fields = '{}' then 'existing' else 'conflict' end);
          if v_fields <> '{}' then
            v_row := v_row || jsonb_build_object('fields', to_jsonb(v_fields));
          end if;
        end if;
      elsif v_item.label is null or (v_item.tier_index is null and v_tiers > 1) then
        v_row := v_row || jsonb_build_object('status', 'incomplete', 'tiers', v_tiers, 'needs', to_jsonb(array_remove(array[
          case when v_item.label is null then 'line' end,
          case when v_item.tier_index is null and v_tiers > 1 then 'tier' end
        ], null)));
      else
        -- New lines of a purchase join the lines of it that are already there.
        if v_item.purchase is not null and not v_purchase_ids ? v_item.purchase then
          select array_agg(distinct l.purchase_id) into v_ids
          from jsonb_to_recordset(p_file->'lots') as f (product text, purchase text, bank_reference text, line text)
          join private.finance_instrument_lots l
            on l.ws_id = p_ws_id
           and l.product_id = (v_product_ids->>f.product)::uuid
           and coalesce(l.bank_reference, '') = coalesce(nullif(btrim(f.bank_reference), ''), '')
           and l.line_label = btrim(f.line)
          where f.purchase = v_item.purchase
            and l.parent_lot_id is null and l.status <> 'void' and l.purchase_id is not null;
          v_purchase_ids := v_purchase_ids || jsonb_build_object(v_item.purchase, coalesce(v_ids[1], gen_random_uuid()));
        end if;
        begin
          v_row := v_row || jsonb_build_object('status', 'new', 'new_id', private.create_finance_instrument_lot(
            p_ws_id => p_ws_id, p_actor_id => p_actor_id, p_id => gen_random_uuid(), p_product_id => v_id,
            p_quantity => v_item.quantity, p_purchase_date => v_item.purchase_date,
            p_underlying_series => v_item.underlying_series, p_coupon_anchor_date => v_item.coupon_anchor_date,
            p_seller_name => v_item.seller_name, p_bank_reference => v_item.reference,
            p_is_confidential => coalesce(v_item.is_confidential, false),
            p_price_paid => v_item.price_paid, p_tier_index => v_item.tier_index
          )->'id');
          update private.finance_instrument_lots
             set line_label = v_item.label, purchase_id = (v_purchase_ids->>v_item.purchase)::uuid
           where ws_id = p_ws_id and id = (v_row->>'new_id')::uuid;
          -- A lot entered by hand has no line, so only a person can tell.
          select l.id into v_table_id
          from private.finance_instrument_lots l
          where l.ws_id = p_ws_id and l.product_id = v_id and l.line_label is null
            and l.parent_lot_id is null and l.status <> 'void'
            and l.purchase_date = v_item.purchase_date and l.quantity = v_item.quantity
            and l.quantity::numeric * coalesce(l.price_per_certificate, l.face_value)
              = coalesce(v_item.price_paid, v_item.quantity::numeric * v_product.face_value)
            and (v_can_view_conf or not private.finance_instrument_lot_chain_confidential(p_ws_id, l.id))
          order by l.created_at, l.id limit 1;
          if found then
            v_row := v_row || jsonb_build_object('similar_lot_id', v_table_id);
          end if;
        exception when sqlstate '22023' or sqlstate '22003' or sqlstate '55000' or sqlstate 'P0002'
          or check_violation or not_null_violation then
          v_row := v_row - 'new_id' || jsonb_build_object('status', 'error', 'problem',
            case when sqlstate = 'P0002' then 'Import line has no rate table for its purchase date' else sqlerrm end);
        end;
      end if;
      v_seen := v_seen || v_key;
      v_lots := v_lots || jsonb_build_array(v_row);
    end loop;

    -- Coupons, oldest first
    for v_item in
      select o.ordinality::integer as position, x.*, nullif(btrim(x.line), '') as label,
             nullif(btrim(x.bank_reference), '') as reference
      from jsonb_array_elements(coalesce(p_file->'coupons', '[]'::jsonb)) with ordinality as o (entry, ordinality)
      cross join lateral jsonb_to_record(o.entry) as x (
        product text, bank_reference text, line text, pay_date date, sequence smallint, amount_total bigint,
        amount_per_certificate bigint, description text
      )
      order by x.pay_date, o.ordinality
    loop
      v_row := jsonb_build_object('position', v_item.position);
      v_id := (v_product_ids->>v_item.product)::uuid;
      v_key := concat_ws('|', 'coupon', v_id, coalesce(v_item.reference, ''), v_item.label, v_item.pay_date, coalesce(v_item.sequence, 1));

      -- The line and what partial sales left of it.
      with recursive line as (
        select l.id, l.status
        from private.finance_instrument_lots l
        where l.ws_id = p_ws_id and l.product_id = v_id and coalesce(l.bank_reference, '') = coalesce(v_item.reference, '')
          and l.line_label = v_item.label and l.parent_lot_id is null and l.status <> 'void'
        union all
        select c.id, c.status
        from private.finance_instrument_lots c
        join line on c.parent_lot_id = line.id
        where c.ws_id = p_ws_id and c.status <> 'void'
      )
      select array_agg(id order by status = 'holding' desc) into v_ids from line;

      v_coupon := null;
      select * into v_coupon
      from private.finance_instrument_coupons
      where ws_id = p_ws_id and lot_id = any(v_ids) and pay_date = v_item.pay_date
        and receipt_sequence = coalesce(v_item.sequence, 1) and status <> 'void'
      limit 1;

      if v_ids is null then
        v_row := v_row || '{"status": "incomplete", "needs": ["lot"]}'::jsonb;
      elsif v_key = any(v_seen) then
        v_row := v_row || jsonb_build_object('status', 'error', 'problem', 'Import file has this entry twice');
      elsif v_coupon.id is not null then
        if private.finance_instrument_lot_chain_confidential(p_ws_id, v_coupon.lot_id) and not v_can_view_conf then
          v_row := v_row || jsonb_build_object('status', 'error', 'problem', 'Import line is already entered and hidden from you');
        elsif v_coupon.amount::numeric = coalesce(v_item.amount_total, v_item.amount_per_certificate::numeric * v_coupon.quantity_held) then
          v_row := v_row || jsonb_build_object('status', 'existing', 'id', v_coupon.id);
        else
          v_row := v_row || jsonb_build_object('status', 'conflict', 'id', v_coupon.id, 'fields', '["amount"]'::jsonb);
        end if;
      else
        begin
          v_row := v_row || jsonb_build_object('status', 'new', 'new_id', private.record_finance_instrument_coupon(
            p_ws_id => p_ws_id, p_actor_id => p_actor_id, p_id => gen_random_uuid(), p_lot_id => v_ids[1],
            p_pay_date => v_item.pay_date, p_amount_per_certificate => v_item.amount_per_certificate,
            p_receipt_description => v_item.description, p_receipt_sequence => coalesce(v_item.sequence, 1::smallint),
            p_amount_total => v_item.amount_total
          )->'id');
        exception when sqlstate '22023' or sqlstate '22003' or sqlstate '55000' or check_violation or not_null_violation then
          v_row := v_row || jsonb_build_object('status', 'error', 'problem', sqlerrm);
        end;
      end if;
      v_seen := v_seen || v_key;
      v_coupons := v_coupons || jsonb_build_array(v_row);
    end loop;

    v_plan := jsonb_build_object('products', v_products, 'rate_tables', v_tables, 'lots', v_lots, 'coupons', v_coupons);
    select count(*) filter (where e->>'status' = 'new'),
           count(*) filter (where e->>'status' not in ('new', 'existing'))
      into v_new, v_problems
    from jsonb_each(v_plan) p, jsonb_array_elements(p.value) e;

    -- What was shown: the file and every answer, without the ids made this time.
    select encode(sha256(convert_to(p_file::text || jsonb_object_agg(p.key, (
      select coalesce(jsonb_agg(e - 'new_id' order by o), '[]'::jsonb) from jsonb_array_elements(p.value) with ordinality x (e, o)
    ))::text, 'UTF8')), 'hex')
      into v_digest
    from jsonb_each(v_plan) p;

    if v_apply and v_problems > 0 then
      raise exception using
        errcode = '22023',
        message = format('Import has %s entries that need attention; nothing was saved', v_problems);
    end if;
    -- A file that is already saved is a repeated request.
    if v_apply and v_new > 0 and v_digest is distinct from p_digest then
      raise exception using
        errcode = 'P0409',
        message = 'Import is no longer what was shown; look at it again before saving';
    end if;

    if not v_apply then
      raise exception using errcode = 'ZZ001', message = 'take the entries back';
    end if;
  exception when sqlstate 'ZZ001' then
    null;
  end;

  -- Only a saved entry has an id to go on with.
  select jsonb_object_agg(p.key, (
    select coalesce(jsonb_agg(case
      when v_apply and e ? 'new_id' then e - 'new_id' || jsonb_build_object('id', e->'new_id')
      else e - 'new_id'
    end order by o), '[]'::jsonb)
    from jsonb_array_elements(p.value) with ordinality x (e, o)
  ))
    into v_plan
  from jsonb_each(v_plan) p;

  return v_plan || jsonb_build_object(
    'digest', v_digest,
    'new', v_new,
    'problems', v_problems,
    'saved', v_apply and v_new > 0
  );
end;
$$;

revoke all on function private.import_finance_instruments(uuid, uuid, jsonb, boolean, text)
  from public, anon, authenticated;
grant execute on function private.import_finance_instruments(uuid, uuid, jsonb, boolean, text)
  to service_role;

commit;
