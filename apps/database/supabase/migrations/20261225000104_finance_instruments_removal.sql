-- Finance instruments, 4 of 5: a product or rate table nothing uses can be taken
-- away. Without any lot it is deleted. When only void lots point to it, it is
-- retired, so their history stays. One that a lot in force uses is kept.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Stop before changing anything when a function to be replaced is not the version
-- this was written from.
-- tuturuuu: reviewed(dynamic-sql-review): read-only catalog check that raises or does nothing; static SQL, no EXECUTE, no GRANT or REVOKE.
do $base$
declare
  v_changed text;
begin
  select string_agg(e.name, ', ' order by e.name) into v_changed
  from (values
    ('trg_finance_rate_table_immutability', 'ce9399bed2b4651c8a9ddce3948d02da')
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

alter table private.finance_rate_tables
  drop constraint finance_rate_tables_status_check,
  add constraint finance_rate_tables_status_check
    check (status in ('draft', 'active', 'superseded', 'retired'));

-- The server has no right to delete from these tables. This is the only way: it
-- runs as its owner, and deletes one entry that no lot, void or not, points to.
-- Series, tables and grids go with it through their keys.
create function private.finance_instrument_delete_unused(p_ws_id uuid, p_kind text, p_id uuid) returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_kind = 'product' then
    delete from private.finance_instrument_products p
    where p.ws_id = p_ws_id and p.id = p_id
      and not exists (
        select 1 from private.finance_instrument_lots l where l.ws_id = p_ws_id and l.product_id = p_id
      );
  elsif p_kind = 'rate_table' then
    delete from private.finance_rate_tables t
    where t.ws_id = p_ws_id and t.id = p_id
      and not exists (
        select 1 from private.finance_instrument_lots l where l.ws_id = p_ws_id and l.rate_table_id = p_id
      );
  end if;
  if not found then
    raise exception using errcode = '55000', message = 'Entry is in use or does not exist and was not deleted';
  end if;
end;
$$;

revoke all on function private.finance_instrument_delete_unused(uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function private.finance_instrument_delete_unused(uuid, text, uuid)
  to service_role;

create or replace function private.trg_finance_rate_table_immutability()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_in_use boolean;
begin
  -- Exception (c): workspace deletion cascade
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.workspaces where id = old.ws_id) then
      return old;
    end if;
  end if;

  select exists (
    select 1
    from private.finance_instrument_lots
    where ws_id = old.ws_id
      and rate_table_id = old.id
  ) into v_in_use;

  if not v_in_use then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    raise exception using
      errcode = '55000',
      message = 'Rate table is in use by one or more lots and cannot be deleted';
  end if;

  -- Exception (b): user deletion setting created_by -> null only
  if old.created_by is not null
     and new.created_by is null
     and new.id = old.id
     and new.ws_id = old.ws_id
     and new.product_id = old.product_id
     and new.version = old.version
     and new.effective_from = old.effective_from
     and new.effective_to is not distinct from old.effective_to
     and new.status = old.status
     and new.source = old.source
     and new.note is not distinct from old.note
     and new.created_at = old.created_at then
    return new;
  end if;

  -- Exception (a): activate_finance_rate_table closing/superseding effective_to & status only
  if new.id = old.id
     and new.ws_id = old.ws_id
     and new.product_id = old.product_id
     and new.version = old.version
     and new.effective_from = old.effective_from
     and new.source = old.source
     and new.note is not distinct from old.note
     and new.created_by is not distinct from old.created_by
     and new.created_at = old.created_at
     and (
       new.status in ('active', 'superseded')
       -- Only void lots point to a table that is retired.
       or (new.status = 'retired' and not exists (
         select 1 from private.finance_instrument_lots
         where ws_id = old.ws_id and rate_table_id = old.id and status <> 'void'
       ))
     ) then
    return new;
  end if;

  raise exception using
    errcode = '55000',
    message = 'Rate table is in use by one or more lots and cannot be modified; create a new version instead';
end;
$$;

revoke all on function private.trg_finance_rate_table_immutability()
  from public, anon, authenticated;
grant execute on function private.trg_finance_rate_table_immutability()
  to service_role;

-- What is retired takes no new lots.
create function private.trg_finance_instrument_lot_retired_guard()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select 1 from private.finance_instrument_products
    where ws_id = new.ws_id and id = new.product_id and archived_at is not null
  ) then
    raise exception using errcode = '55000', message = 'Product is retired and takes no new lots';
  end if;
  if exists (
    select 1 from private.finance_rate_tables
    where ws_id = new.ws_id and id = new.rate_table_id and status = 'retired'
  ) then
    raise exception using errcode = '55000', message = 'Rate table is retired and takes no new lots';
  end if;
  return new;
end;
$$;

revoke all on function private.trg_finance_instrument_lot_retired_guard()
  from public, anon, authenticated;
grant execute on function private.trg_finance_instrument_lot_retired_guard()
  to service_role;

create trigger finance_instrument_lot_retired_guard_tr
  before insert on private.finance_instrument_lots
  for each row
  when (new.parent_lot_id is null)
  execute function private.trg_finance_instrument_lot_retired_guard();

-- Takes a product or rate table away, or only says what that would do. The table
-- in force before a removed one applies again to the days it covered.
create function private.remove_finance_instrument_entry(
  p_ws_id uuid,
  p_actor_id uuid,
  p_kind text,
  p_id uuid,
  p_apply boolean default false
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_table private.finance_rate_tables%rowtype;
  v_before private.finance_rate_tables%rowtype;
  v_until date;
  v_product_id uuid;
  v_archived_at timestamptz;
  v_lots integer;
  v_in_force integer;
  v_action text;
begin
  perform private.finance_instrument_assert_manage(p_ws_id, p_actor_id);

  if p_kind is null or p_kind not in ('product', 'rate_table') then
    raise exception using errcode = '22023', message = 'Entry to remove must be a product or a rate table';
  end if;

  if p_kind = 'rate_table' then
    select product_id into v_product_id
    from private.finance_rate_tables
    where ws_id = p_ws_id and id = p_id;
  else
    v_product_id := p_id;
  end if;

  -- A new rate table locks its product, so versions change one at a time.
  select archived_at into v_archived_at
  from private.finance_instrument_products
  where ws_id = p_ws_id and id = v_product_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Resource not found';
  end if;

  if p_kind = 'rate_table' then
    -- Waits for a lot being entered on this table.
    select * into v_table
    from private.finance_rate_tables
    where ws_id = p_ws_id and id = p_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'Resource not found';
    end if;
  end if;

  select count(*), count(*) filter (where status <> 'void')
    into v_lots, v_in_force
  from private.finance_instrument_lots
  where ws_id = p_ws_id
    and case when p_kind = 'product' then product_id = p_id else rate_table_id = p_id end;

  if v_in_force > 0 then
    raise exception using
      errcode = '55000',
      message = case p_kind
        when 'product' then 'Product has lots that are held or sold and stays'
        else 'Rate table has lots that are held or sold and stays'
      end;
  end if;

  v_action := case
    when v_lots = 0 then 'delete'
    when v_archived_at is not null and p_kind = 'product' or v_table.status = 'retired' then 'none'
    else 'retire'
  end;

  if p_kind = 'rate_table' and v_table.status in ('active', 'superseded') then
    -- A version is superseded only by the one that starts the day after it, and
    -- had no end of its own. It applies again until the next one starts.
    select * into v_before
    from private.finance_rate_tables
    where ws_id = p_ws_id
      and product_id = v_product_id
      and status = 'superseded'
      and effective_to = v_table.effective_from - 1;

    select min(effective_from) - 1 into v_until
    from private.finance_rate_tables
    where ws_id = p_ws_id
      and product_id = v_product_id
      and status in ('active', 'superseded')
      and effective_from > v_table.effective_from;
  end if;

  if coalesce(p_apply, false) then
    if p_kind = 'product' then
      if v_action = 'delete' then
        perform private.finance_instrument_delete_unused(p_ws_id, p_kind, p_id);
      elsif v_action = 'retire' then
        update private.finance_instrument_products
           set archived_at = now()
         where ws_id = p_ws_id and id = p_id;
      end if;
    else
      if v_action = 'delete' then
        perform private.finance_instrument_delete_unused(p_ws_id, p_kind, p_id);
      elsif v_action = 'retire' then
        update private.finance_rate_tables
           set status = 'retired'
         where ws_id = p_ws_id and id = p_id;
      end if;
      if v_before.id is not null then
        update private.finance_rate_tables
           set effective_to = v_until,
               status = case when v_until is null then 'active' else 'superseded' end
         where ws_id = p_ws_id and id = v_before.id;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'kind', p_kind,
    'id', p_id,
    'action', v_action,
    'applied', coalesce(p_apply, false),
    'void_lots', v_lots,
    'back_in_force', case when v_before.id is not null then jsonb_build_object(
      'id', v_before.id,
      'version', v_before.version,
      'effective_from', v_before.effective_from,
      'effective_to', v_until
    ) end
  );
end;
$$;

revoke all on function private.remove_finance_instrument_entry(uuid, uuid, text, uuid, boolean)
  from public, anon, authenticated;
grant execute on function private.remove_finance_instrument_entry(uuid, uuid, text, uuid, boolean)
  to service_role;

commit;
