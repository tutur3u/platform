\ir helpers/local-dblink.inc
begin;
set local search_path = public, extensions;
select plan(3);

-- Only the account is committed. The deleting session cannot see the invite,
-- so waiting on the invite itself cannot make this test pass.
select dblink_connect('parent_delete', pg_temp.fixture_dblink_connstr());
select dblink_exec('parent_delete', $setup$
  insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
  values ('ac0d0000-0000-4000-8000-000000000001', 'parent-race@example.test', now(), '{}');
  insert into public.users (id) values ('ac0d0000-0000-4000-8000-000000000001')
    on conflict do nothing;
$setup$);
insert into auth.users (id, raw_app_meta_data)
values ('ac0d0000-0000-4000-8000-000000000002', '{}');
insert into public.users (id) values ('ac0d0000-0000-4000-8000-000000000002')
  on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted)
values ('ac0d0000-0000-4000-8000-000000000010', 'Parent test',
  'ac0d0000-0000-4000-8000-000000000002', false, false);
insert into public.workspace_users (id, ws_id, display_name, archived)
values ('ac0d0000-0000-4000-8000-000000000011', 'ac0d0000-0000-4000-8000-000000000010', 'Student', false);
insert into public.tulearn_parent_invites
  (ws_id, student_workspace_user_id, parent_email, token_hash, expires_at, learn_access, invited_by)
values ('ac0d0000-0000-4000-8000-000000000010', 'ac0d0000-0000-4000-8000-000000000011',
  'parent-race@example.test', repeat('d', 64), now() + interval '1 day', false,
  'ac0d0000-0000-4000-8000-000000000002');
create function pg_temp.try_accept() returns jsonb language sql as $$
  select private.accept_parent_portal_invite('ac0d0000-0000-4000-8000-000000000010',
    repeat('d', 64), 'ac0d0000-0000-4000-8000-000000000001')
$$;
select dblink_exec('parent_delete', 'begin');
select dblink_exec('parent_delete', $delete$
  delete from auth.users where id = 'ac0d0000-0000-4000-8000-000000000001'
$delete$);
set local lock_timeout = '500ms';
select throws_ok('select pg_temp.try_accept()', '55P03', null, 'acceptance waits for account deletion');
select dblink_exec('parent_delete', 'commit');
select is(pg_temp.try_accept(), null, 'the deleted account cannot accept');
select is((select count(*) from public.tulearn_parent_student_links
  where parent_user_id = 'ac0d0000-0000-4000-8000-000000000001' and status = 'active'),
  0::bigint, 'no active link remains');
select * from finish();
rollback;
select extensions.dblink_exec('parent_delete', $cleanup$
  delete from public.workspaces where personal and creator_id = 'ac0d0000-0000-4000-8000-000000000001';
  delete from public.users where id = 'ac0d0000-0000-4000-8000-000000000001';
$cleanup$);
select extensions.dblink_disconnect('parent_delete');
