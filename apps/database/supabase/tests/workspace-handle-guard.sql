begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

insert into public.users (id, display_name)
values ('39100000-0000-4000-8000-000000000001', 'Handle guard owner');

create function pg_temp.new_ws(p_id text, p_handle text) returns text
language plpgsql as $$
begin
  insert into public.workspaces (id, name, creator_id, personal, handle)
  values (p_id::uuid, 'Handle guard', '39100000-0000-4000-8000-000000000001', false, p_handle);
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

create function pg_temp.set_handle(p_id text, p_handle text) returns text
language plpgsql as $$
begin
  update public.workspaces set handle = p_handle where id = p_id::uuid;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

select ok(
  exists (
    select 1 from pg_trigger
    where tgrelid = 'public.workspaces'::regclass
      and tgname = 'guard_workspace_handle'
      and not tgisinternal
  ),
  'workspaces has the handle guard trigger'
);

select is(pg_temp.new_ws('39100000-0000-4000-8000-0000000000a1', 'team-one'), 'ok',
  'a well-formed handle is accepted on insert');
select is(pg_temp.new_ws('39100000-0000-4000-8000-0000000000a2', null), 'ok',
  'a null handle is accepted on insert');
select is(pg_temp.new_ws('39100000-0000-4000-8000-0000000000a3', 'a.b'), '22023',
  'a malformed handle is refused on insert');
select is(pg_temp.new_ws('39100000-0000-4000-8000-0000000000a4', 'media'), '22023',
  'a reserved handle is refused on insert');
select is(pg_temp.new_ws('39100000-0000-4000-8000-0000000000a6', 'Upper'), '22023',
  'an uppercase handle is refused on insert');

select is(pg_temp.set_handle('39100000-0000-4000-8000-0000000000a1', 'team_two'), 'ok',
  'a well-formed handle is accepted on update');
select is(pg_temp.set_handle('39100000-0000-4000-8000-0000000000a1', null), 'ok',
  'a handle can be cleared');

select is(pg_temp.set_handle('39100000-0000-4000-8000-0000000000a1', h), '22023',
  format('the handle %s is refused', to_json(h)::text))
from unnest(array[
  '/x', '\x', '//x', 'Upper', 'x-', 'monitoring', 'static', 'serwist',
  'api', 'en', 'pricing', E'abc\n', repeat('x', 65)
]) as h;

-- Rows written before the guard keep working until their handle changes.
set local session_replication_role = replica;
insert into public.workspaces (id, name, creator_id, personal, handle)
values ('39100000-0000-4000-8000-0000000000a5', 'Legacy', '39100000-0000-4000-8000-000000000001', false, 'Legacy.Handle');
set local session_replication_role = origin;

select lives_ok(
  $$update public.workspaces set name = 'Legacy renamed', handle = 'Legacy.Handle'
    where id = '39100000-0000-4000-8000-0000000000a5'$$,
  'an unchanged legacy handle does not block other updates'
);

select * from finish();
rollback;
