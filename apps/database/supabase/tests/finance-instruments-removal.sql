-- Finance instruments, taking away a product or rate table nothing uses.
-- Amounts are invented.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select no_plan();

-- What a call would do: 'accepted', or the error it raises. Always rolled back.
create function pg_temp.outcome(p_sql text) returns text language plpgsql as $outcome$
begin
  execute p_sql;
  raise exception using errcode = 'ZZ000', message = 'accepted';
exception
  when sqlstate 'ZZ000' then return 'accepted';
  when others then return sqlstate || ': ' || sqlerrm;
end
$outcome$;
create function pg_temp.id(p text) returns uuid language sql immutable as
$$ select ('16822000-0000-4000-8000-00000000' || p)::uuid $$;

insert into public.users (id) values (pg_temp.id('0001')), (pg_temp.id('0002')), (pg_temp.id('0003'));
insert into public.workspaces (id, name, personal, creator_id) values
  (pg_temp.id('0010'), 'Synthetic Removal WS', false, pg_temp.id('0001')),
  (pg_temp.id('0011'), 'Synthetic Other WS', false, pg_temp.id('0001'));
insert into public.workspace_members (ws_id, user_id, type) values
  (pg_temp.id('0010'), pg_temp.id('0001'), 'MEMBER'),
  (pg_temp.id('0011'), pg_temp.id('0001'), 'MEMBER'),
  (pg_temp.id('0010'), pg_temp.id('0002'), 'MEMBER'),
  (pg_temp.id('0010'), pg_temp.id('0003'), 'MEMBER')
on conflict (ws_id, user_id) do nothing;
delete from public.workspace_default_permissions where ws_id = pg_temp.id('0010');
-- 0002 manages finance without confidential rights, 0003 only reads.
insert into public.workspace_roles (id, ws_id, name) values
  (pg_temp.id('0051'), pg_temp.id('0010'), 'Manager'), (pg_temp.id('0052'), pg_temp.id('0010'), 'Reader');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  (pg_temp.id('0051'), pg_temp.id('0010'), 'manage_finance', true),
  (pg_temp.id('0051'), pg_temp.id('0010'), 'view_transactions', true),
  (pg_temp.id('0052'), pg_temp.id('0010'), 'view_transactions', true);
insert into public.workspace_role_members (role_id, user_id) values
  (pg_temp.id('0051'), pg_temp.id('0002')), (pg_temp.id('0052'), pg_temp.id('0003'));
insert into private.workspace_wallets (id, ws_id, name, type, currency) values
  (pg_temp.id('0101'), pg_temp.id('0010'), 'Holding', 'STANDARD', 'VND'),
  (pg_temp.id('0102'), pg_temp.id('0010'), 'Cash', 'STANDARD', 'VND'),
  (pg_temp.id('0103'), pg_temp.id('0010'), 'Dollars', 'STANDARD', 'USD'),
  (pg_temp.id('0104'), pg_temp.id('0011'), 'Elsewhere', 'STANDARD', 'VND');

create function pg_temp.product(p_name text) returns uuid language sql as $$
  select (private.create_finance_instrument_product(pg_temp.id('0010'), pg_temp.id('0001'), 'Synthetic Bank', p_name,
    pg_temp.id('0101'), p_face_value => 100)->>'id')::uuid $$;
create function pg_temp.rates(p_product uuid, p_from date, p_to date default null, p_status text default 'active') returns uuid language sql as $$
  select (private.create_finance_rate_table(pg_temp.id('0010'), pg_temp.id('0001'), p_product, p_from, p_to,
    '[{"min_days":1,"max_days":1830}]', '[{"min_amount":0,"max_amount":null}]',
    '[{"band_index":0,"tier_index":0,"annual_rate":7.7}]', p_status)->>'id')::uuid $$;
create function pg_temp.buy(p_id text, p_product uuid, p_day date, p_table uuid default null) returns jsonb language sql as $$
  select private.create_finance_instrument_lot(p_ws_id => pg_temp.id('0010'), p_actor_id => pg_temp.id('0001'), p_id => pg_temp.id(p_id),
    p_product_id => p_product, p_quantity => 1, p_purchase_date => p_day, p_rate_table_id => p_table) $$;
create function pg_temp.void(p_id text) returns jsonb language sql as $$
  select private.void_finance_instrument_event(pg_temp.id('0010'), pg_temp.id('0001'), 'lot', pg_temp.id(p_id)) $$;
create function pg_temp.remove(p_kind text, p_id uuid, p_apply boolean default true, p_actor text default '0001', p_ws text default '0010')
returns jsonb language sql as $$
  select private.remove_finance_instrument_entry(pg_temp.id(p_ws), pg_temp.id(p_actor), p_kind, p_id, p_apply) $$;
create function pg_temp.versions(p_product uuid) returns text[] language sql as $$
  select array_agg(concat_ws(' ', version, status, effective_from, coalesce(effective_to::text, 'open')) order by version)
  from private.finance_rate_tables where product_id = p_product $$;

create temporary table e as select pg_temp.product('Synthetic A') as a, pg_temp.product('Synthetic B') as b;
create temporary table t as select pg_temp.rates(a, '2025-01-01') as one, null::uuid as two, null::uuid as three from e;
update t set two = pg_temp.rates((select a from e), '2025-07-01');
update t set three = pg_temp.rates((select a from e), '2026-01-01');

-- 1. Only looking
select is(pg_temp.remove('rate_table', two, false) - 'id', format('{"kind": "rate_table", "action": "delete", "applied": false, "void_lots": 0,
    "back_in_force": {"id": "%s", "version": 1, "effective_from": "2025-01-01", "effective_to": "2025-12-31"}}', one)::jsonb,
  'it says what would happen, and which version applies again') from t;
select is(pg_temp.versions(a), array['1 superseded 2025-01-01 2025-06-30', '2 superseded 2025-07-01 2025-12-31', '3 active 2026-01-01 open'], 'and changes nothing') from e;
select is(private.remove_finance_instrument_entry(pg_temp.id('0010'), pg_temp.id('0001'), 'rate_table', two)->>'applied', 'false', 'which is also what it does when not told to apply') from t;

-- 2. Rate tables
select is(pg_temp.remove('rate_table', two)->>'action', 'delete', 'a version between two others is deleted') from t;
select is(pg_temp.versions(a), array['1 superseded 2025-01-01 2025-12-31', '3 active 2026-01-01 open'], 'the one before it covers its days') from e;
select is((select count(*) from private.finance_rate_table_cells c, t where c.table_id = t.two), 0::bigint, 'its rates are gone');
select pg_temp.buy('1001', a, '2026-02-01') from e;
select is(pg_temp.outcome($$select pg_temp.remove('rate_table', three) from t$$), '55000: Rate table has lots that are held or sold and stays', 'a table in use stays');
select private.dispose_finance_instrument_lot(pg_temp.id('0010'), pg_temp.id('0001'), pg_temp.id('3001'), pg_temp.id('1001'),
  date '2026-04-02', 1, 'Synthetic Buyer', pg_temp.id('0102'));
select is(pg_temp.outcome($$select pg_temp.remove('rate_table', three) from t$$), '55000: Rate table has lots that are held or sold and stays', 'also when its lot is sold');
select private.void_finance_instrument_event(pg_temp.id('0010'), pg_temp.id('0001'), 'disposal', pg_temp.id('3001')), pg_temp.void('1001');
select is((select array[r->>'action', r->>'void_lots'] from t, pg_temp.remove('rate_table', three) r), array['retire', '1'], 'with only a void lot it is retired');
select is(pg_temp.versions(a), array['1 active 2025-01-01 open', '3 retired 2026-01-01 open'], 'and the one before it is in force again') from e;
select is((select count(*) from private.finance_rate_table_cells c, t where c.table_id = t.three), 1::bigint, 'the void lot keeps its rates');
select is(pg_temp.remove('rate_table', three)->>'action', 'none', 'removing it again changes nothing') from t;
select is(pg_temp.versions(a), array['1 active 2025-01-01 open', '3 retired 2026-01-01 open'], 'not even the version in force') from e;
select is(pg_temp.outcome($$select pg_temp.buy('1002', a, '2026-02-01', three) from e, t$$), '55000: Rate table is retired and takes no new lots', 'it takes no new lot');
select is((pg_temp.buy('1003', a, '2026-02-01')->>'rate_table_id')::uuid, one, 'a new lot gets the version in force') from e, t;
select is(pg_temp.outcome($$update private.finance_rate_tables set status = 'retired' where id = (select one from t)$$),
  '55000: Rate table is in use by one or more lots and cannot be modified; create a new version instead', 'nobody retires a table in use past this function');
select lives_ok($$select pg_temp.rates(a, '2026-06-01') from e$$, 'a new version can follow');
select is((pg_temp.versions(a))[1], '1 superseded 2025-01-01 2026-05-31', 'and closes the one before it') from e;
update t set two = pg_temp.rates((select a from e), '2027-01-01', null, 'draft');
select is((select array[r->>'action', r->>'back_in_force'] from t, pg_temp.remove('rate_table', two) r), array['delete', null], 'a draft is just deleted');

update t set two = pg_temp.rates((select b from e), '2025-01-01'), three = pg_temp.rates((select b from e), '2026-01-01', '2026-03-31');
select is(pg_temp.remove('rate_table', three)->'back_in_force'->>'effective_to', null, 'a version that ended by itself is removed') from t;
select is(pg_temp.versions(b), array['1 active 2025-01-01 open'], 'and leaves no gap behind it') from e;

-- 3. Products
select is(pg_temp.outcome($$select pg_temp.remove('product', a) from e$$), '55000: Product has lots that are held or sold and stays', 'a product in use stays');
select private.upsert_finance_instrument_series(pg_temp.id('0010'), pg_temp.id('0001'), b, 'S1', p_coupon_dates => '[{"pay_date":"2026-03-10"}]'),
  pg_temp.rates(b, '2026-01-01') from e;
select is(pg_temp.remove('product', b)->>'action', 'delete', 'a product without lots is deleted') from e;
select is((select count(*) from private.finance_instrument_products p, e where p.id = e.b)
    + (select count(*) from private.finance_instrument_series s, e where s.product_id = e.b)
    + (select count(*) from private.finance_rate_tables r, e where r.product_id = e.b), 0::bigint, 'with its series and tables');
select pg_temp.void('1003');
select is(pg_temp.remove('product', a)->>'action', 'retire', 'with only void lots it is retired') from e;
select isnt((select archived_at from private.finance_instrument_products p, e where p.id = e.a), null, 'and says since when');
select is(pg_temp.outcome($$select pg_temp.buy('1004', a, '2026-07-01') from e$$), '55000: Product is retired and takes no new lots', 'it takes no new lot');
select is(pg_temp.remove('product', a)->>'action', 'none', 'removing it again changes nothing') from e;

-- 4. Who may
select is(pg_temp.outcome($$select private.finance_instrument_delete_unused(pg_temp.id('0010'), 'product', a) from e$$),
  '55000: Entry is in use or does not exist and was not deleted', 'the only way to delete refuses what a void lot points to');
select is(pg_temp.outcome($$select private.finance_instrument_delete_unused(pg_temp.id('0010'), 'rate_table', rate_table_id)
    from private.finance_instrument_lots where id = pg_temp.id('1001')$$), '55000: Entry is in use or does not exist and was not deleted', 'the same for a rate table');
insert into t (one) select pg_temp.product('Synthetic C');
create temporary table c as select one as id from t where two is null;
select is(pg_temp.outcome($$select pg_temp.remove('product', id, true, '0003') from c$$), '42501: Insufficient permissions', 'reading is not enough');
select is(pg_temp.outcome($$select pg_temp.remove('product', id, true, '0001', '0011') from c$$), 'P0002: Resource not found', 'a product elsewhere does not exist here');
select is(pg_temp.outcome($$select pg_temp.remove('rate_table', id) from c$$), 'P0002: Resource not found', 'a product is no rate table');
select is(pg_temp.outcome($$select pg_temp.remove('lot', id) from c$$), '22023: Entry to remove must be a product or a rate table', 'lots are voided, not removed');
select is((select string_agg(distinct p.proname, ', ') from pg_proc p, unnest(array['anon', 'authenticated']) r
    where p.pronamespace = 'private'::regnamespace and p.proname in ('remove_finance_instrument_entry', 'finance_instrument_delete_unused', 'trg_finance_instrument_lot_retired_guard')
      and has_function_privilege(r, p.oid, 'execute')), null, 'clients cannot call the functions');
grant select on c to service_role;
set local role service_role;
select throws_ok($$delete from private.finance_instrument_products$$, '42501', null, 'the server cannot delete products by itself');
select is(private.remove_finance_instrument_entry('16822000-0000-4000-8000-000000000010', '16822000-0000-4000-8000-000000000001', 'product', id, true)->>'action',
  'delete', 'the rights of the server are enough') from c;
reset role;

select * from finish();
rollback;
