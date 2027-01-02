begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email)
values ('7f200000-0000-4000-8000-000000000001', 'office-items-fixture@example.test'),
  ('7f200000-0000-4000-8000-000000000002', 'office-items-second-fixture@example.test');
insert into public.users (id) values ('7f200000-0000-4000-8000-000000000001')
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id) values
  ('7f200000-0000-4000-8000-000000000010', 'Office A', '7f200000-0000-4000-8000-000000000001'),
  ('7f200000-0000-4000-8000-000000000020', 'Office B', '7f200000-0000-4000-8000-000000000001');
insert into public.workspace_members (ws_id, user_id, type)
values ('7f200000-0000-4000-8000-000000000010', '7f200000-0000-4000-8000-000000000001', 'MEMBER')
on conflict do nothing;

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'private' and c.relname in ('office_items','office_item_revisions','office_item_members') and c.relrowsecurity),
  3, 'every Office table has RLS'
);
select is(
  (select count(*)::int from pg_policies where schemaname = 'private'
    and tablename in ('office_items','office_item_revisions','office_item_members')),
  0, 'no client row policies exist'
);
select ok(
  not exists (
    select from unnest(array['anon', 'authenticated', 'authenticator']) r(role_name)
    cross join unnest(array['office_items', 'office_item_revisions', 'office_item_members']) t(table_name)
    where has_table_privilege(r.role_name, 'private.' || t.table_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  ), 'client and authenticator roles have no Office table privileges'
);
select ok(
  not exists (
    select from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    cross join unnest(array['anon', 'authenticated', 'authenticator']) r(role_name)
    where n.nspname = 'private' and p.proname in ('office_check_tree', 'office_create_item', 'office_save_item', 'office_list_items')
      and has_function_privilege(r.role_name, p.oid, 'EXECUTE')
  ), 'client and authenticator roles cannot execute Office functions'
);

set local role service_role;
insert into private.office_items (id, ws_id, kind, title, parent_id) values
  ('7f200000-0000-4000-8000-000000000011', '7f200000-0000-4000-8000-000000000010', 'folder', 'Root A', null),
  ('7f200000-0000-4000-8000-000000000012', '7f200000-0000-4000-8000-000000000010', 'folder', 'Child A', '7f200000-0000-4000-8000-000000000011'),
  ('7f200000-0000-4000-8000-000000000021', '7f200000-0000-4000-8000-000000000020', 'folder', 'Root B', null);

select throws_ok(
  $$update private.office_items set parent_id = '7f200000-0000-4000-8000-000000000012' where id = '7f200000-0000-4000-8000-000000000011'$$,
  '23514', 'Invalid Office folder tree', 'moving a folder under its child fails'
);
select throws_ok(
  $$update private.office_items set parent_id = '7f200000-0000-4000-8000-000000000021' where id = '7f200000-0000-4000-8000-000000000012'$$,
  '23514', 'Invalid Office parent', 'foreign workspace folders are rejected'
);
select throws_ok(
  $$update private.office_items set archived_at = now() where id = '7f200000-0000-4000-8000-000000000011'$$,
  '23514', 'Office folder has live children', 'archive requires moving or archiving live children'
);

do $$
declare
  v_previous uuid := '7f200000-0000-4000-8000-000000000011';
begin
  for depth in 1..16 loop
    insert into private.office_items (ws_id, kind, title, parent_id)
    values ('7f200000-0000-4000-8000-000000000010', 'folder', 'Fixture ' || depth, v_previous)
    returning id into v_previous;
  end loop;
end
$$;
select throws_ok(
  $$insert into private.office_items (ws_id, kind, title, parent_id)
    select ws_id, 'folder', 'Too deep', id from private.office_items where title = 'Fixture 16'$$,
  '23514', 'Invalid Office folder tree', 'depth 17 is rejected on insert'
);
insert into private.office_items (ws_id, kind, title, parent_id)
values ('7f200000-0000-4000-8000-000000000010', 'folder', 'Grandchild A', '7f200000-0000-4000-8000-000000000012');
select throws_ok(
  $$update private.office_items set parent_id = (select id from private.office_items where title = 'Fixture 15')
    where id = '7f200000-0000-4000-8000-000000000012'$$,
  '23514', 'Office folder tree is too deep', 'moves check the depth of descendants'
);

select id as item_id from private.office_create_item(
  '7f200000-0000-4000-8000-000000000010', 'slides', null, 'Deck', '{"slides":[]}', 1,
  'restricted', '7f200000-0000-4000-8000-000000000001'
) \gset
select is((select role from private.office_item_members where item_id = :'item_id'),
  'admin', 'creation grants the creator admin atomically');
select is((select content_schema from private.office_items where id = :'item_id'),
  'slides', 'content schema is the bare kind');
select is((select status from private.office_save_item(
  '7f200000-0000-4000-8000-000000000020', :'item_id', 1, '7f200000-0000-4000-8000-000000000001', '{}', 1)),
  'not_found', 'save is scoped to the workspace');
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 1, '7f200000-0000-4000-8000-000000000001', '{"n":2}', 2)),
  'saved:2', 'a save takes the next revision');
select ok((select is_checkpoint and content = '{"slides":[]}'::jsonb
  from private.office_item_revisions where item_id = :'item_id' and revision = 1),
  'revision 1 keeps the first content');
-- Two editors of one person both loaded revision 2.
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 2, '7f200000-0000-4000-8000-000000000001', '{"n":20}', 2)),
  'saved:3', 'a second save right after takes the next revision too');
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 2, '7f200000-0000-4000-8000-000000000001', '{"n":21}', 2, null, true)),
  'conflict:3', 'a checkpoint from the older copy is a conflict');
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 2, '7f200000-0000-4000-8000-000000000001', '{"n":21}', 2)),
  'conflict:3', 'so is a plain save from the older copy');
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 2, '7f200000-0000-4000-8000-000000000002', '{"n":21}', 2)),
  'conflict:3', 'and a save by somebody else from the older copy');
select is((select content from private.office_items where id = :'item_id'),
  '{"n":20}'::jsonb, 'a refused save leaves the content untouched');
select is((select content from private.office_item_revisions where item_id = :'item_id' and revision = 2),
  '{"n":2}'::jsonb, 'the earlier save stays in the history');
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 3, '7f200000-0000-4000-8000-000000000002', '{"n":3}', 3)),
  'saved:4', 'another author continues from the current revision');
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 4, '7f200000-0000-4000-8000-000000000002', '{"n":4}', 4, 'Checkpoint', true)),
  'saved:5', 'a checkpoint takes the next revision');
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 5, '7f200000-0000-4000-8000-000000000002', '{"n":5}', 5)),
  'saved:6', 'a save after a checkpoint takes the next revision');
select ok((select is_checkpoint and content = '{"n":4}'::jsonb and message = 'Checkpoint'
  from private.office_item_revisions where item_id = :'item_id' and revision = 5),
  'a later save leaves the checkpoint unchanged');
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 6, '7f200000-0000-4000-8000-000000000002', p_restore_revision => 2)),
  'saved:7', 'restore creates a new revision');
select is((select content_schema_version from private.office_items where id = :'item_id'),
  2, 'restore reuses the stored schema version');
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 7, '7f200000-0000-4000-8000-000000000002', '{"n":7}', 7)),
  'saved:8', 'a save after restore takes the next revision');
select ok((select is_checkpoint and content = '{"n":2}'::jsonb
  from private.office_item_revisions where item_id = :'item_id' and revision = 7),
  'a later save leaves the restored content unchanged');
-- A history row that an earlier version of the function shared between saves.
update private.office_item_revisions set content = '{"n":70}'::jsonb
where item_id = :'item_id' and revision = 8;
update private.office_items set content = '{"n":70}'::jsonb where id = :'item_id';
select is((select status || ':' || revision from private.office_save_item(
  '7f200000-0000-4000-8000-000000000010', :'item_id', 8, '7f200000-0000-4000-8000-000000000002', '{"n":8}', 8)),
  'saved:9', 'the first save after such a row takes the next revision');
select is((select content from private.office_item_revisions where item_id = :'item_id' and revision = 8),
  '{"n":70}'::jsonb, 'and leaves that row in the history');
select is((select array_agg(revision order by revision) from private.office_item_revisions where item_id = :'item_id'),
  array[1,2,3,4,5,6,7,8,9], 'every saved revision remains addressable');

-- The save inside a meeting goes through the same function.
select is((select status || ':' || revision from private.office_save_item_as_member(
  '7f200000-0000-4000-8000-000000000010', 'slides', :'item_id', '7f200000-0000-4000-8000-000000000001', 9, '{"n":10}', 1, null)),
  'saved:10', 'a member save takes the next revision');
select is((select status || ':' || revision from private.office_save_item_as_member(
  '7f200000-0000-4000-8000-000000000010', 'slides', :'item_id', '7f200000-0000-4000-8000-000000000001', 10, '{"n":11}', 1, null)),
  'saved:11', 'so does the next one right after');
select is((select status || ':' || revision from private.office_save_item_as_member(
  '7f200000-0000-4000-8000-000000000010', 'slides', :'item_id', '7f200000-0000-4000-8000-000000000001', 10, '{"n":12}', 1, null)),
  'conflict:11', 'an older copy is a conflict there as well');
select is((select count(*)::int from private.office_list_items(
  '7f200000-0000-4000-8000-000000000010', '7f200000-0000-4000-8000-000000000002', false, false,
  array['slides'], false, null, null, null)),
  0, 'a non-member without a role cannot list private titles');
select is((select title from private.office_list_items(
  '7f200000-0000-4000-8000-000000000010', '7f200000-0000-4000-8000-000000000001', false, false,
  array['slides'], false, null, 'deck', null)),
  'Deck', 'an explicit member can discover their item');

reset role;
set local role authenticated;
select throws_ok('select * from private.office_items', '42501', null, 'authenticated cannot read Office tables');
reset role;

select * from finish();
rollback;
