begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

select is(count(*)::integer, 21, 'all 21 Labs tables exist')
from pg_catalog.pg_tables
where schemaname = 'private' and starts_with(tablename, 'worlds_labs_');

select ok(bool_and(c.relrowsecurity and c.relforcerowsecurity), 'RLS is enabled and forced')
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'private' and c.relkind = 'r' and starts_with(c.relname, 'worlds_labs_');

select ok(
  not has_schema_privilege('anon', 'private', 'usage')
    and not has_schema_privilege('authenticated', 'private', 'usage')
    and not has_schema_privilege('authenticator', 'private', 'usage'),
  'clients lack private schema access'
);

select ok(
  bool_and(not has_table_privilege('anon', c.oid, privilege)
    and not has_table_privilege('authenticated', c.oid, privilege)
    and not has_table_privilege('authenticator', c.oid, privilege)),
  'clients have no effective table privileges'
)
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as perms(privilege)
where n.nspname = 'private' and c.relkind = 'r' and starts_with(c.relname, 'worlds_labs_');

select ok(
  bool_and(has_table_privilege('service_role', c.oid, privilege)),
  'service role has CRUD privileges on every Labs table'
)
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) as perms(privilege)
where n.nspname = 'private' and c.relkind = 'r' and starts_with(c.relname, 'worlds_labs_');

set local role anon;
select throws_ok('select id from private.worlds_labs_servers', '42501', null, 'anon cannot read servers');
reset role;

set local role authenticated;
select throws_ok('select id from private.worlds_labs_servers', '42501', null, 'authenticated cannot read servers');
reset role;

insert into auth.users (id) values ('d68dcc6a-75c6-4327-a544-efaac0000005');

set local role service_role;

select lives_ok($$
  insert into private.worlds_labs_servers (id, name, slug)
  values ('d68dcc6a-75c6-4327-a544-efaac0000001', 'Fixture A', 'labs-fixture-a'),
    ('d68dcc6a-75c6-4327-a544-efaac0000002', 'Fixture B', 'labs-fixture-b')
$$, 'service role can insert servers under forced RLS');

insert into private.worlds_labs_npcs (id, server_id, name)
values
  ('d68dcc6a-75c6-4327-a544-efaac0000003', 'd68dcc6a-75c6-4327-a544-efaac0000001', 'Fixture NPC A'),
  ('d68dcc6a-75c6-4327-a544-efaac0000004', 'd68dcc6a-75c6-4327-a544-efaac0000002', 'Fixture NPC B');

select lives_ok($$
  insert into private.worlds_labs_trade_offers (server_id, from_npc_id)
  values ('d68dcc6a-75c6-4327-a544-efaac0000001', 'd68dcc6a-75c6-4327-a544-efaac0000003')
$$, 'same-server sender can create an open offer');

select throws_ok($$
  insert into private.worlds_labs_trade_offers (server_id, from_npc_id)
  values ('d68dcc6a-75c6-4327-a544-efaac0000002', 'd68dcc6a-75c6-4327-a544-efaac0000003')
$$, '23503', null, 'sender must be in the offer server');

select throws_ok($$
  insert into private.worlds_labs_trade_offers (server_id, from_npc_id, to_npc_id)
  values ('d68dcc6a-75c6-4327-a544-efaac0000001', 'd68dcc6a-75c6-4327-a544-efaac0000003',
    'd68dcc6a-75c6-4327-a544-efaac0000004')
$$, '23503', null, 'recipient must be in the offer server');

select is(
  (select stopped from private.worlds_labs_stop_fences where server_id is null),
  true, 'global fence starts stopped'
);

select throws_ok($$
  insert into private.worlds_labs_stop_fences (server_id) values (null)
$$, '23505', null, 'global fence is a singleton');

insert into private.worlds_labs_simulation_ticks (server_id, tick_window_id)
values (null, 'fixture-window'), ('d68dcc6a-75c6-4327-a544-efaac0000001', 'fixture-window');

select throws_ok($$
  insert into private.worlds_labs_simulation_ticks (server_id, tick_window_id)
  values (null, 'fixture-window')
$$, '23505', null, 'only one run can claim a cron window');

select throws_ok($$
  insert into private.worlds_labs_simulation_ticks (server_id, tick_window_id)
  values ('d68dcc6a-75c6-4327-a544-efaac0000001', 'fixture-window')
$$, '23505', null, 'only one tick can claim a server and window');

select throws_ok($$
  insert into private.worlds_labs_inventory_items (server_id, owner_type, owner_id, item_type, quantity)
  values ('d68dcc6a-75c6-4327-a544-efaac0000002', 'npc', 'd68dcc6a-75c6-4327-a544-efaac0000003', 'turnip', 1)
$$, '23503', null, 'inventory owner must be in the item server');

insert into private.worlds_labs_warehouses (id, server_id, name)
values ('d68dcc6a-75c6-4327-a544-efaac0000006', 'd68dcc6a-75c6-4327-a544-efaac0000001', 'Fixture Warehouse');
insert into private.worlds_labs_inventory_items (server_id, owner_type, owner_id, item_type, quantity)
values ('d68dcc6a-75c6-4327-a544-efaac0000001', 'warehouse', 'd68dcc6a-75c6-4327-a544-efaac0000006', 'turnip', 1);
delete from private.worlds_labs_warehouses where id = 'd68dcc6a-75c6-4327-a544-efaac0000006';

select is((select count(*) from private.worlds_labs_inventory_items
  where owner_id = 'd68dcc6a-75c6-4327-a544-efaac0000006'), 0::bigint,
  'deleting a warehouse cascades to inventory');

insert into private.worlds_labs_members (user_id) values ('d68dcc6a-75c6-4327-a544-efaac0000005');
insert into private.worlds_labs_access_requests (user_id) values ('d68dcc6a-75c6-4327-a544-efaac0000005');
insert into private.worlds_labs_npc_memories (server_id, npc_id, created_by, content)
values ('d68dcc6a-75c6-4327-a544-efaac0000001', 'd68dcc6a-75c6-4327-a544-efaac0000003',
  'd68dcc6a-75c6-4327-a544-efaac0000005', 'Fixture shared memory');

reset role;
delete from auth.users where id = 'd68dcc6a-75c6-4327-a544-efaac0000005';
set local role service_role;

select is((select count(*) from private.worlds_labs_members
  where user_id = 'd68dcc6a-75c6-4327-a544-efaac0000005'), 0::bigint,
  'deleting an account removes its Labs membership');
select is((select count(*) from private.worlds_labs_access_requests
  where user_id = 'd68dcc6a-75c6-4327-a544-efaac0000005'), 0::bigint,
  'deleting an account removes its access request');
select is((select count(*) from private.worlds_labs_npc_memories
  where npc_id = 'd68dcc6a-75c6-4327-a544-efaac0000003' and created_by is null), 1::bigint,
  'deleting an account clears attribution while preserving shared NPC memory');

delete from private.worlds_labs_servers where id = 'd68dcc6a-75c6-4327-a544-efaac0000001';

select is((select count(*) from private.worlds_labs_trade_offers
  where from_npc_id = 'd68dcc6a-75c6-4327-a544-efaac0000003'), 0::bigint,
  'server deletion removes its offers');
select is((select count(*) from private.worlds_labs_simulation_ticks where server_id = 'd68dcc6a-75c6-4327-a544-efaac0000001'),
  0::bigint, 'server deletion removes its ticks');

reset role;
select * from finish();
rollback;
